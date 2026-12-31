// Chapter 4: the reader's own miner. Checks a find with the page's own modules, stopping,
// pausing off screen, the scale line live and offline, and mining without a worker.
import { hexToBytes } from "../../site/js/lib/bytes.js";
import { headerHashDisplay, parseHeader } from "../../site/js/lib/header.js";
import { SNAPSHOT_TIP } from "../../site/js/lib/snapshot.js";
import { bitsToTarget, expectedHashes } from "../../site/js/lib/target.js";

export const name = "mine";

const LAB = '[data-lab="mine"]';
const PHONE = { width: 390, height: 844 };

/** What the scale line must say: average tries at the saved block's target over this speed. */
const TRIES_PER_BLOCK = Number(expectedHashes(bitsToTarget(parseHeader(hexToBytes(SNAPSHOT_TIP.headerHex)).bits)));
const YEAR = 365.25 * 86_400;

/** "1.87 million" or "812,000" as a number. */
function toNumber(text) {
  const value = Number.parseFloat(text.replaceAll(",", ""));
  const unit = { million: 1e6, billion: 1e9, trillion: 1e12 }[/[a-z]+/.exec(text)?.[0]] ?? 1;
  return value * unit;
}

export default async function ({ browser, baseUrl, open, shot, assert }) {
  const text = (page, part) => page.textContent(`${LAB} [data-${part}]`).then((s) => s.replace(/\s+/g, " ").trim());
  const winner = (page) => page.textContent("[data-proof-item] [data-hex]");
  const state = (page, value) => page.waitForSelector(`${LAB}[data-mine="${value}"]`, { timeout: 60_000 });
  const pick = (page, zeros) => page.check(`${LAB} input[value="${zeros}"]`, { force: true });
  const go = (page) => page.click(`${LAB} [data-go]`);
  /** The count, read from the sentence that says it. */
  const count = async (page) => Number(/([\d,]+) (?:try|tries)/.exec(await text(page, "say"))[1].replaceAll(",", ""));
  const ready = async (options) => {
    const page = await open({ hash: "#mine", ...options });
    await page.waitForSelector(`${LAB}[data-lab-state="ready"]`);
    return page;
  };
  /** The years shown follow from the speed shown. Both are rounded, the years to two figures. */
  const checkScale = async (page) => {
    await page.waitForFunction(() => /years$/.test(document.querySelector("[data-real]").textContent));
    const rate = toNumber(await page.textContent("#mine [data-rate]"));
    const years = toNumber(await text(page, "real"));
    const want = TRIES_PER_BLOCK / rate / YEAR;
    assert.ok(rate > 10_000, `speed ${rate}`);
    assert.ok(Math.abs(years / want - 1) < 0.06, `${years} years shown, ${want} expected at ${rate} a second`);
  };
  /** Mines until a win. */
  const mine = async (page, zeros) => {
    await pick(page, zeros);
    await go(page);
    await state(page, "done");
  };

  // A find is real: rebuild it from what the page shows, with the page's own tested modules.
  const page = await ready();
  assert.equal(await text(page, "say"), "A hash with 20 clear tiles takes about 1 million tries on average.");
  for (const [zeros, tries] of [[16, "66,000"], [24, "17 million"]]) {
    await pick(page, zeros);
    assert.equal(await text(page, "say"), `A hash with ${zeros} clear tiles takes about ${tries} tries on average.`);
  }
  await pick(page, 20);
  assert.match((await page.textContent("#mine .sources")).replace(/\s+/g, " "), /20 clear tiles takes 1,048,577 tries on average and not 1,048,576\./);
  assert.equal(await text(page, "go"), "Start mining", "it never starts by itself");
  assert.equal(await page.isVisible(`${LAB} [data-after]`), false, "no empty figures before the first win");
  // A new message is a new block but the same sentence, so a screen reader hears nothing.
  await page.evaluate((lab) => {
    window.heard = [];
    const status = document.querySelector(`${lab} [data-status]`);
    new MutationObserver(() => window.heard.push(status.textContent)).observe(status, { childList: true, characterData: true, subtree: true });
  }, LAB);
  await page.fill(`${LAB} [data-message]`, "A message, not a default");
  assert.deepEqual(await page.evaluate(() => window.heard), []);
  await mine(page, 16);
  // The worker did it, under the policy the site ships: the page mines by itself only if it must.
  assert.match((await page.request.get(baseUrl)).headers()["content-security-policy"], /require-trusted-types-for 'script'; trusted-types miner/);
  assert.deepEqual(page.workers().map((w) => w.url()), [`${baseUrl}js/workers/miner.js`]);
  const check = await page.evaluate(async () => {
    const { hexToBytes, utf8, bytesToBits, reversed } = await import("./js/lib/bytes.js");
    const { parseHeader, headerDigest, digestToDisplay, GENESIS_HASH_DISPLAY } = await import("./js/lib/header.js");
    const { bitsToTarget, meetsTarget } = await import("./js/lib/target.js");
    const { sha256d } = await import("./js/lib/sha256.js");
    const bytes = hexToBytes(document.querySelector("[data-proof]").textContent);
    const header = parseHeader(bytes);
    const digest = headerDigest(bytes);
    const tiles = [...document.querySelectorAll('[data-lab="mine"] .bit')].map((t) => (t.classList.contains("is-on") ? 1 : 0));
    return {
      header,
      wins: meetsTarget(digest, bitsToTarget(header.bits)),
      hash: digestToDisplay(digest),
      sameTiles: bytesToBits(reversed(digest)).join("") === tiles.join(""),
      builds: header.prevHash === GENESIS_HASH_DISPLAY,
      root: digestToDisplay(sha256d(utf8("A message, not a default"))),
    };
  });
  assert.equal(await winner(page), check.hash);
  assert.match(check.hash, /^0000/);
  assert.ok(check.wins && check.sameTiles && check.builds);
  assert.equal(check.header.merkleRoot, check.root);
  assert.equal(check.header.bits, 0x1f00ffff);
  assert.equal(await text(page, "label"), "Winning hash");
  assert.equal(await page.textContent("[data-nonce]"), check.header.nonce.toLocaleString("en-US"));
  assert.equal(await count(page), check.header.nonce + 1);
  const n = (await count(page)).toLocaleString("en-US");
  assert.equal(await text(page, "say"), `Found a practice block after ${n} ${n === "1" ? "try" : "tries"}. The average is about 66,000.`);
  assert.equal(await page.locator(`${LAB} .bits__band`).count(), 1);
  assert.equal(await page.locator(`${LAB} .chip`).count(), 1, "one stamp, at the top");

  // Offline, the scale line uses the saved block and says so.
  await checkScale(page);
  assert.equal(await text(page, "stamp"), "Snapshot · Block 982,078 · 28 Dec 2026");
  assert.match(await text(page, "status"), /^Found a practice block after .* Mining a real block at this speed would take about .* years\.$/);

  // Another run is another block.
  const first = check.hash;
  await go(page);
  await state(page, "done");
  assert.notEqual(await winner(page), first);

  // Stop pressed around the moment of a find: whichever came first is what the button says. It
  // must never offer "Start mining" and then change its mind.
  const labels = await page.evaluate(async (lab) => {
    const button = document.querySelector(`${lab} [data-go]`);
    const seen = [];
    new MutationObserver(() => seen.push(button.textContent)).observe(button, { childList: true });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 24; i++) {
      button.click();
      await wait(i * 5);
      if (button.textContent === "Stop") button.click();
      for (let n = 0; n < 400 && button.textContent === "Stop"; n++) await wait(5);
      if (button.textContent === "Stop") return ["stuck on Stop"];
      await wait(60);
    }
    return seen;
  }, LAB);
  assert.doesNotMatch(labels.join(" > "), /stuck|Start mining > Mine again/);
  // Stop, from the keyboard. At 40 clear tiles a win here is out of reach, so the run lasts:
  // the page offers no such level, so the test sets the value of the hardest one.
  const endless = async (p) => {
    await p.evaluate((lab) => (document.querySelector(`${lab} label:last-child input`).value = "40"), LAB);
    await pick(p, 40);
    await p.focus(`${LAB} [data-go]`);
    await p.keyboard.press("Enter");
    await p.waitForFunction((lab) => /^Mining\. [\d,]{6,} tries so far\.$/.test(document.querySelector(`${lab} [data-say]`).textContent), LAB);
  };
  await page.evaluate(() => (window.heard = []));
  await endless(page);
  assert.equal(await text(page, "go"), "Stop");
  await page.waitForTimeout(1200);
  // The count climbs in view. A screen reader hears that mining began, not every number.
  assert.equal(await page.getAttribute(`${LAB} [data-say]`, "aria-live"), null);
  const heard = await page.evaluate(() => window.heard);
  assert.ok(heard.length <= 2 && heard.at(-1).startsWith("Mining."), heard.join(" | "));
  await page.keyboard.press("Enter");
  await page.waitForFunction((lab) => /^Stopped after/.test(document.querySelector(`${lab} [data-say]`).textContent), LAB);
  const stopped = await count(page);
  await page.waitForTimeout(400);
  assert.equal(await count(page), stopped, "the count stands still after Stop");
  assert.equal(await text(page, "go"), "Start mining");

  // Scrolled away, it pauses, says so, and can go on from where it was.
  await endless(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await state(page, "paused");
  await page.waitForFunction((lab) => /^Paused after .* scrolled away\.$/.test(document.querySelector(`${lab} [data-say]`).textContent), LAB);
  const paused = await count(page);
  await page.waitForTimeout(400);
  assert.equal(await count(page), paused);
  await go(page);
  await page.waitForFunction(([lab, n]) => Number(/^Mining\. ([\d,]+)/.exec(document.querySelector(`${lab} [data-say]`).textContent)?.[1].replaceAll(",", "")) > n, [LAB, paused]);

  // Editing the message mid-run drops the run and shows the new block.
  await page.fill(`${LAB} [data-message]`, "");
  assert.equal(await text(page, "go"), "Start mining");
  await page.waitForTimeout(200);
  assert.match(await text(page, "say"), /^A hash with 40 clear tiles takes /);

  // With the network reachable, the scale line is live and stamped.
  const hash = headerHashDisplay(hexToBytes(SNAPSHOT_TIP.headerHex));
  const live = await ready({
    mempool: {
      "/api/blocks/tip/hash": hash,
      [`/api/block/${hash}/header`]: SNAPSHOT_TIP.headerHex,
      [`/api/block/${hash}`]: { id: hash, height: 982_078 },
    },
  });
  await mine(live, 16);
  await checkScale(live);
  assert.equal(await text(live, "stamp"), "Live · Block 982,078 · 28 Dec 2026");

  // The ending shows the reader's own block, tile for tile, with its count.
  const tiles = (root) => live.$$eval(`${root} .bit`, (all) => all.map((t) => Number(t.classList.contains("is-on"))).join(""));
  const [mined, tries] = [await tiles(LAB), await count(live)];
  await live.evaluate(() => document.getElementById("end").scrollIntoView());
  await live.waitForSelector('#end [data-shows="yours"], #end[data-shows="yours"]');
  assert.equal(await tiles("#end"), mined);
  assert.match(await live.textContent("#end [data-label]"), new RegExp(`\\b${tries.toLocaleString("en-US")} tr(y|ies)\\b`));

  // Where a worker cannot be made, or it fails as it starts, the page mines by itself.
  for (const broken of ["constructor", "startup"]) {
    const p = await open();
    if (broken === "constructor") {
      await p.evaluate(() => {
        window.Worker = class {
          constructor() {
            throw new Error("no workers here");
          }
        };
      });
    } else {
      await p.route("**/workers/miner.js", (route) =>
        route.fulfill({ contentType: "text/javascript", body: 'throw new Error("this worker cannot start");' }),
      );
    }
    await p.evaluate(() => document.getElementById("mine").scrollIntoView());
    await p.waitForSelector(`${LAB}[data-lab-state="ready"]`);
    await mine(p, 16);
    assert.match(await winner(p), /^0000/, broken);
    assert.equal(p.workers().length, 0, broken);
  }

  // Without JavaScript nothing can be pressed and nothing claims a result.
  const plain = await browser.newContext({ javaScriptEnabled: false });
  const still = await plain.newPage();
  await still.goto(`${baseUrl}#mine`);
  assert.equal(await still.locator(`${LAB} button:not([disabled]), ${LAB} input:not([disabled])`).count(), 0);
  assert.equal(await still.locator(`${LAB} [data-go]`).isVisible(), false);
  const words = (await still.locator(LAB).innerText()).replace(/\s+/g, " ").trim();
  assert.match(words, /^Practice Real hashes, an easier target\. A hash with 20 clear tiles takes about 1 million tries on average\. This part needs JavaScript\./);
  await plain.close();

  // Pictures, and no jump in height between states.
  for (const [label, viewport] of [["narrow", { width: 320, height: 700 }], ["phone", PHONE], ["desktop", { width: 1280, height: 800 }]]) {
    for (const dark of [false, true]) {
      const p = await ready({ viewport, dark });
      const tone = `${label}-${dark ? "dark" : "light"}`;
      const stage = p.locator(LAB);
      const height = async () => Math.round((await stage.boundingBox()).height);
      const before = await height();
      await endless(p);
      assert.equal(await height(), before, `${tone}: the stage jumps when mining starts`);
      await p.waitForTimeout(1200);
      await stage.screenshot({ path: await shot(p, `mine-${tone}-mining`) });
      await go(p);
      await mine(p, 16);
      await checkScale(p);
      // The first win adds what it means underneath. Nothing above it moves, and it adds it once.
      const after = await height();
      const above = await p.evaluate((lab) => document.querySelector(`${lab} [data-after]`).offsetTop, LAB);
      assert.ok(above >= before - 60, `${tone}: something above the figures moved`);
      const wins = { narrow: 100, phone: 100, desktop: 115 }[label];
      assert.ok(after - before <= wins, `${tone}: the stage grew ${after - before}px on a win`);
      if (label === "phone") {
        // The find and what it means share one screen, under the top bar.
        const bar = await p.evaluate(() => document.querySelector(".bar").offsetHeight);
        assert.ok(after <= viewport.height - bar, `${tone}: the stage is ${after}px tall`);
      }
      await stage.screenshot({ path: await shot(p, `mine-${tone}-found`) });
      // Later wins replace the figures in place, so the stage grows once and never again.
      for (const nth of ["second", "third"]) {
        await go(p);
        await state(p, "done");
        assert.equal(await height(), after, `${tone}: the stage jumps on the ${nth} win`);
      }
      const sideways = await p.evaluate((lab) => {
        const s = document.querySelector(lab);
        return s.scrollWidth - s.clientWidth;
      }, LAB);
      assert.ok(sideways <= 0, `${tone}: the stage is ${sideways}px too wide`);
    }
  }

  // Large text: controls wrap, and nothing is cut off.
  for (const width of [320, 390]) {
    const p = await ready({ viewport: { width, height: 844 } });
    await p.evaluate(() => document.documentElement.style.setProperty("font-size", "24px"));
    await mine(p, 16);
    assert.deepEqual(await cutOff(p, LAB), [], `large text at ${width}px`);
  }
}

/** The parts of a stage that reach past its inner edge. */
const cutOff = (page, stage) =>
  page.$eval(stage, (root) => {
    const edge = root.getBoundingClientRect().right - 2;
    return [...root.querySelectorAll("*")]
      .filter((n) => !n.closest(".vh, .bits") && n.getClientRects().length && n.getBoundingClientRect().right > edge)
      .map((n) => n.className || n.tagName);
  });
