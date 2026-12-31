// Chapter 7: one watt followed to one block, on the saved header and on a live one.
import { SNAPSHOT_TIP } from "../../site/js/lib/snapshot.js";

export const name = "energy";

// The mocked API answers with a real header, the saved one. The page turns away a "newest" block
// that is older or far easier than that, so an early block such as block 1 cannot stand in.
const TIP = "00000000000000000000a3a99ae37a6b3c1d911ae7656fe61a49926fdee6b8e9";
const live = {
  "/api/blocks/tip/hash": TIP,
  [`/api/block/${TIP}/header`]: SNAPSHOT_TIP.headerHex,
  [`/api/block/${TIP}`]: { id: TIP, height: SNAPSHOT_TIP.height },
};

const LAB = '[data-lab="energy"]';
async function setEfficiency(page, value) {
  await page.$eval(
    `${LAB} [data-jth]`,
    (input, v) => {
      input.value = v;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    },
    String(value),
  );
}

/** Everything the script writes, wherever it is in the chapter. */
const KEYS = ["chip", "stamp", "jth-label", "say", "power", "energy", "sats", "years", "rate", "exact"];

export default async function ({ browser, open, shot, assert }) {
  /** Opens the chapter and waits until the header has been read or has failed. */
  const start = async (options = {}, tip = "saved") => {
    const page = await open({ hash: "#energy", ...options });
    await page.waitForSelector(`${LAB}[data-tip="${tip}"]`);
    await page.waitForFunction(() => document.fonts.status === "loaded");
    return page;
  };
  const text = (page, key) =>
    page.$eval(`#energy [data-${key}]`, (n) => n.textContent.replace(/\s+/g, " ").trim());
  /** The chapter reads exactly this. Expected values are literals, worked by hand. */
  const reads = async (page, expected) => {
    for (const [key, value] of Object.entries(expected)) assert.equal(await text(page, key), value, key);
  };

  // The words that ship in the HTML are the ones the script computes for the saved header.
  const plain = await start();
  const html = await (await plain.request.get(plain.url().split("#")[0])).text();
  // The site's policy lets no page of its own turn a string into HTML, so a blank page reads it.
  const paper = await browser.newPage();
  const shipped = await paper.evaluate(
    ([source, keys]) => {
      const doc = new DOMParser().parseFromString(source, "text/html");
      return keys.map((k) => doc.querySelector(`#energy [data-${k}]`).textContent.replace(/\s+/g, " ").trim());
    },
    [html, KEYS],
  );
  for (const [i, key] of KEYS.entries()) assert.equal(shipped[i], await text(plain, key), key);

  // Offline: a snapshot, said so. Difficulty 126,670,117,964,737 (bits 0x170238da).
  //   10^12 / 13.5 = 74.07 billion tries per joule; difficulty * 2^32 = 5.440e23 = 544 sextillion
  //   5.440e23 / 600 = 9.067e20 H/s; 906.74e6 TH/s * 13.5 = 12.24 GW; * 600 s / 3.6e6 = 2.040e6 kWh
  //   312,500,000 / 2,040,165 = 153.2 sats; 7.3446e12 J / 1 W / 31,557,600 = 232,736 years
  const atRest = {
    stamp: "Block 982,078 · 28 Dec 2026",
    "jth-label": "13.5 joules",
    say: "One watt for one second buys about 74 billion tries at this efficiency. A block takes about 544 sextillion tries.",
    power: "12.2 GW",
    energy: "2.04 million kWh",
    sats: "153 sats",
    years: "230,000 years",
    rate: "907 EH/s",
  };
  await reads(plain, { chip: "Snapshot", ...atRest });
  assert.equal(await plain.$(`${LAB} .chip--live`), null);
  assert.equal(await text(plain, "announce"), "", "nothing is read aloud before the reader acts");

  // The far end, by hand: 10^12 / 30 = 33.3 billion; 906.74e6 * 30 = 27.2 GW, / 6 h = 4.534e6 kWh;
  //   312,500,000 / 4,533,700 = 68.9 sats; 232,736 * 30 / 13.5 = 517,191 years.
  await setEfficiency(plain, 30);
  await reads(plain, {
    "jth-label": "30.0 joules",
    say: "One watt for one second buys about 33 billion tries at this efficiency. A block takes about 544 sextillion tries.",
    power: "27.2 GW",
    energy: "4.53 million kWh",
    sats: "69 sats",
    years: "520,000 years",
    rate: "907 EH/s",
  });

  // At every slider position the sentence and the figures follow from the header and the slider.
  const wrong = await plain.evaluate((lab) => {
    const root = document.querySelector(lab);
    const slider = root.querySelector("[data-jth]");
    const first = (key) => Number(root.querySelector(`[data-${key}]`).textContent.match(/\d[\d.]*/)[0]);
    const bad = [];
    const same = (at, shown, exact, figures) => {
      if (Number(exact.toPrecision(figures)) !== shown) bad.push(`${at}: ${shown}, not ${exact}`);
    };
    const hashes = (65535 / 0x0238da) * 256 ** 6 * 2 ** 32;
    for (let tenths = 100; tenths <= 300; tenths++) {
      const jth = tenths / 10;
      slider.value = String(jth);
      slider.dispatchEvent(new Event("input"));
      const joules = (hashes * jth) / 1e12;
      same(`${jth} tries`, first("say"), 1e3 / jth, 2);
      same(`${jth} power`, first("power"), joules / 600 / 1e9, 3);
      same(`${jth} energy`, first("energy"), joules / 3.6e6 / 1e6, 3);
      if (Math.round(312_500_000 / (joules / 3.6e6)) !== first("sats")) bad.push(`${jth} sats`);
    }
    return bad;
  }, LAB);
  assert.deepEqual(wrong, []);

  // A drag is announced once, when it stops.
  await plain.waitForTimeout(700);
  await plain.$eval(`${LAB} [data-announce]`, (n) => {
    window.heard = 0;
    new MutationObserver(() => window.heard++).observe(n, { childList: true, characterData: true, subtree: true });
  });
  for (let v = 12; v <= 20; v += 0.5) await setEfficiency(plain, v);
  await plain.waitForTimeout(700);
  assert.equal(await plain.evaluate(() => window.heard), 1);
  assert.match(await text(plain, "announce"), /about 50 billion tries at this efficiency/);
  assert.equal(await plain.$$eval(`${LAB} [aria-live]`, (n) => n.length), 1);

  // The keyboard works, and a machine's mark sets the slider and names itself.
  await plain.click(`${LAB} [data-machine="15"]`);
  await reads(plain, { "jth-label": "15.0 joules", power: "13.6 GW" });
  assert.equal(await plain.$$eval(`${LAB} [aria-pressed="true"]`, (n) => n.map((m) => m.textContent).join()), "Apollo III");
  assert.equal(await plain.getAttribute(`${LAB} [data-jth]`, "aria-valuetext"), "15.0 joules, Apollo III, ECO mode");
  await plain.focus(`${LAB} [data-jth]`);
  await plain.keyboard.press("ArrowRight");
  assert.equal(await text(plain, "jth-label"), "15.1 joules");
  // The ring is on the thumb, which no script can measure, so the pictures with and without it are compared.
  const slider = plain.locator(`${LAB} [data-jth]`);
  const ringed = await slider.screenshot();
  assert.ok(ringed.equals(await slider.screenshot()), "the picture is steady");
  await slider.evaluate((n) => n.blur());
  assert.ok(!ringed.equals(await slider.screenshot()), "the focus shows");
  assert.equal(await plain.$(`${LAB} [aria-pressed="true"]`), null);

  // Live: the same figures, read from the API and marked live.
  const page = await start({ mempool: live }, "live");
  await reads(page, { chip: "Live", ...atRest });
  assert.equal(await page.$$eval(`${LAB} .chip--live`, (n) => n.length), 1);
  await page.locator(LAB).screenshot({ path: await shot(page, "energy-live") });

  // Without a script nothing can be pressed: every control ships disabled.
  const loose = await paper.evaluate(
    ([source, lab]) =>
      new DOMParser().parseFromString(source, "text/html").querySelectorAll(`${lab} :is(input, button):not([disabled])`).length,
    [html, LAB],
  );
  assert.equal(loose, 0);
  await paper.close();

  /** How far the chapter reaches past the screen. Measured on this chapter alone. */
  const spill = (view) =>
    view.$eval("#energy", (chapter) =>
      Math.max(
        chapter.scrollWidth - chapter.clientWidth,
        ...[...chapter.querySelectorAll("*")].map((n) => n.getBoundingClientRect().right - innerWidth),
      ),
    );

  // The stage keeps its height as the numbers change, and nothing scrolls sideways.
  for (const width of [320, 360, 390, 768, 840, 1000, 1280, 1600]) {
    const small = await start({ viewport: { width, height: 844 } });
    const heights = [];
    for (const value of [10, 13.5, 15, 22.2, 30]) {
      await setEfficiency(small, value);
      heights.push(await small.$eval(LAB, (n) => n.offsetHeight));
      const over = await spill(small);
      assert.ok(over <= 0, `${width}px at ${value} J/TH: sideways by ${over}px`);
    }
    assert.equal(new Set(heights).size, 1, `${width}px: stage height changes, ${heights}`);
    // The slider, the sentence and the figures share one phone screen, under the 52px bar.
    if (width === 390) assert.ok(heights[0] <= 844 - 52, `the stage is ${heights[0]}px tall on a phone`);
    await small.$eval("#energy .sources", (n) => (n.open = true));
    const over = await spill(small);
    assert.ok(over <= 0, `${width}px with sources open: sideways by ${over}px`);
    await small.locator("#energy").screenshot({ path: await shot(small, `energy-${width}-open`) });
  }

  // Large text on a small phone: everything stays inside the stage and no two names meet.
  for (const width of [320, 390]) {
    const large = await start({ viewport: { width, height: 844 } });
    await large.evaluate(() => document.documentElement.style.setProperty("font-size", "24px"));
    const bad = await large.$eval(LAB, (stage) => {
      const box = stage.getBoundingClientRect();
      const parts = [...stage.querySelectorAll("label, .slider__value, button, .chip, dt, dd, .stage__say, .energy__machines")];
      const boxes = parts.map((n) => n.getBoundingClientRect());
      const out = parts.filter((_, i) => boxes[i].left < box.left || boxes[i].right > box.right);
      const meet = parts.filter((_, i) =>
        boxes.some((b, j) => j < i && b.left < boxes[i].right - 1 && b.right > boxes[i].left + 1 && b.top < boxes[i].bottom - 1 && b.bottom > boxes[i].top + 1 && !parts[i].contains(parts[j]) && !parts[j].contains(parts[i])),
      );
      return [...out, ...meet].map((n) => n.textContent.trim());
    });
    assert.deepEqual(bad, [], `${width}px with large text`);
  }

  // The ring of a mark in focus touches neither the caption under it nor the other mark's name.
  for (const [width, root] of [[320, 16], [360, 16], [390, 16], [1440, 16], [320, 24], [390, 24], [1440, 24]]) {
    const view = await start({ viewport: { width, height: 844 } });
    await view.evaluate((px) => document.documentElement.style.setProperty("font-size", `${px}px`), root);
    await view.focus(`${LAB} [data-jth]`);
    for (const machine of ["13.5", "15"]) {
      await view.keyboard.press("Tab");
      const met = await view.$eval(LAB, (stage) => {
        const mark = document.activeElement;
        const style = getComputedStyle(mark);
        const box = mark.getBoundingClientRect();
        const reach = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        const texts = [...stage.querySelectorAll(".energy__machines, .slider__mark")].filter((n) => n !== mark);
        return {
          machine: mark.dataset.machine,
          ringed: style.outlineStyle !== "none" && reach > 0,
          touched: texts
            .filter((n) => {
              const range = document.createRange();
              range.selectNodeContents(n);
              // The caption's whole box. Of a mark, only its name: the rest of its box is empty.
              const other = (n.matches(".energy__machines") ? n : range).getBoundingClientRect();
              return other.left < box.right + reach && other.right > box.left - reach && other.top < box.bottom + reach && other.bottom > box.top - reach;
            })
            .map((n) => n.textContent),
        };
      });
      assert.deepEqual(met, { machine, ringed: true, touched: [] }, `${width}px, ${root}px text`);
    }
  }

  for (const [label, viewport] of [["phone", { width: 390, height: 844 }], ["desktop", { width: 1280, height: 800 }]]) {
    for (const dark of [false, true]) {
      const view = await start({ viewport, dark });
      const file = `energy-${label}-${dark ? "dark" : "light"}`;
      await view.locator("#energy").screenshot({ path: await shot(view, file) });
      await setEfficiency(view, 30);
      await view.locator(LAB).screenshot({ path: await shot(view, `${file}-30`) });
    }
  }
}
