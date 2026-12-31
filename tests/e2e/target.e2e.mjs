// Chapter 3: set the target, try random hashes, and see where the network is.
import { createHash } from "node:crypto";
import { mockedTip } from "./header.e2e.mjs";

export const name = "target";

const lab = '[data-lab="target"]';
const ready = async (page) => {
  await page.waitForSelector(`${lab}[data-lab-state="ready"]`);
  await page.locator(`${lab} [data-chip]:visible`).waitFor();
  await page.waitForFunction(() => document.fonts.status === "loaded");
};
const read = (page, part) =>
  page.locator(`${lab} [data-${part}]`).evaluate((n) => n.textContent.trim().replace(/\s+/g, " "));
const setZeros = (page, n) => page.locator(`${lab} [data-zeros]`).fill(String(n));
const height = (page) => page.locator(lab).evaluate((n) => n.offsetHeight);

const hash = (bytes) => createHash("sha256").update(bytes).digest();
/** The double SHA-256 of some bytes, as explorers print it. */
const display = (bytes) => Buffer.from(hash(hash(bytes))).reverse().toString("hex");
const tilesHex = (page) =>
  page.locator(`${lab} .bit`).evaluateAll((all) =>
    all.map((b) => (b.classList.contains("is-on") ? "1" : "0")).join("").replace(/.{4}/g, (b) => parseInt(b, 2).toString(16)),
  );
/** Keeps every random byte the page draws from here on. Returns a way to take them, 80 at a time. */
async function recordDraws(page) {
  await page.evaluate(() => {
    const real = crypto.getRandomValues.bind(crypto);
    window.drawn = [];
    crypto.getRandomValues = (array) => {
      real(array);
      window.drawn.push(...array);
      return array;
    };
  });
  return async () => {
    const bytes = Buffer.from(await page.evaluate(() => window.drawn.splice(0)));
    return Array.from({ length: bytes.length / 80 }, (_, i) => bytes.subarray(i * 80, i * 80 + 80));
  };
}

export default async function ({ open, shot, assert, browser, baseUrl }) {
  const page = await open({ hash: "#target" });
  await ready(page);
  assert.equal(await read(page, "level"), "4");
  assert.equal(await read(page, "odds"), "1 in 16 hashes wins");
  assert.match(await read(page, "say"), /^Block 0's hash starts with 43 clear tiles, so it wins here\.$/);
  assert.equal(await page.locator(`${lab} .bit.is-zone`).count(), 4);
  assert.equal(await page.locator(`${lab} .bit.is-run`).count(), 43);

  // One try says win or miss, and agrees with the tiles.
  const draws = await recordDraws(page);
  let wins = 0;
  for (let i = 0; i < 12; i++) {
    await page.click(`${lab} [data-try]`);
    const lit = await page.locator(`${lab} .bit.is-zone.is-on`).count();
    if (lit === 0) wins++;
    const said = /^A (win|miss)\. It starts with (\d+|no) clear tiles?\.(.*)$/.exec(await read(page, "say"));
    const tally = wins === 0 ? "" : ` ${wins} of ${i + 1} won.`;
    assert.deepEqual(said?.slice(1), [lit === 0 ? "win" : "miss", said?.[2], tally]);
    // The tiles are the double SHA-256 of the 80 bytes the page drew for this try.
    const inputs = await draws();
    assert.equal(inputs.length, 1);
    assert.equal(await tilesHex(page), display(inputs[0]));
    // A win has the band, around as many clear tiles as the line says. A miss has none.
    assert.equal(await page.locator(`${lab} .bit.is-run`).count(), lit === 0 ? (Number(said[2]) || 0) : 0);
    assert.equal(await page.locator(`${lab} .bits__band`).count(), lit === 0 ? 1 : 0);
  }

  // The stage has one name for a zero bit, the one on its slider.
  assert.doesNotMatch(await page.locator(lab).textContent(), /zero bit/);

  // At 4 bits 1,000 tries win about 62 times. Seven standard deviations is 54 either way.
  await setZeros(page, 4);
  await page.click(`${lab} [data-many]`);
  const batch = Number(/^(\d+) of 1,000 tries won\. The best starts with \d+ clear tiles\.$/.exec(await read(page, "say"))?.[1]);
  assert.ok(batch > 8 && batch < 117, `${batch} wins of 1,000 at 1 in 16`);

  // Each of the 1,000 is the double SHA-256 of its own 80 bytes. The grid shows the lowest, and the
  // count of wins is right.
  const lowestOf = (inputs) => inputs.map(display).sort()[0];
  assert.equal(await tilesHex(page), lowestOf(await draws()));
  await page.click(`${lab} [data-many]`);
  const inputs = await draws();
  assert.equal(inputs.length, 1000);
  assert.equal(new Set(inputs.map((b) => b.toString("hex"))).size, 1000);
  const lowest = lowestOf(inputs);
  assert.equal(await tilesHex(page), lowest);
  const zerosOf = (hex) => 256 - (BigInt(`0x${hex}`) || 0n).toString(2).length;
  const winners = inputs.filter((b) => display(b).startsWith("0")).length;
  assert.equal(await read(page, "say"), `${winners} of 1,000 tries won. The best starts with ${zerosOf(lowest)} clear tiles.`);

  // Moving the slider speaks the odds at once, and the result line once it settles.
  const line = await read(page, "say");
  await setZeros(page, 5);
  assert.equal(await page.locator(`${lab} [data-zeros]`).getAttribute("aria-valuetext"), "5, 1 in 32 hashes wins");
  assert.equal(await read(page, "say"), line);
  await page.waitForFunction((l) => document.querySelector(`${l} [data-say]`).textContent.startsWith("This hash starts with"), lab);

  // The ends of the slider.
  await setZeros(page, 0);
  assert.equal(await read(page, "level"), "0");
  assert.equal(await read(page, "odds"), "Every hash wins");
  await page.click(`${lab} [data-many]`);
  assert.match(await read(page, "say"), /^1,000 of 1,000 tries won\./);
  await setZeros(page, 88);
  assert.equal(await read(page, "level"), "88");
  assert.equal(await read(page, "odds"), "1 in 309 septillion hashes wins");
  await page.click(`${lab} [data-many]`);
  assert.match(await read(page, "say"), /^None of 1,000 tries won\./);

  // The real targets, by keyboard.
  await page.locator(`${lab} [data-genesis]`).focus();
  await page.keyboard.press("Enter");
  assert.equal(await read(page, "level"), "32");
  assert.equal(await read(page, "odds"), "1 in 4.3 billion hashes wins");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  assert.equal(await page.locator(`${lab} [aria-pressed="true"]`).textContent(), "Network target");
  assert.equal(await read(page, "level"), "78");
  assert.equal(await read(page, "odds"), "1 in 544 sextillion hashes wins");
  const zeros = page.locator(`${lab} [data-zeros]`);
  assert.equal(await zeros.inputValue(), "78");
  assert.equal(await page.locator(`${lab} .bit.is-zone`).count(), 78);
  assert.equal(await zeros.getAttribute("aria-valuetext"), "The network's target, 78, 1 in 544 sextillion hashes wins");
  assert.equal(await read(page, "chip"), "Snapshot");
  assert.equal(await read(page, "stamp"), "Network: Block 982,078 · 28 Dec 2026");
  await page.locator(`${lab} [data-zeros]`).focus();
  await page.keyboard.press("ArrowLeft");
  assert.equal(await page.locator(`${lab} [aria-pressed="true"]`).count(), 0);
  assert.equal(await read(page, "level"), "77");
  assert.equal(await read(page, "odds"), "1 in 151 sextillion hashes wins");

  // With the network there, the mark is live.
  const live = await open({ hash: "#target", mempool: mockedTip });
  await ready(live);
  assert.equal(await read(live, "chip"), "Live");
  assert.equal(await read(live, "stamp"), "Network: Block 982,078 · 28 Dec 2026");

  // Without scripts nothing looks like a control.
  const plain = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  try {
    const still = await plain.newPage();
    await still.goto(baseUrl);
    const controls = still.locator(`${lab} button, ${lab} input`);
    assert.equal(await controls.filter({ visible: true }).count(), 0);
    assert.equal(await still.locator(`${lab} :is(button, input):enabled:not([hidden])`).count(), 0);
  } finally {
    await plain.close();
  }

  for (const [label, viewport] of [["desktop", { width: 1280, height: 800 }], ["phone", { width: 390, height: 844 }], ["small", { width: 320, height: 640 }]]) {
    for (const dark of [false, true]) {
      const p = await open({ hash: "#target", viewport, dark, scale: 2 });
      await ready(p);
      const over = await p.locator("#target").evaluate((n) => n.scrollWidth - n.clientWidth);
      assert.ok(over <= 0, `${label}: sideways scroll of ${over}px`);
      const scheme = dark ? "dark" : "light";
      await shot(p.locator("#target"), `target-${label}-${scheme}`);
      const before = await height(p);
      await setZeros(p, 12);
      await p.click(`${lab} [data-many]`);
      await p.click(`${lab} [data-try]`);
      assert.equal(await height(p), before, `${label}: the stage changed height on a try after 1,000`);
      await setZeros(p, 4);
      await p.click(`${lab} [data-many]`);
      for (let i = 0; i < 6; i++) await p.click(`${lab} [data-try]`);
      assert.equal(await height(p), before, `${label}: the stage changed height`);
      await shot(p.locator(lab), `target-${label}-${scheme}-after`);
      await p.click(`${lab} [data-network]`);
      assert.equal(await height(p), before, `${label}: the stage changed height at the network's target`);
      await p.waitForTimeout(400);
      assert.equal(await height(p), before);
      await shot(p.locator(lab), `target-${label}-${scheme}-network`);
    }
  }
}
