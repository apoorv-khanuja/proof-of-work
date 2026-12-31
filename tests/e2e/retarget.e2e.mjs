// Chapter 5. Double the power, watch a fast period, an adjustment, and the ten minutes return.
// The lab draws its blocks at random for readers. data-seed pins them here.
export const name = "retarget";

const lab = "#retarget .stage";

/** Where the tray's marks end, its two-week line stands and its marks reach, from the canvas itself. */
const tray = (page) =>
  page.$eval(`${lab} [data-tray]`, (canvas) => {
    const probe = document.createElement("canvas").getContext("2d");
    const color = (name) => {
      probe.fillStyle = getComputedStyle(canvas).getPropertyValue(name).trim();
      probe.fillRect(0, 0, 1, 1);
      return [...probe.getImageData(0, 0, 1, 1).data];
    };
    const { width, height } = canvas;
    const { data } = canvas.getContext("2d").getImageData(0, 0, width, height);
    const ground = height - 1.7 * 13;
    const find = ([r, g, b]) => {
      const at = [];
      for (let y = 0; y < ground; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          if (data[i] === r && data[i + 1] === g && data[i + 2] === b && data[i + 3] === 255) at.push([x / width, y]);
        }
      }
      return at;
    };
    const marks = find(color("--ink-2"));
    const line = find(color("--ink")).filter(([, y]) => y === 0);
    return {
      line: line[0]?.[0] ?? null,
      end: Math.max(...marks.map(([x]) => x)),
      tall: (ground - Math.min(...marks.map(([, y]) => y))) / ground,
    };
  });

const SEED = "7";

async function ready(t, { seed = SEED, ...options } = {}) {
  const page = await t.open(options); // at the top of the page, before the lab starts
  if (seed !== null) await page.$eval(lab, (n, s) => (n.dataset.seed = s), seed);
  const height = () => page.locator(lab).evaluate((e) => e.offsetHeight);
  const before = await height();
  await page.locator(lab).scrollIntoViewIfNeeded();
  await page.waitForSelector(`${lab}[data-lab-state="ready"]`);
  await page.waitForFunction(() => document.fonts.status === "loaded");
  return {
    page,
    before,
    height,
    text: (key) => page.textContent(`${lab} [data-${key}]`).then((s) => s.replace(/\s+/g, " ").trim()),
    number: async (key) => Number.parseFloat(await page.textContent(`${lab} [data-${key}]`)),
    label: () => page.getAttribute(`${lab} [data-tray]`, "aria-label"),
    pick: (power) => page.check(`${lab} input[value="${power}"]`, { force: true }),
    power: () => page.$eval(`${lab} input:checked`, (n) => n.value),
  };
}

/** The parts of a stage that reach past its inner edge. */
const cutOff = (page) =>
  page.$eval(lab, (root) => {
    const edge = root.getBoundingClientRect().right - 2;
    return [...root.querySelectorAll("*")]
      .filter((n) => n.getClientRects().length && n.getBoundingClientRect().right > edge)
      .map((n) => n.className || n.tagName);
  });

export default async function (t) {
  const { assert } = t;
  const near = (value, want, by) => assert.ok(Math.abs(value - want) < by, `${value} is not near ${want}`);
  const REST = "At ten minutes each, 2,016 blocks take 14 days. That is one period.";

  // Reduced motion: one period at a time.
  for (const [label, viewport] of [["desktop", { width: 1280, height: 800 }], ["phone", { width: 390, height: 844 }], ["narrow", { width: 360, height: 740 }], ["small", { width: 320, height: 640 }]]) {
    const { page, before, text, number, height, label: tileWords, pick, power } = await ready(t, { viewport, dark: label === "phone" });
    const run = () => page.click(`${lab} [data-run]`);
    const start = await height();
    assert.equal(start, before, `${label}: the stage changed height as the lab started`);
    if (label === "phone") assert.ok(start <= viewport.height - 52, `the stage is ${start}px tall`);

    // It rests at exactly ten minutes, before anything is drawn at random.
    assert.equal(await text("say"), REST);
    assert.equal(await text("pace"), "10.0");
    assert.equal(await text("pace-label"), "Expected block time");
    assert.equal(await text("note"), "Faint squares: ten-minute pace. 24 blocks each.");
    assert.equal(await text("difficulty"), "1.00×");
    assert.equal(await power(), "1");
    assert.equal(await page.getAttribute(`${lab} [data-reset]`, "aria-disabled"), "true");
    assert.match(await tileWords(), /All 2,016 took 14 days, on pace\.$/);
    await page.locator(lab).screenshot({ path: `tests/e2e/out/retarget-${label}-start.png` });

    /** The sentence and the words for the picture give one period one length. */
    const sameTime = async () =>
      assert.equal(/took (.+?), so/.exec(await text("say"))[1], /took (.+?), /.exec((await tileWords()).replace(/^.*All/, ""))[1]);
    /** The reason in the sentence is the difficulty in the figure. */
    const sayWhy = async () => {
      const size = await text("difficulty");
      const why = { "2.00×": "has doubled", "0.50×": "has halved" }[size] ?? `is ${size}`;
      assert.ok((await text("say")).endsWith(` minutes, now that difficulty ${why}.`), await text("say"));
    };
    const rest = await tray(page);
    near(rest.end, rest.line, 0.02);

    // Double the power and run a period, with the keyboard.
    await page.focus(`${lab} input:checked`);
    await page.keyboard.press("ArrowRight");
    assert.equal(await power(), "2");
    assert.equal(await text("say"), "At 2× power, a block comes about every 5 minutes.");
    assert.equal(await text("pace-label"), "Expected block time");
    assert.equal(await text("pace"), "5.0");
    await page.focus(`${lab} [data-run]`);
    await page.keyboard.press("Enter");
    assert.equal(await text("run"), "Run again");
    assert.equal(await text("pace-label"), "Average block time");
    near(await number("pace"), 5, 0.6);
    near(await number("difficulty"), 2, 0.3);
    // The sentence agrees with the figures: the time is the pace over 2,015 gaps, and difficulty
    // moves by two weeks over that time.
    const said = /^2,016 blocks took (\d+) days?(?: (\d+) hours?)?, so the rule (?:raised difficulty by (\d+)%|doubled difficulty)\.$/.exec(await text("say"));
    assert.ok(said, await text("say"));
    const rise = Number(said[3] ?? 100) / 100;
    assert.notEqual(said[3], "100", "a doubling is called one");
    await sameTime();
    const days = Number(said[1]) + Number(said[2] ?? 0) / 24;
    near(days, ((await number("pace")) * 2015) / 1440, 0.12);
    near(1 + rise, 14 / days, 0.03);
    near(1 + rise, await number("difficulty"), 0.011);
    // Early: the marks stand about twice as tall and stop about half way to the line.
    const early = await tray(page);
    near(early.line, 14 / 30, 0.01);
    near(early.end, 7 / 30, 0.04);
    assert.ok(early.tall > rest.tall * 1.6, `${early.tall} tall, ${rest.tall} at rest`);
    assert.match(await tileWords(), /(6|7|8) days early\.$/);
    await page.locator(lab).screenshot({ path: `tests/e2e/out/retarget-${label}-adjusted.png` });
    // Four times the power is not a quarter of ten minutes now, and the sentence says why.
    await pick(4);
    assert.match(await text("say"), /^At 4× power, a block comes about every [45](\.\d)? minutes, now that difficulty /);
    await sayWhy();
    assert.equal(await height(), start, `${label}: the stage changed height with the reason`);
    await page.locator(lab).screenshot({ path: `tests/e2e/out/retarget-${label}-why.png` });
    await pick(2);
    await page.focus(`${lab} [data-run]`);
    await page.keyboard.press("Enter");
    near(await number("pace"), 10, 1);
    assert.match(await text("say"), /^2,016 blocks took 1[345] days.*, so the rule (raised|cut) difficulty by (\d\.\d|1\d)%\.$/);
    assert.equal(await height(), start, `${label}: the stage changed height`);

    // Late: from the start again, half the power. The marks lie low and run far past the line.
    await page.click(`${lab} [data-reset]`);
    assert.equal(await text("say"), REST);
    assert.equal(await power(), "1");
    await pick(0.5);
    await run();
    const late = await tray(page);
    near(late.line, 14 / 30, 0.01);
    near(late.end, 28 / 30, 0.07);
    assert.ok(late.tall < rest.tall * 1.01, `${late.tall} tall, ${rest.tall} at rest`);
    assert.match(await text("say"), /, so the rule (cut difficulty by (4\d|5[1-9])%|halved difficulty)\.$/);
    assert.match(await tileWords(), /1[2-6] days late/);
    await page.locator(lab).screenshot({ path: `tests/e2e/out/retarget-${label}-late.png` });

    // From half to four times the power and back: both hit the limit of four times.
    await pick(4);
    // The last period is over, so the figure is what to expect now, as the sentence says.
    assert.equal(await text("pace-label"), "Expected block time");
    const next = Number(/about every ([\d.]+) minutes/.exec(await text("say"))[1]);
    assert.equal(await number("pace"), next, "the sentence and the figure round one time one way");
    await run();
    await sameTime();
    assert.match(await text("note"), /^Faint squares: ten-minute pace\. (12|8) blocks each\.$/);
    assert.match(await text("say"), /, so the rule raised difficulty fourfold, its limit\.$/);
    await run();
    await pick(0.5);
    await run();
    assert.match(await text("say"), /cut difficulty by 75%, its limit\.$/);
    await sameTime();
    assert.equal(await text("note"), "Faint squares: ten-minute pace. 24 blocks each.");
    // A period this slow gets wider columns, so all of it is still in the picture.
    const slow = await tray(page);
    assert.ok(slow.line < 0.1 && slow.end > slow.line * 4 && slow.end < 1, JSON.stringify(slow));
    assert.equal(await height(), start, `${label}: the stage changed height`);

    if (label !== "desktop") {
      await page.evaluate(() => document.documentElement.style.setProperty("font-size", "24px"));
      assert.deepEqual(await cutOff(page), [], `${label}: large text is cut off`);
    }
  }

  // This seed's first period is 14 days 7 hours by the rule and nearer 8 by the wait for all 2,016.
  const pinned = await ready(t, { seed: "12345" });
  await pinned.page.click(`${lab} [data-run]`);
  assert.match(await pinned.text("say"), /took 14 days 7 hours,/);
  assert.match(await pinned.label(), /took 14 days 7 hours, on pace\.$/);

  // With motion: one press runs one period, can be paused, and then nothing moves.
  const { page, text, number, pick, label } = await ready(t, { reducedMotion: false });
  await pick(2);
  await page.click(`${lab} [data-run]`);
  assert.equal(await text("run"), "Pause");
  const primary = () => page.$eval(`${lab} [data-run]`, (n) => n.classList.contains("btn--primary"));
  assert.equal(await primary(), false, "Pause is not the one main action");
  // The words for the picture keep up with it, about once a second.
  await page.waitForFunction((s) => /^1,\d{3} of 2,016 blocks found in \d days/.test(document.querySelector(s).getAttribute("aria-label")), `${lab} [data-tray]`);
  assert.equal(await text("pace-label"), "Block time so far");
  await page.click(`${lab} [data-run]`);
  assert.equal(await text("run"), "Continue");
  const held = await label();
  await page.waitForTimeout(400);
  assert.equal(await label(), held, "paused is paused");
  assert.equal(await primary(), true);
  // A new power while paused: the sentence and the figure move together.
  const agree = async (power) => {
    await pick(power);
    assert.equal(await text("pace-label"), "Expected block time");
    assert.equal(Number(/about every ([\d.]+) minutes?(?:, now that difficulty .+)?\.$/.exec(await text("say"))[1]), await number("pace"));
  };
  await agree(4);
  await agree(0.5);
  await agree(2);
  await page.click(`${lab} [data-run]`);
  await page.waitForFunction((s) => /the rule (raised|doubled) difficulty/.test(document.querySelector(s).textContent), `${lab} [data-say]`, { timeout: 40_000 });
  assert.equal(await text("run"), "Run again");
  near(await number("difficulty"), 2, 0.3);
  await page.waitForTimeout(1200);
  const draws = await page.$eval(`${lab} [data-tray]`, async (canvas) => {
    const ctx = canvas.getContext("2d");
    const { clearRect } = ctx;
    let n = 0;
    ctx.clearRect = (...box) => {
      n++;
      clearRect.apply(ctx, box);
    };
    await new Promise((r) => setTimeout(r, 500));
    delete ctx.clearRect;
    return n;
  });
  assert.equal(draws, 0, "nothing is drawn at rest");

  // A new power while a period runs: the figure follows the sentence at once, and stays with it.
  await pick(1);
  await page.click(`${lab} [data-run]`);
  await agree(0.5);
  await page.waitForTimeout(400);
  assert.equal(await text("run"), "Pause");
  assert.equal(await text("pace-label"), "Expected block time");

  // Without a pinned seed two readers see two different runs.
  const runs = [];
  for (let i = 0; i < 2; i++) {
    const reader = await ready(t, { seed: null });
    await reader.page.click(`${lab} [data-run]`);
    await reader.page.click(`${lab} [data-run]`);
    runs.push(`${await reader.text("say")} ${await reader.label()} ${await reader.text("difficulty")}`);
  }
  assert.notEqual(runs[0], runs[1]);

  // Without scripts: no blank pictures, no live controls, and sentences that are true as they stand.
  const real = await page.textContent("#retarget [data-real]");
  assert.match(real.replace(/\s+/g, " "), /ended on 27 Dec 2026 took 14 days 21 hours, so the rule cut difficulty by 5\.9%\./);
  const context = await t.browser.newContext({ javaScriptEnabled: false });
  const plain = await context.newPage();
  await plain.goto(t.baseUrl);
  const words = (node) => plain.textContent(node).then((s) => s.replace(/\s+/g, " ").trim());
  assert.equal(await plain.locator(`${lab} canvas:visible`).count(), 0);
  assert.equal(await plain.locator(`${lab} :is(button, input):visible`).count(), 0);
  assert.equal(await plain.locator(`${lab} :is(button, input):enabled`).count(), 0);
  assert.equal(await words(`${lab} [data-say]`), REST);
  assert.equal(await words("#retarget [data-real]"), real.replace(/\s+/g, " ").trim());
  await plain.locator(lab).screenshot({ path: "tests/e2e/out/retarget-plain.png" });
  await context.close();
}
