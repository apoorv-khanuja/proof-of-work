// Chapter 2: read the six fields, change the nonce, and look at the latest block.
import { bytesToHex, hexToBytes } from "../../site/js/lib/bytes.js";
import {
  GENESIS_HEADER_HEX,
  HEADER_FIELDS,
  headerHashDisplay,
  parseHeader,
} from "../../site/js/lib/header.js";
import { SNAPSHOT_TIP } from "../../site/js/lib/snapshot.js";

export const name = "header";

// A real block that passes every check on the newest one: the saved block, served as the tip.
const tipHash = headerHashDisplay(hexToBytes(SNAPSHOT_TIP.headerHex));
export const mockedTip = {
  "/api/blocks/tip/hash": tipHash,
  // The longer path first: the mock matches by prefix.
  [`/api/block/${tipHash}/header`]: SNAPSHOT_TIP.headerHex,
  [`/api/block/${tipHash}`]: { id: tipHash, height: SNAPSHOT_TIP.height },
};

const lab = '[data-lab="header"]';
const ready = async (page) => {
  await page.waitForSelector(`${lab}[data-lab-state="ready"]`);
  await page.waitForFunction(() => document.fonts.status === "loaded");
};
const say = (page) => page.locator(`${lab} [data-say]`);
const text = (page) => say(page).evaluate((n) => n.textContent.trim().replace(/\s+/g, " "));
const height = (page) => page.locator(lab).evaluate((n) => n.offsetHeight);

/** The bytes on show in one field, as hex, from the cells the reader sees. */
const fieldBytes = (page, key) =>
  page
    .locator(`${lab} .header__field:has([value="${key}"]) .header__bytes`)
    .evaluateAll((runs) => runs.flatMap((r) => [...r.children].map((c) => c.textContent)).join(""));
/** The 256 tiles read back as hex. */
const tiles = async (page) => {
  const on = await page.locator(`${lab} .bit`).evaluateAll((all) => all.map((b) => (b.classList.contains("is-on") ? 1 : 0)));
  return bytesToHex(Uint8Array.from({ length: 32 }, (_, i) => parseInt(on.slice(i * 8, i * 8 + 8).join(""), 2)));
};
/** Fields, tiles and hex all tell the same story as this header. */
async function matches(page, assert, headerHex) {
  for (const { key, offset, length } of HEADER_FIELDS) {
    const want = headerHex.slice(offset * 2, (offset + length) * 2);
    assert.equal(await fieldBytes(page, key), want, `bytes of ${key}`);
    const described = await page.locator(`#header-bytes-${key}`).textContent();
    assert.equal(described.replace(/The bytes:|[ .]/g, ""), want);
  }
  const hash = headerHashDisplay(hexToBytes(headerHex));
  assert.equal(await tiles(page), hash);
}

export default async function ({ open, shot, assert, browser, baseUrl }) {
  const page = await open({ hash: "#header" });
  await ready(page);
  assert.equal(await text(page), "Nonce 2,083,236,893: the hash starts with 43 zero bits. This is block 0.");
  await matches(page, assert, GENESIS_HEADER_HEX);
  const banded = () => page.locator(`${lab} .bit.is-run`).count();
  assert.equal(await banded(), 43, "the band covers block 0's clear run");

  // Every field by arrow key, each with its sentence, and the stage never changes height.
  const tall = await height(page);
  const hint = page.locator(`${lab} [data-hint]`);
  assert.equal((await hint.innerText()).trim(), "· Tap any field");
  await page.locator(`${lab} [value="nonce"]`).focus();
  const expected = [
    "Version 1: which set of block rules the miner was using.",
    "Previous block hash: all zeros, because block 0 has no block before it.",
    "Merkle root: one fingerprint for all the payments in the block.",
    "Time, 3 Jan 2009: when the miner says the block was made.",
    "Bits 0x1d00ffff: how small the hash has to be, written short.",
    "Nonce 2,083,236,893: the hash starts with 43 zero bits. This is block 0.",
  ];
  for (const sentence of expected) {
    await page.keyboard.press("ArrowRight");
    assert.equal(await text(page), sentence);
    assert.equal(await height(page), tall);
  }
  assert.equal(await hint.isVisible(), false, "the hint goes once a field has been read");

  // One step on, the run of zeros is gone, and there is a way back.
  await page.click(`${lab} .header__field:has([value="time"]) .header__run`);
  await page.click(`${lab} [data-up]`);
  assert.equal(await text(page), "Nonce 2,083,236,894: the hash starts with no zero bits. Not a block.");
  assert.equal(await banded(), 0, "no band on a hash that does not win");
  assert.ok(await page.isChecked(`${lab} [value="nonce"]`));
  assert.equal(await fieldBytes(page, "nonce"), "1eac2b7c");
  await matches(page, assert, `${GENESIS_HEADER_HEX.slice(0, 152)}1eac2b7c`);
  assert.equal(await height(page), tall);
  await page.click(`${lab} [data-reset]`);
  assert.match(await text(page), /This is block 0\.$/);
  assert.equal(await page.getAttribute(`${lab} [data-reset]`, "aria-disabled"), "true");

  // No network: a saved block, marked as one, and block 0 still there.
  await page.click(`${lab} label:has([value="latest"])`);
  await page.locator(`${lab} [data-chip]:visible`).waitFor();
  assert.equal(await page.locator(`${lab} [data-chip]`).textContent(), "Snapshot");
  assert.equal(await page.locator(`${lab} .chip--live`).count(), 0);
  assert.equal(await page.locator(`${lab} [data-stamp]`).textContent(), "Block 982,078 · 28 Dec 2026");
  assert.match(await text(page), /unavailable right now\. Here is a saved one\.$/);
  assert.equal(await height(page), tall);
  await page.click(`${lab} [data-up]`);
  assert.match(await text(page), /Not a block\.$/);
  await page.click(`${lab} [data-reset]`);
  assert.match(await text(page), /80 zero bits\. This is block 982,078\.$/);
  assert.equal(await banded(), 80);
  await page.click(`${lab} label:has([value="genesis"])`);
  assert.match(await text(page), /This is block 0\.$/);
  assert.equal(await page.locator(`${lab} [data-chip]`).isVisible(), false);

  // A reachable tip is checked and marked live.
  const live = await open({ hash: "#header", mempool: mockedTip });
  await ready(live);
  await live.click(`${lab} label:has([value="latest"])`);
  await live.locator(`${lab} .chip--live:visible`).waitFor();
  assert.equal(await live.locator(`${lab} [data-stamp]`).textContent(), "Block 982,078 · 28 Dec 2026");
  assert.match(await text(live), /^Nonce 1,702,905,186: .* 80 zero bits\. This is block 982,078\.$/);
  await matches(live, assert, SNAPSHOT_TIP.headerHex);

  // A tip whose header does not match its hash is not shown as live.
  const forged = { ...mockedTip, [`/api/block/${tipHash}/header`]: "00".repeat(80) };
  const bad = await open({ hash: "#header", mempool: forged });
  await ready(bad);
  await bad.click(`${lab} label:has([value="latest"])`);
  await bad.locator(`${lab} [data-chip]:visible`).waitFor();
  assert.equal(await bad.locator(`${lab} [data-chip]`).textContent(), "Snapshot");

  // Nor is a real tip with a height the time since the saved block does not allow.
  const high = { ...mockedTip, [`/api/block/${tipHash}`]: { id: tipHash, height: 9_000_000 } };
  const tall9 = await open({ hash: "#header", mempool: high });
  await ready(tall9);
  await tall9.click(`${lab} label:has([value="latest"])`);
  await tall9.locator(`${lab} [data-chip]:visible`).waitFor();
  assert.equal(await tall9.locator(`${lab} [data-chip]`).textContent(), "Snapshot");

  // Nor is a real one a day old, or dated more than two hours ahead of the reader's clock.
  const { time } = parseHeader(hexToBytes(SNAPSHOT_TIP.headerHex));
  for (const hours of [25, -3]) {
    const late = await open({ hash: "#header", mempool: mockedTip, now: (time + hours * 3600) * 1000 });
    await ready(late);
    await late.click(`${lab} label:has([value="latest"])`);
    await late.locator(`${lab} [data-chip]:visible`).waitFor();
    assert.equal(await late.locator(`${lab} [data-chip]`).textContent(), "Snapshot", `${hours} hours`);
  }

  // A field that takes the keyboard is on screen, on a small window too.
  const low = await open({ hash: "#header", viewport: { width: 320, height: 300 } });
  await ready(low);
  await low.locator(`${lab} [data-up]`).focus();
  await low.keyboard.press("Shift+Tab");
  for (const key of ["nonce", "bits", "time", "merkleRoot", "prevHash", "version"]) {
    const box = await low.locator(`${lab} .header__field:has([value="${key}"]) .header__run`).first().boundingBox();
    assert.ok(await low.locator(`${lab} [value="${key}"]`).evaluate((n) => n === document.activeElement), key);
    assert.ok(box.y >= 0 && box.y + box.height <= 300, `${key} is off screen at ${box.y}`);
    await low.keyboard.press("ArrowLeft");
  }

  // Large text: no byte or name is cut off or runs into the next.
  for (const width of [320, 390]) {
    const p = await open({ hash: "#header", viewport: { width, height: 844 } });
    await ready(p);
    await p.evaluate(() => document.documentElement.style.setProperty("font-size", "24px"));
    const bad = await p.locator(lab).evaluate((stage) => {
      const edge = stage.getBoundingClientRect().right;
      const cells = [...stage.querySelectorAll(".header__bytes span")].map((n) => n.getBoundingClientRect());
      const overlap = cells.filter((c, i) => cells[i + 1] && Math.abs(c.top - cells[i + 1].top) < 2 && c.right > cells[i + 1].left + 0.5);
      const out = [...stage.querySelectorAll(".seg, .btn, .header__run, .header__bytes span")].filter((n) => n.getBoundingClientRect().right > edge);
      return overlap.length + out.length;
    });
    assert.equal(bad, 0, `${width}px with large text: ${bad} parts overlap or are cut off`);
  }

  // Without scripts nothing looks like a control, and the hash is there as text.
  const plain = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  try {
    const still = await plain.newPage();
    await still.goto(baseUrl);
    assert.equal(await still.locator(`${lab} .btn, ${lab} .seg`).filter({ visible: true }).count(), 0);
    assert.equal(await still.locator(`${lab} input:enabled`).count(), 0);
    assert.match(await still.locator(`${lab} noscript`).innerText(), /000000000019d6689c085ae165831e93/);
  } finally {
    await plain.close();
  }

  // On a phone, the nonce's bytes, its buttons and the result are on one screen.
  const phone = await open({ hash: "#header", viewport: { width: 390, height: 844 } });
  await ready(phone);
  const span = await phone.locator(lab).evaluate((n) => {
    const top = n.querySelector('.header__field:has([value="nonce"]) .header__run').getBoundingClientRect().top;
    return n.querySelector("[data-say]").getBoundingClientRect().bottom - top;
  });
  assert.ok(span < 340, `nonce to result is ${span}px`);

  // At 320 px nothing on the page is wider than the screen, before and after the labs start.
  for (const reducedMotion of [true, false]) {
    const p = await open({ viewport: { width: 320, height: 640 }, reducedMotion });
    const wide = () => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok((await p.locator(".chapter").count()) >= 3);
    const early = await wide();
    assert.ok(early <= 0, `320 px, before the labs, reduced motion ${reducedMotion}: ${early}px too wide`);
    for (const stage of await p.locator("[data-lab]").all()) {
      await stage.scrollIntoViewIfNeeded();
      await stage.and(p.locator('[data-lab-state="ready"]')).waitFor();
    }
    const late = await wide();
    assert.ok(late <= 0, `320 px, labs running, reduced motion ${reducedMotion}: ${late}px too wide`);
  }

  for (const [label, viewport] of [["desktop", { width: 1280, height: 800 }], ["phone", { width: 390, height: 844 }], ["small", { width: 320, height: 640 }], ["between", { width: 480, height: 844 }]]) {
    for (const dark of [false, true]) {
      const p = await open({ hash: "#header", viewport, dark, scale: 2 });
      await ready(p);
      const over = await p.locator("#header").evaluate((n) => n.scrollWidth - n.clientWidth);
      assert.ok(over <= 0, `${label}: sideways scroll of ${over}px`);
      const scheme = dark ? "dark" : "light";
      await shot(p.locator("#header"), `header-${label}-${scheme}`);
      const before = await height(p);
      await p.click(`${lab} [data-up]`);
      await p.click(`${lab} .header__field:has([value="merkleRoot"]) .header__run`);
      await shot(p.locator(lab), `header-${label}-${scheme}-after`);
      await p.click(`${lab} label:has([value="latest"])`);
      await p.locator(`${lab} [data-chip]:visible`).waitFor();
      assert.equal(await height(p), before, `${label}: the stage changed height`);
      await shot(p.locator(lab), `header-${label}-${scheme}-latest`);
    }
  }
}
