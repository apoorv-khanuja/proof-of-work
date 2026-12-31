// Chapter 6. The odds match the whitepaper, a race plays out, and many races agree with the estimate.
export const name = "race";

const lab = "#race .stage";

/** How many orange blocks the attacker's row really shows, counted along one row of pixels. */
const orange = (page) =>
  page.$eval(`${lab} [data-track]`, (canvas) => {
    const { width, height } = canvas;
    const { data } = canvas.getContext("2d").getImageData(0, Math.round(height * 0.93), width, 1);
    const hot = (x) => data[x * 4] === 247 && data[x * 4 + 1] === 147 && data[x * 4 + 2] === 26 && data[x * 4 + 3] === 255;
    let runs = 0;
    for (let x = 1; x < width; x++) if (hot(x) && !hot(x - 1)) runs++;
    return runs;
  });

/** The race counts the picture gives in words, from the farthest gap to "caught up". */
const bars = async (page) => {
  const words = await page.getAttribute(`${lab} [data-track]`, "aria-label");
  const list = /^1,000 races by how close the attacker got: (.+)\.$/.exec(words)[1];
  return list.split(/, (?=\d)/).map((part) => Number.parseInt(part.replaceAll(",", ""), 10));
};

/** How tall the drawn "caught up" bar is, as a share of the canvas: accent pixels in one column of it. */
const caughtUp = (page) =>
  page.$eval(`${lab} [data-track]`, (canvas) => {
    const { width, height } = canvas;
    const { data } = canvas.getContext("2d").getImageData(width - 33, 0, 1, height);
    let n = 0;
    for (let y = 0; y < height; y++) if (data[y * 4] === 247 && data[y * 4 + 1] === 147 && data[y * 4 + 2] === 26) n++;
    return n / height;
  });

/** The parts of a stage that reach past its inner edge. */
const cutOff = (page) =>
  page.$eval(lab, (root) => {
    const edge = root.getBoundingClientRect().right - 2;
    return [...root.querySelectorAll("*")]
      .filter((n) => n.getClientRects().length && n.getBoundingClientRect().right > edge)
      .map((n) => n.className || n.tagName);
  });

export default async function (t) {
  const { assert, open } = t;
  const flat = (s) => s.replace(/\s+/g, " ").trim();
  for (const [label, viewport] of [["desktop", { width: 1280, height: 800 }], ["phone", { width: 390, height: 844 }], ["narrow", { width: 360, height: 740 }], ["small", { width: 320, height: 640 }]]) {
    const page = await open({ viewport, dark: label === "phone" });
    const text = (key) => page.textContent(`${lab} [data-${key}]`).then(flat);
    const say = (pattern) => page.waitForFunction(([s, p]) => new RegExp(p).test(document.querySelector(s).textContent.replace(/\s+/g, " ")), [`${lab} [data-say]`, pattern]);
    const height = () => page.locator(lab).evaluate((e) => e.offsetHeight);
    const set = async (share, depth) => {
      await page.locator(`${lab} [data-share]`).fill(String(share));
      await page.locator(`${lab} [data-depth]`).fill(String(depth));
    };
    const start = await height();
    const written = await text("say");
    const table = () => page.$$eval("#race [data-table] tr", (rows) => rows.map((r) => [...r.cells].map((c) => c.textContent)));
    const printed = await table();
    await page.locator(lab).scrollIntoViewIfNeeded();
    await page.waitForSelector(`${lab}[data-lab-state="ready"]`);
    await page.waitForFunction(() => document.fonts.status === "loaded");
    assert.equal(await height(), start, `${label}: the stage changed height as the lab started`);
    if (label === "phone") assert.ok(start <= viewport.height - 52, `the stage is ${start}px tall`);

    // At rest: the paper's 0.0002428 at six, the same with or without scripts.
    assert.equal(await text("say"), "By the whitepaper's estimate, an attacker with 10% of the power catches up 6 blocks about 1 time in 4,100.");
    assert.equal(written, await text("say"));
    assert.deepEqual(await table(), printed, "the table in the page is the one the lab works out");
    assert.deepEqual(printed[5], ["6", "0.024%", "0.059%"]);
    // The stage gives the estimate, so the prose does not give it again.
    assert.doesNotMatch(flat((await page.locator("#race .prose").allTextContents()).join(" ")), /4,100/);
    assert.equal(await orange(page), 0);
    await page.locator(lab).screenshot({ path: `tests/e2e/out/race-${label}-start.png` });

    // Fewer confirmations, by keyboard: the paper's 0.0509779 at two. The sentence waits for the slider to settle.
    await page.evaluate((s) => {
      window.heard = 0;
      new MutationObserver(() => window.heard++).observe(document.querySelector(s), { childList: true });
    }, `${lab} [data-say]`);
    await page.focus(`${lab} [data-depth]`);
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
    assert.equal(await text("depth-label"), "2");
    await say("^By the whitepaper's estimate, an attacker with 10% of the power catches up 2 blocks about 1 time in 20\\.$");
    assert.equal(await page.evaluate(() => window.heard), 1);

    await page.click(`${lab} [data-run]`);
    assert.equal(await text("run"), "Run again");
    assert.equal(await height(), start, `${label}: the stage changed height with the button's name`);
    assert.match(await text("say"), /^Race 1: the attacker (mined \d+ blocks? and caught up\. The payment can be undone|fell \d+ blocks behind and gave up\. The payment stands)\.$/);

    // 40% against six: about half. 1,000 races land within five standard errors of the estimate.
    await set(40, 6);
    await say("about 50 times in 100");
    assert.equal((await table())[5][1], "50.4%");
    assert.equal(await page.textContent("#race [data-table-share]"), "40%");
    await page.click(`${lab} [data-many]`);
    const [, won] = /^The attacker won (\d+) of 1,000 races\. The estimate is about 50 times in 100\.$/.exec(await text("say"));
    assert.ok(Math.abs(Number(won) / 10 - 50.4) < 8, `1,000 races gave ${won}`);
    // The picture is the batch now: a bar for each closest gap, every race in one of them, and as
    // many caught up as the sentence says.
    const counts = await bars(page);
    assert.equal(counts.length, 7);
    assert.equal(counts.reduce((a, b) => a + b), 1000);
    assert.equal(counts.at(-1), Number(won));
    assert.ok((await caughtUp(page)) > 0.4, "the attacker's bar is the tallest here");
    assert.equal(await height(), start, `${label}: the batch picture changed the stage's height`);
    assert.equal(await text("run"), "Run the race");
    await page.locator(lab).screenshot({ path: `tests/e2e/out/race-${label}-many.png` });
    await page.click(`${lab} [data-run]`);
    assert.match(await text("say"), /^Race 1: /);
    // The picture shows as many attacker blocks as it says, up to what fits.
    const said = Number(/The attacker has (\d+)/.exec(await page.getAttribute(`${lab} [data-track]`, "aria-label"))[1]);
    const drawn = await orange(page);
    assert.ok(drawn <= said);
    if (/caught up/.test(await text("say"))) assert.ok(drawn >= Math.min(said, 7), `${drawn} of ${said} blocks drawn`);
    await page.locator(lab).screenshot({ path: `tests/e2e/out/race-${label}-strong.png` });

    // Past half the power the attacker always gets there.
    await set(55, 6);
    await say("^With half the power or more, the attacker always catches up in the end\\.$");
    await page.click(`${lab} [data-run]`);
    assert.match(await text("say"), / and caught up\. The payment can be undone\.$/);

    await page.click(`${lab} [data-many]`);
    assert.equal(await text("say"), "The attacker won 1,000 of 1,000 races. At half the power or more, that is certain.");
    assert.deepEqual(await bars(page), [0, 0, 0, 0, 0, 0, 1000]);

    // The far corner stays readable.
    await set(1, 12);
    await say("catches up 12 blocks less than 1 time in a million\\.$");
    assert.equal(await height(), start, `${label}: the longest estimate changed the stage's height`);
    await page.click(`${lab} [data-many]`);
    assert.match(await text("say"), /^The attacker won \d of 1,000 races\. The estimate is less than 1 time in a million\.$/);
    const far = await bars(page);
    assert.equal(far.length, 13);
    assert.ok(far[0] > 800, "nearly every race stays where it began");
    assert.equal(far.at(-1), Number(/won (\d)/.exec(await text("say"))[1]));
    if (far.at(-1) === 0) assert.equal(await caughtUp(page), 0, "no bar where there was no win");
    assert.equal(await height(), start, `${label}: the stage changed height`);

    if (label !== "desktop") {
      await page.evaluate(() => document.documentElement.style.setProperty("font-size", "24px"));
      assert.deepEqual(await cutOff(page), [], `${label}: large text is cut off`);
    }
  }

  // With motion the race takes a moment, then rests on a result.
  const page = await open({ hash: "#race", reducedMotion: false });
  await page.waitForSelector(`${lab}[data-lab-state="ready"]`);
  await page.click(`${lab} [data-run]`);
  assert.equal(await page.textContent(`${lab} [data-say]`), "Racing\u2026");
  assert.equal(await page.textContent(`${lab} [data-run]`), "Start over", "the button says what a press does now");
  await page.waitForFunction((s) => /The payment/.test(document.querySelector(s).textContent), `${lab} [data-say]`, { timeout: 10_000 });
  assert.equal(await page.textContent(`${lab} [data-run]`), "Run again");
  assert.match(await page.getAttribute(`${lab} [data-track]`, "aria-label"), /^Two chains since the payment/);

  // Without scripts: no blank pictures, no controls, and a sentence that is true as it stands.
  const context = await t.browser.newContext({ javaScriptEnabled: false });
  const plain = await context.newPage();
  await plain.goto(t.baseUrl);
  assert.equal(await plain.locator(`${lab} canvas:visible`).count(), 0);
  assert.equal(await plain.locator(`${lab} :is(button, input):visible`).count(), 0);
  assert.equal(await plain.locator(`${lab} :is(button, input):enabled`).count(), 0);
  assert.match(flat(await plain.textContent(`${lab} [data-say]`)), /^By the whitepaper's estimate, an attacker with 10% of the power catches up 6 blocks about 1 time in 4,100\.$/);
  await plain.locator(lab).screenshot({ path: "tests/e2e/out/race-plain.png" });
  await context.close();
}
