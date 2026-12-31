// Chapter 8: the shift, the rule and the fault, each checked against the engine itself.
export const name = "grid";

const LAB = '[data-lab="grid"]';
const SEED = 133298; // set by hand, so a new default does not change the figures written out below
const DAY = 144;
const SHIFT = 3 * DAY;

const clean = (text) => text.replace(/\s+/g, " ").trim();
const text = async (page, key) => clean(await page.textContent(`${LAB} [data-${key}]`));
const click = (page, key) => page.click(`${LAB} [data-${key}]`);
const pick = (page, rule) => page.click(`${LAB} label:has([value="${rule}"])`);
const visible = (page, key) => page.isVisible(`${LAB} [data-${key}]`);
const says = (page, key, pattern, timeout = 15000) =>
  page.waitForFunction(
    ([selector, source]) => new RegExp(source).test(document.querySelector(selector).textContent),
    [`${LAB} [data-${key}]`, pattern.source],
    { timeout },
  );

const slide = (page, value) =>
  page.$eval(
    `${LAB} [data-delay]`,
    (input, v) => {
      input.value = v;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    },
    String(value),
  );

/**
 * Runs the engine in the page, on the page's income. It returns plain numbers, worked out here
 * with sums over blocks and none of the lab's own words, so a wrong word or sum cannot agree with itself.
 */
const engine = (page, seed, { flips = [], blocks = null, delay = null } = {}) =>
  page.evaluate(
    async (ask) => {
      const at = (path) => new URL(path, document.baseURI).href;
      const g = await import(at("js/lib/grid.js"));
      const e = await import(at("js/lib/energy.js"));
      const { snapshotBlock } = await import(at("js/lib/mempool.js"));
      const tip = snapshotBlock();
      const rate = e.satsPerKwh({
        difficulty: tip.difficulty,
        joulesPerTerahash: 13.5,
        blockRewardSats: e.subsidySats(tip.height),
      });
      const scenario = g.createScenario({ seed: ask.seed, minerSatsPerKwh: rate });
      const SHIFT = 432;
      const never = g.runPeriod(scenario, g.strategies.never).steps;
      const always = g.runPeriod(scenario, g.strategies.always).steps;
      const gasPrice = g.gasSatsPerKwh(scenario.params);
      const rules = { spare: g.strategies.strike(gasPrice), gas: g.strategies.strike(rate), always: g.strategies.always };
      /** What a run did from one block to another, against the same blocks without miners. */
      const account = (steps, from, to) => {
        const sum = (list, key) => list.slice(from, to).reduce((total, b) => total + b[key] / 6, 0);
        const million = (mwh) => (mwh * 1000 * rate) / 1e6;
        const spare = sum(never, "curtailedMw") - sum(steps, "curtailedMw");
        const gas = sum(steps, "gasMw") - sum(never, "gasMw");
        const town = sum(steps, "unservedMw");
        return {
          sats: million(sum(steps, "minerMw")),
          parts: [million(spare), million(gas), million(town)],
          mwh: [spare, gas, town],
          gasShare: Math.round((100 * gas) / (spare + gas + town)),
          moreGas: Math.round((100 * gas) / sum(never, "gasMw")),
          shortHours: steps.slice(from, to).filter((b) => b.unservedMw > 1e-6).length / 6,
        };
      };
      const manual = g.runPeriod(scenario, g.strategies.manual(ask.flips)).steps;
      const later = (rule) => g.runPeriod(scenario, (block) => block.t >= SHIFT && rule(block)).steps;
      const result = {
        rate,
        height: tip.height,
        shift: account(manual, 0, ask.blocks ?? SHIFT),
        same: account(g.runPeriod(scenario, rules.spare).steps, 0, SHIFT),
        rules: Object.fromEntries(Object.entries(rules).map(([name, rule]) => [name, account(later(rule), SHIFT, 2016)])),
        shortBlocks: always
          .filter((b) => b.unservedMw > 0)
          .sort((a, b) => b.unservedMw - a.unservedMw)
          .map((b) => b.t),
        // Evening blocks where gas carries the miners and nothing is missing.
        gasBlocks: always
          .filter((b) => b.unservedMw === 0 && b.gasMw > 100 && b.windMw + b.solarMw < 20)
          .map((b) => b.t),
      };
      if (ask.delay !== null) {
        const drop = g.runEvent(scenario, { minerTripDelayS: ask.delay });
        const stay = g.runEvent(scenario, { minersRespond: false });
        result.fault = {
          cut: drop.townShedMw,
          stayCut: stay.townShedMw,
          dropLow: drop.nadirHz,
          stayLow: stay.nadirHz,
          tipping: g.tippingDelayS(scenario),
        };
      }
      return result;
    },
    { seed, flips, blocks, delay },
  );

/** The page's figures, worded again here. */
const sats = (million) => (million > 0 ? `${Math.round(million).toLocaleString("en-US")} million` : "0");
const hours = (h) => {
  if (h === 0) return "0 hours";
  if (h < 0.99) return `${Math.round(h * 60)} minutes`;
  const text = String(Number(h.toFixed(1)));
  return `${text} ${text === "1" ? "hour" : "hours"}`;
};
const cells = ({ mwh, sats: earned }) =>
  [...mwh, earned].map((v) => (v < 1e-6 ? "0" : v < 1 ? "<1" : Math.round(v).toLocaleString("en-US")));

const figures = async (page) => [await text(page, "sats"), await text(page, "short")];
const scoreOf = ({ sats: earned, shortHours }) => [`${sats(earned)} sats`, hours(shortHours)];

/** A bar: its parts as the script set them, in million sats, and the lengths drawn, in pixels. */
const bar = (page, selector) =>
  page.$eval(`${LAB} ${selector}`, (node) => {
    const parts = [...node.querySelectorAll("[data-part]")];
    const wide = (n) => n.getBoundingClientRect().width;
    return {
      names: parts.map((n) => n.dataset.part),
      set: parts.map((n) => Number(n.style.getPropertyValue("--part"))),
      drawn: parts.map(wide),
      long: wide(node.querySelector("[data-fill]")),
      room: node.clientWidth,
      tall: node.offsetHeight,
    };
  });

/**
 * One line of step 2: its bar is split as the engine says, the parts add up to its length, and that
 * length is its sats a day on the scale of the whole stage, where `full` a day fills the bar.
 */
async function checkRun(page, key, account, days, full, assert) {
  const { names, set } = await bar(page, `[data-run="${key}"] .grid__bar`);
  assert.deepEqual(names, ["spare", "gas", "town"]);
  set.forEach((share, i) => assert.ok(Math.abs(share - account.parts[i]) < 1e-3, `${key}, ${names[i]}: ${share}`));
  const sum = set.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - account.sats) < 1e-3, `${key}: the parts add up to the total`);
  await page.waitForTimeout(300); // the bar has grown
  const { long, room, drawn } = await bar(page, `[data-run="${key}"] .grid__bar`);
  const aDay = account.sats / days;
  assert.ok(Math.abs(long - (aDay / full) * room) < 1, `${key}: ${long}px of ${room}px for ${aDay} million a day`);
  if (long > 15) assert.ok(Math.abs(drawn.reduce((a, b) => a + b, 0) - long) < 1, `${key}: the parts fill it, ${drawn}`);
  drawn.forEach((part, i) => assert.equal(part > 0, account.parts[i] > 1e-6, `${key}: ${names[i]} shows`));
  assert.equal(clean(await page.textContent(`${LAB} [data-run="${key}"] [data-earned]`)), `${sats(aDay)} sats a day`, key);
  const flag = page.locator(`${LAB} [data-run="${key}"] [data-town]`);
  if (await flag.count()) assert.equal(await flag.isVisible(), account.shortHours > 0, `${key}: the town's flag`);
}

const RULE_NAMES = { spare: "Spare only", gas: "Also on gas", always: "Never stop" };
/** The names a reader sees, one for each bar on show. */
const names = (page) =>
  page.$$eval(`${LAB} .grid__row`, (rows) =>
    rows
      .filter((row) => row.checkVisibility({ checkVisibilityCSS: true }))
      .map((row) => row.querySelector(".grid__name").innerText.replace(/\u25b2?\s*Town short/, "").trim()),
  );

const table = (page) =>
  page.$$eval("#grid [data-total]", (rows) =>
    Object.fromEntries(rows.map((r) => [r.dataset.total, [...r.querySelectorAll("td")].map((c) => c.textContent)])),
  );

/** Keeps every word drawn on a canvas since it was last cleared, on the canvas itself. */
const listen = (page) =>
  page.evaluate(() => {
    const proto = CanvasRenderingContext2D.prototype;
    const { fillText, clearRect } = proto;
    proto.clearRect = function (...box) {
      this.canvas.words = [];
      return clearRect.apply(this, box);
    };
    proto.fillText = function (text, ...at) {
      this.canvas.words?.push(text);
      return fillText.call(this, text, ...at);
    };
  });
const drawnWords = async (page, key) => {
  await page.waitForTimeout(150); // the picture follows the click
  return page.$eval(`${LAB} [data-${key}]`, (canvas) => canvas.words ?? []);
};

/** How many different colours a canvas holds: a blank one has a single value. */
const painted = (page, key) =>
  page.$eval(`${LAB} [data-${key}]`, (canvas) => {
    const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
    const seen = new Set();
    for (let i = 0; i < data.length; i += 4 * 37) seen.add(`${data[i]},${data[i + 1]},${data[i + 2]},${data[i + 3]}`);
    return seen.size;
  });

/** The pixels of the shift's picture around one block, top to bottom, as [r, g, b] rows. */
const column = (page, block, wide) =>
  page.$eval(
    `${LAB} [data-canvas]`,
    (canvas, [t, shift, w]) => {
      const x = Math.round(((t + 0.5) / shift) * canvas.width - w / 2);
      const { data } = canvas.getContext("2d").getImageData(x, 0, w, canvas.height);
      return Array.from({ length: canvas.height }, (_, y) =>
        Array.from({ length: w }, (_, i) => {
          const [r, g, b, a] = data.slice(4 * (y * w + i), 4 * (y * w + i) + 4);
          return [r, g, b].map((v) => (v * a) / 255 + 255 - a); // over white
        }),
      );
    },
    [block, SHIFT, wide],
  );

const spill = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

/** The controls a reader can see and use in the act on show. */
const working = (page) =>
  page.$$eval(`${LAB} .grid__act.is-on button`, (nodes) =>
    nodes
      .filter((n) => n.checkVisibility({ checkVisibilityCSS: true }) && !n.disabled && n.ariaDisabled !== "true")
      .map((n) => (n.dataset.switch === undefined ? n.textContent.trim() : "switch")),
  );
const primaries = (page) =>
  page.$$eval(
    `${LAB} .btn--primary`,
    (nodes) => nodes.filter((n) => n.checkVisibility({ checkVisibilityCSS: true })).length,
  );

/**
 * What a reader sees in the step on show, thing by thing: the stamp, the sentence, the picture, each
 * figure (with the bar that is part of it), each input and each button.
 */
const things = (page) =>
  page.$$eval(
    `${LAB} :is(.stage__stamp, .grid__say, canvas, .stat, .grid__row, .grid__switch, .seg, .slider, .btn)`,
    (nodes) =>
      nodes
        .filter((n) => n.checkVisibility({ checkVisibilityCSS: true }))
        .map((n) => n.dataset.run ?? (n.matches(".btn") ? n.textContent.trim() : n.className || n.tagName)),
  );

/** WCAG contrast of an element's words, or of its fill, against the first solid colour behind it. */
const contrast = (page, selector, { fill = false } = {}) =>
  page.$eval(
    selector,
    (node, asFill) => {
      const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
      const paint = (layers) => {
        ctx.clearRect(0, 0, 1, 1);
        for (const color of layers) {
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
        }
        const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].map((v) =>
          v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
        );
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const layers = [];
      for (let n = asFill ? node.parentElement : node; n; n = n.parentElement) layers.unshift(getComputedStyle(n).backgroundColor);
      const style = getComputedStyle(node);
      const [a, b] = [paint(layers), paint([...layers, asFill ? style.backgroundColor : style.color])];
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    },
    fill,
  );

export default async function ({ browser, baseUrl, open, shot, assert }) {
  const start = async ({ seed = SEED, ...options } = {}) => {
    const page = await open({ viewport: { width: 1280, height: 900 }, ...options });
    if (seed !== null) await page.$eval(LAB, (n, s) => (n.dataset.seed = s), String(seed));
    await page.$eval(LAB, (n) => n.scrollIntoView({ block: "start", behavior: "instant" }));
    await page.waitForSelector(`${LAB}[data-lab-state="ready"]`);
    await page.waitForFunction(() => document.fonts.status === "loaded");
    await page.waitForTimeout(150);
    return page;
  };

  // ----- Before the lab starts, the stage already has its height, so what follows stays put.
  for (const viewport of [{ width: 390, height: 664 }, { width: 1280, height: 650 }]) {
    const early = await open({ viewport });
    const tall = () => early.$eval(LAB, (n) => [n.dataset.labState ?? "waiting", n.offsetHeight]);
    await early.evaluate(() => document.fonts.ready);
    const [state, reserved] = await tall();
    assert.equal(state, "waiting", "the reader is still at the top");
    assert.equal(await early.locator(`${LAB} button:visible`).count(), 0, "nothing on show that cannot work");
    await early.$eval("#end", (n) => n.scrollIntoView({ block: "start", behavior: "instant" }));
    await early.waitForSelector(`${LAB}[data-lab-state="ready"]`);
    await early.waitForTimeout(150);
    assert.equal((await tall())[1], reserved, `${viewport.width}px: the stage grew when it started`);
  }

  // ----- Step 1, in steps of half a day: every figure is the engine's.
  const page = await start();
  assert.ok((await painted(page, "canvas")) > 5, "the picture is drawn at the start");
  assert.match(await page.getAttribute(`${LAB} [data-canvas]`, "aria-label"), /The town needs \d+/);
  assert.deepEqual(await working(page), ["Start"], "one thing to press");
  assert.ok(!(await visible(page, "score")), "no figures before the start");
  assert.equal(
    await text(page, "say"),
    "Switch the miners on when power goes to waste. Switch them off before the town runs short.",
  );
  assert.equal(clean(await page.textContent(`${LAB} .stage__stamp`)), "Illustrative A made-up grid 1 of 3 \u00b7 Your shift");
  await click(page, "play");
  assert.deepEqual(await working(page), ["switch", "Step ahead", "Skip to the end"]);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.switch), "", "the keyboard goes to the switch");

  // Space on the stage works the switch, and Space on the switch itself does so once.
  const checked = () => page.getAttribute(`${LAB} [data-switch]`, "aria-checked");
  await page.focus(LAB);
  await page.keyboard.press("Space");
  assert.equal(await checked(), "true");
  await page.focus(`${LAB} [data-switch]`);
  await page.keyboard.press("Space");
  assert.equal(await checked(), "false");
  await page.keyboard.press("Space");
  assert.equal(await checked(), "true");

  await click(page, "ahead");
  assert.match(await text(page, "say"), /^Evening is coming\. Switch off before the town runs short\.$/);
  assert.match(await text(page, "where"), /^Day 1, (afternoon|evening)$/);

  // With the miners left on, the picture shows what the engine says about each block.
  const flips = [{ t: 0, on: true }];
  const seen = await engine(page, SEED);
  const red = ([r, green, b]) => r > 140 && green < 70 && b < 70;
  const inPicture = (t) => t < SHIFT;
  const missing = seen.shortBlocks.find((t) => t < DAY);
  await click(page, "ahead"); // midnight, so the first evening is drawn at full strength
  assert.ok((await column(page, missing, 1)).filter(([one]) => red(one)).length > 3, "red where the town is short");
  const carried = seen.gasBlocks.find((t) => inPicture(t) && !seen.shortBlocks.some((s) => Math.abs(s - t) < 5));
  assert.ok(carried !== undefined, "this weather has a gas-only stretch");
  const rows = (await column(page, carried, 4)).slice(36); // below the words along the top
  assert.ok(!rows.some((row) => row.some(red)), "no red where nothing is missing");
  // Down from the top: the miners' band starts, then comes the town's dark line. Between them the
  // fuel shows: a good part of the pixels are grey, neither the bare surface nor orange lines.
  const dark = ([r, green, b]) => r < 60 && green < 60 && b < 60;
  const surface = rows[0][0];
  const bare = (pixel) => pixel.every((v, i) => Math.abs(v - surface[i]) < 12);
  const town = rows.findIndex((row) => row.some(dark));
  const band = rows.findIndex((row) => row.every((pixel) => !bare(pixel)));
  assert.ok(band > 0 && town > band + 12, `a band above the town's line, ${band} to ${town}`);
  const inside = rows.slice(band + 5, town - 5).flat();
  const grey = inside.filter((pixel) => !bare(pixel) && Math.max(...pixel) - Math.min(...pixel) < 24);
  assert.ok(grey.length > inside.length * 0.3, `gas shows under the miners' band, ${grey.length} of ${inside.length}`);

  const dayOne = await engine(page, SEED, { flips, blocks: DAY });
  assert.deepEqual(await figures(page), scoreOf(dayOne.shift), "one day on");
  assert.equal(await text(page, "sats-label"), "Miners earned", "the figure says what it is");
  assert.equal(await page.$eval(`${LAB} [data-sats]`, (n) => n.closest(".stat").querySelector("dt").textContent), "Miners earned");
  assert.equal(await page.locator(`${LAB} .grid__act--shift .grid__bar`).count(), 0, "no bar without a key while the days run");
  assert.match(await text(page, "sats-stamp"), /^Snapshot · Block [\d,]+ · \d+ [A-Z][a-z]{2} \d{4}$/);
  assert.match(await text(page, "say"), /^Day 1: the town was short of power for /);
  await click(page, "switch");
  flips.push({ t: DAY, on: false });
  await click(page, "ahead");
  await click(page, "ahead");
  assert.deepEqual(await figures(page), scoreOf((await engine(page, SEED, { flips, blocks: 2 * DAY })).shift), "one day off");
  await click(page, "switch");
  flips.push({ t: 2 * DAY, on: true });
  await click(page, "ahead");
  assert.equal(await primaries(page), 0, "miners on: nothing beside the switch is filled");
  await click(page, "switch");
  assert.equal(await primaries(page), 1, "miners off: the way on is");
  await click(page, "switch");
  await click(page, "ahead");

  // ----- Step 2: the reader's three days beside the same days on spare power, then the rules.
  assert.ok(await visible(page, "outcome"));
  assert.ok(!(await visible(page, "canvas")), "one step at a time");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.outcome), "", "focus lands on the verdict");
  assert.deepEqual(await working(page), ["Play again"], "only the rules and a new try");
  assert.equal(await page.locator(`${LAB} [name="grid-rule"]:checked`).count(), 0);
  assert.equal(await text(page, "where"), "2 of 3 \u00b7 The rule");
  await page.$eval(`${LAB} [data-next]`, (n) => n.click());
  assert.ok(await visible(page, "outcome"), "no fault before a rule");
  const wanted = await engine(page, SEED, { flips });
  // One scale for every bar: the most a rule earns in a day in this weather.
  const most = Math.max(...Object.values(wanted.rules).map((account) => account.sats / 11));
  await checkRun(page, "you", wanted.shift, 3, most, assert);
  await checkRun(page, "same", wanted.same, 3, most, assert);
  assert.equal(
    await text(page, "outcome"),
    `Your 3 days: ${sats(wanted.shift.sats / 3)} sats a day, ${wanted.shift.gasShare}% on gas, town short ${hours(wanted.shift.shortHours)} in all.`,
  );
  assert.ok(!(await page.isVisible(`${LAB} [data-run="rule"]`)), "no row, bar or slab before a choice");
  assert.ok(!(await page.isVisible(`${LAB} [data-run="rule"] .grid__bar`)));
  assert.deepEqual(await names(page), ["You", "Spare only"]);
  assert.match(await text(page, "sats-stamp"), /^(Snapshot|Live) \u00b7 Block/);
  assert.ok(await visible(page, "sats-stamp"), "the sats say where their rate is from");
  const yours = await page.textContent(`${LAB} [data-run="you"]`);
  const lineFor = {
    spare: (n) => `Spare only, days 4 to 14: ${n} sats a day, no extra gas, town never short.`,
    gas: (n) => `Also on gas, days 4 to 14: ${n} sats a day, 29% more gas, town never short.`,
    always: (n) => `Never stop, days 4 to 14: ${n} sats a day, 30% more gas, town short 4.8 hours in all.`,
  };
  const mostDays = wanted.rules.always.sats;
  for (const rule of ["gas", "spare", "always"]) {
    await pick(page, rule);
    const account = wanted.rules[rule];
    await checkRun(page, "rule", account, 11, most, assert);
    // Written out for this weather. Only the sats follow the income, which follows the chain.
    assert.equal(await text(page, "outcome"), lineFor[rule](sats(account.sats / 11)), rule);
    const onTheBar = clean(await page.textContent(`${LAB} [data-run="rule"] [data-earned]`));
    assert.ok((await text(page, "outcome")).includes(onTheBar), `${rule}: the sentence and the bar say ${onTheBar}`);
    assert.deepEqual(await names(page), ["You", "Spare only", RULE_NAMES[rule]], "every bar on show has a name");
    assert.equal(await text(page, "rest"), "Days 4 to 14");
    assert.match(await page.textContent("#grid-yours"), /^Days 1 to 3 /, "each group is headed by its own days");
    assert.equal(await page.textContent(`${LAB} [data-run="you"]`), yours, "a rule changes nothing in the reader's days");
  }
  assert.deepEqual([wanted.rules.gas.moreGas, wanted.rules.always.moreGas], [29, 30], "the literals are the engine's");
  assert.equal(hours(wanted.rules.always.shortHours), "4.8 hours");
  assert.ok(Math.abs(mostDays - (20 * 11 * 24 * 1000 * wanted.rate) / 1e6) < 0.01, "20 MW for 11 days");
  assert.deepEqual(await table(page), {
    you: cells(wanted.shift),
    same: cells(wanted.same),
    ...Object.fromEntries(Object.entries(wanted.rules).map(([name, account]) => [name, cells(account)])),
  });
  assert.deepEqual(await working(page), ["Next: the fault", "Play again"]);
  assert.equal(await primaries(page), 1);

  // ----- Step 3: two traces, the edge of "too late", and a slider that can lose the town.
  await click(page, "next");
  assert.equal(await text(page, "where"), "3 of 3 \u00b7 The fault");
  assert.deepEqual(await working(page), ["Knock out a wind farm", "Back"]);
  await click(page, "back");
  assert.ok(await visible(page, "outcome"), "a way back to the rules");
  await click(page, "next");
  assert.ok(!(await visible(page, "tipping")), "the edge is not given away");
  const calm = await painted(page, "trace");
  await click(page, "trip");
  await page.waitForTimeout(100);
  assert.ok((await painted(page, "trace")) > calm, "the traces are drawn");
  assert.deepEqual(await working(page), ["What this shows", "Play again"]);
  assert.equal(
    await text(page, "fault-say"),
    "In time: nobody loses power. If the miners stay on, 13 MW of the town is cut off.",
  );
  const outcomes = new Set();
  for (const delay of [0.1, 0.25, 0.5, 0.6, 0.8, 1]) {
    await slide(page, delay);
    const { fault } = await engine(page, SEED, { delay });
    const cut = `${Number((fault.cut || fault.stayCut).toPrecision(2))} MW of the town is cut off`;
    const line = await text(page, "fault-say");
    assert.ok(line.startsWith(fault.cut > 0 ? `Too slow: ${cut}` : "In time: nobody loses power."), line);
    assert.ok(line.includes(cut), line);
    // Each low point under its own name, in the picture's words.
    const [stayLow, dropLow] = [fault.stayLow, fault.dropLow].map((f) => `${f.toFixed(2)} Hz`);
    const picture = await page.getAttribute(`${LAB} [data-trace]`, "aria-label");
    assert.ok(picture.includes(`Miners stay on: lowest ${stayLow}`), picture);
    assert.ok(picture.includes(`Miners switch off: lowest ${dropLow}`), picture);
    assert.equal(fault.cut > 0, delay > fault.tipping, `the edge holds at ${delay} s`);
    outcomes.add(fault.cut > 0);
  }
  assert.equal(outcomes.size, 2, "the slider reaches both outcomes");
  const { fault } = await engine(page, SEED, { delay: 1 });
  assert.match(await page.textContent(`${LAB} [data-tipping]`), /\u00a0s$/, "the unit stays with its number");
  assert.equal(await text(page, "tipping"), `Too late after ${fault.tipping} s`);
  const mark = await page.$eval(`${LAB} [data-tipping]`, (node) => {
    const input = document.querySelector("#grid-delay");
    const box = input.getBoundingClientRect();
    const thumb = 28;
    const share = (node.getBoundingClientRect().right - 1 - box.left - thumb / 2) / (box.width - thumb);
    return Number(input.min) + share * (input.max - input.min);
  });
  assert.ok(Math.abs(mark - fault.tipping) < 0.02, `the mark stands at ${mark} s`);

  // The last button leads to the words after the stage, not past them.
  // They wait until now, so the page gives no answer away before the reader has played.
  const told = () => page.$$eval("#grid [data-takeaway] p", (list) => list.filter((n) => n.checkVisibility()).map((n) => n.textContent.replace(/\s+/g, " ").trim()));
  assert.equal((await told())[0], "Play the three steps, then see what this grid showed.");
  assert.ok(!(await told()).some((line) => line.startsWith("Miners make no power")), "not before the button");
  await click(page, "finish");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.takeaway), "");
  assert.equal(await text(page, "announce"), "What this grid showed is now below the stage.");
  assert.equal(
    (await told())[0],
    'Miners make no power. With "spare only", they used power that would have been wasted. ' +
      'With "also on gas", they earned 72 million sats a day, against 7 million with "spare only", before the power bill, and burned 29% more gas. ' +
      'With "never stop", they also left the town short. In the fault, stopping in time kept the town\'s power on, and stopping late did not.',
  );
  const words8 = await page.$eval("#grid [data-takeaway]", (n) => n.getBoundingClientRect().toJSON());
  assert.ok(words8.top >= 52 && words8.top < 200, `the takeaway starts at ${words8.top}`);

  // ----- Ways back: same weather, then new weather.
  // A new shift takes the answer away again, whichever button begins it.
  const untold = async () => {
    const lines = await told();
    return lines[0] === "Play the three steps, then see what this grid showed." && !lines.some((line) => line.startsWith("Miners make no power"));
  };
  assert.ok(!(await untold()));
  await click(page, "restart");
  assert.ok(await untold(), "the invitation is back");
  assert.deepEqual(await working(page), ["Start", "New weather"]);
  const held = () => page.evaluate(() => document.activeElement.textContent.trim());
  assert.equal(await held(), "Start", "the keyboard lands on the first control after the fault");
  await click(page, "play");
  await click(page, "skip");
  await click(page, "again");
  assert.equal(await held(), "Start", "and after the rules");
  assert.equal(await page.$eval(LAB, (n) => n.dataset.seed), String(SEED));
  await click(page, "weather");
  assert.ok(await untold(), "new weather gives nothing away");
  const seed = Number(await page.$eval(LAB, (n) => n.dataset.seed));
  assert.notEqual(seed, SEED);
  await click(page, "play");
  await click(page, "ahead");
  await click(page, "ahead");
  assert.deepEqual(await figures(page), scoreOf((await engine(page, seed, { blocks: DAY })).shift), "the new weather is the engine's");

  // ----- The sign over a shortage agrees with the figure: a forecast until it has begun, and gone
  // when the switch takes the shortage out of the forecast. The figure is a number, never "never".
  for (const [width, height] of [[390, 664], [1280, 800]]) {
    const view = await start({ viewport: { width, height } });
    await listen(view);
    const signs = async () => (await drawnWords(view, "canvas")).filter((word) => /short/i.test(word));
    const short = () => text(view, "short");
    await click(view, "play");
    await click(view, "switch");
    assert.deepEqual(await signs(), ["Will run short"], `${width}px: nothing has happened yet`);
    assert.equal(await short(), "0 hours");
    await click(view, "switch");
    assert.deepEqual(await signs(), [], `${width}px: off, no shortage ahead`);
    await click(view, "switch");
    await click(view, "ahead"); // to the evening
    assert.deepEqual(await signs(), ["Will run short"], `${width}px: still ahead`);
    assert.equal(await short(), "0 hours");
    await click(view, "ahead"); // past it, to midnight
    assert.notEqual(await short(), "0 hours");
    await click(view, "switch");
    assert.deepEqual(await signs(), ["Town short"], `${width}px: it happened, and no other is ahead`);
    assert.ok((await drawnWords(view, "canvas")).length <= 6, "six words on the picture at most");
    assert.doesNotMatch(await view.textContent(`${LAB} [data-score]`), /never/i);
  }
  {
    // While time runs, the two change together.
    const view = await start({ reducedMotion: false, viewport: { width: 390, height: 664 } });
    await listen(view);
    await click(view, "play");
    await click(view, "switch");
    await says(view, "say", /^Evening is coming/);
    await click(view, "play");
    const pairs = await view.evaluate(
      (lab) =>
        new Promise((done) => {
          const seen = new Set();
          const from = performance.now();
          const look = () => {
            const signs = document.querySelector(`${lab} [data-canvas]`).words.filter((word) => /short/i.test(word));
            seen.add(`${signs[0]}, ${/^0 /.test(document.querySelector(`${lab} [data-short]`).textContent) ? "0" : "more"}`);
            if (performance.now() - from < 5000) requestAnimationFrame(look);
            else done([...seen]);
          };
          requestAnimationFrame(look);
        }),
      LAB,
    );
    assert.deepEqual(pairs.slice(0, 2), ["Will run short, 0", "Town short, more"]);
    assert.ok(!pairs.includes("Town short, 0"), `${pairs}`);
  }

  // ----- "Town short" is what has happened, so it never falls, however often the switch is flipped.
  {
    const view = await start({ reducedMotion: false });
    await click(view, "play");
    await click(view, "switch");
    await says(view, "say", /^Evening is coming/);
    await click(view, "play");
    const seen = await view.evaluate(
      (lab) =>
        new Promise((done) => {
          const at = (key) => document.querySelector(`${lab} [data-${key}]`);
          const blocks = () => {
            const [, n, unit] = at("short").textContent.match(/^([\d.]+) (\w+)/);
            return Math.round(Number(n) * (unit === "minutes" ? 1 : 60));
          };
          const list = [];
          const from = performance.now();
          let frame = 0;
          const look = () => {
            list.push(blocks());
            if (list.at(-1) > 0 && frame++ % 5 === 0) {
              at("switch").click();
              list.push(blocks());
            }
            if (performance.now() - from < 5000) requestAnimationFrame(look);
            else done(list);
          };
          requestAnimationFrame(look);
        }),
      LAB,
    );
    assert.ok(seen.at(-1) > 0, "the town was short");
    seen.forEach((value, i) => assert.ok(i === 0 || value >= seen[i - 1], `it fell from ${seen[i - 1]} to ${value} minutes`));
    await view.close();
  }

  // ----- Waste looks the same in the sentence and in the picture: the same colour, in stripes on the
  // bare stage. "Sun" is written in the part of the sun the town uses.
  for (const dark of [false, true]) {
    const view = await start({ dark });
    const cool = await view.$eval(LAB, (n) => {
      const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
      ctx.fillStyle = getComputedStyle(n).getPropertyValue("--cool");
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    });
    const swatch = await view.$eval(`${LAB} .grid__source--waste`, (n) => getComputedStyle(n, "::before").backgroundImage);
    assert.ok(swatch.startsWith("repeating-linear-gradient") && swatch.includes(`rgb(${cool.join(", ")})`), swatch);
    const { block, low, high } = await view.evaluate(async (seed) => {
      const g = await import(new URL("js/lib/grid.js", document.baseURI).href);
      const scenario = g.createScenario({ seed, minerSatsPerKwh: 153 });
      const { steps } = g.runPeriod(scenario, g.strategies.never);
      const list = steps.slice(0, 432);
      const most = list.reduce((x, b, i) => (b.curtailedMw > list[x].curtailedMw ? i : x), 0);
      const top = scenario.windMw.reduce(
        (x, wind, i) => Math.max(x, wind + scenario.solarMw[i] + scenario.params.gasMinMw, scenario.demandMw[i] + scenario.params.minerMw), 0);
      return { block: most, low: list[most].demandMw / top, high: (list[most].demandMw + list[most].curtailedMw) / top };
    }, SEED);
    const rows = await column(view, block, 6);
    const size = await view.$eval(`${LAB} [data-canvas]`, () => parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.8125 * 2);
    const y = (share) => Math.round(rows.length - 1 - share * (rows.length - 1 - size));
    const inside = rows.slice(y(high) + 8, y(low) - 8).flat();
    const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 14);
    const surface = await view.$eval(LAB, (n) => getComputedStyle(n).backgroundColor.match(/\d+/g).slice(0, 3).map(Number));
    assert.ok(inside.length > 200, `a wasted area to look at, ${inside.length}`);
    // Every pixel is the stage, the cool colour, or a mix of the two along a stripe's edge.
    const share = (pixel) => cool.reduce((sum, v, i) => sum + (pixel[i] - surface[i]) * (v - surface[i]), 0) / cool.reduce((sum, v, i) => sum + (v - surface[i]) ** 2, 0);
    const mixed = inside.filter((pixel) => near(pixel, surface.map((v, i) => v + share(pixel) * (cool[i] - v))));
    assert.ok(mixed.length > inside.length * 0.98, `only stripes: ${mixed.length} of ${inside.length}`);
    assert.ok(inside.some((pixel) => share(pixel) > 0.85) && inside.some((pixel) => share(pixel) < 0.1), "both the stripe and the gap");
    await view.close();
  }

  // ----- One scale, in every weather and for every kind of reader: the lengths and the sats a day of
  // all the bars on show have the same ratio, within a pixel. 60614 and 108935 never run short later.
  for (const seed of [SEED, 60614, 108935, 230569]) {
    for (const reader of ["none", "until the evening", "always"]) {
      const view = await start({ seed, viewport: { width: 390, height: 664 } });
      await click(view, "play");
      if (reader !== "none") await click(view, "switch");
      if (reader === "until the evening") {
        await click(view, "ahead");
        await click(view, "switch");
      }
      await click(view, "skip");
      const known = reader === "until the evening" ? null : await engine(view, seed, { flips: [{ t: 0, on: reader === "always" }] });
      for (const rule of ["spare", "gas", "always"]) {
        await pick(view, rule);
        await view.waitForTimeout(300);
        const runs = [];
        for (const [key, days] of [["you", 3], ["same", 3], ["rule", 11]]) {
          const { set, long, room, tall } = await bar(view, `[data-run="${key}"] .grid__bar`);
          runs.push({ key, long, room, tall, aDay: set.reduce((x, y) => x + y, 0) / days });
          const account = known && { you: known.shift, same: known.same, rule: known.rules[rule] }[key];
          if (account) assert.ok(Math.abs(runs.at(-1).aDay - account.sats / days) < 1e-3, `${seed}, ${reader}, ${key}: the engine's sats`);
        }
        const state = `${seed}, ${reader}, ${rule}`;
        const longest = runs.reduce((x, y) => (y.aDay > x.aDay ? y : x));
        for (const { key, long, room, tall, aDay } of runs) {
          assert.ok(Math.abs(tall - runs[0].tall) <= 1, `${state}, ${key}: bars of one height, ${tall}px`);
          assert.ok(tall > 0 && tall <= 20, `${state}, ${key}: a thin bar, ${tall}px`);
          assert.equal(room, runs[0].room, `${state}: bars of one width`);
          assert.ok(Math.abs(long - (longest.long * aDay) / longest.aDay) < 1, `${state}, ${key}: ${long}px for ${aDay}`);
          assert.ok(long <= room + 0.5, `${state}, ${key}: inside its room`);
        }
        const [you, same, chosen] = runs;
        if (reader === "none") assert.equal(you.long, 0, `${state}: nothing earned, nothing drawn`);
        if (rule === "always") assert.ok(Math.abs(chosen.long - chosen.room) < 1, `${state}: never stopping fills the bar`);
        if (rule === "spare") assert.ok(Math.max(same.long, chosen.long) < chosen.room / 3, `${state}: spare power is a short bar`);
      }
      assert.equal(await view.isVisible(`${LAB} [data-run="rule"] [data-town]`), ![60614, 108935].includes(seed), `${seed}: the flag`);
      await view.close();
    }
  }

  // ----- Real time: it runs, waits before the first evening, and stops when told or unseen.
  const live = await start({ reducedMotion: false });
  assert.deepEqual(await working(live), ["Start"]);
  await click(live, "play");
  assert.deepEqual(await working(live), ["switch", "Pause"]);
  await live.keyboard.press("Space");
  assert.equal(await live.getAttribute(`${LAB} [data-switch]`, "aria-checked"), "true");
  assert.equal(await live.getAttribute(`${LAB} [data-say]`, "aria-live"), "off", "quiet while time runs");
  assert.match(await text(live, "say"), /^The miners are (running on|on part|burning)/, "a flip is answered at once");
  await live.keyboard.press("Space");
  assert.match(await text(live, "say"), /^(No power to spare|Spare power is going to waste)/, "and so is the next");
  await live.keyboard.press("Space");
  await says(live, "say", /^Evening is coming\. Switch off/);
  assert.equal(await text(live, "play"), "Continue", "the game waits by itself");
  assert.equal(await primaries(live), 0, "Continue is not the thing to press while the miners are on");
  await click(live, "switch");
  assert.match(await live.getAttribute(`${LAB} [data-play]`, "class"), /btn--primary/, "and is once they are off");
  await click(live, "switch");
  const waits = await text(live, "sats");
  await live.waitForTimeout(400);
  assert.equal(await text(live, "sats"), waits, "waiting means waiting");
  await click(live, "play");
  await says(live, "say", /^The town is short of power/);
  await says(live, "announce", /^The town is short of power\.$/);
  await says(live, "announce", /^Day 1: the town was short/);
  assert.equal(await text(live, "play"), "Pause");
  await live.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await says(live, "play", /^Continue$/);
  await live.$eval(LAB, (n) => n.scrollIntoView({ block: "start", behavior: "instant" }));
  await live.waitForTimeout(200);
  assert.equal(await text(live, "play"), "Continue", "coming back does not start the clock");
  // Left to run out by itself, with the keyboard on the switch, the shift hands focus to the verdict.
  await click(live, "play");
  await says(live, "outcome", /^Your 3 days/, 60000);
  assert.equal(await live.evaluate(() => document.activeElement.dataset.outcome), "", "focus lands on the verdict");
  await pick(live, "always");
  assert.match(await text(live, "outcome"), /^Never stop, days 4 to 14/);
  await click(live, "next");
  await live.focus(`${LAB} [data-trip]`);
  const pressed = Date.now();
  await live.keyboard.press("Enter");
  await says(live, "fault-say", /cut off/);
  const took = Date.now() - pressed;
  assert.ok(took < 3000, `the result came after ${took} ms`);
  assert.equal(await live.getAttribute(`${LAB} [data-finish]`, "aria-disabled"), "false", "its button lands with it");
  assert.equal(await live.evaluate(() => document.activeElement.dataset.finish), "");

  // ----- Start: the long goal gives way to the figures at once. At no moment are its words on them,
  // or in more lines than the head keeps for a sentence.
  {
    const view = await start({ reducedMotion: false, viewport: { width: 390, height: 664 } });
    const { count, wrong, first } = await view.evaluate(
      (lab) =>
        new Promise((done) => {
          const at = (key) => document.querySelector(`${lab} [data-${key}]`);
          const say = at("say");
          const wrong = [];
          let count = 0;
          let first = null;
          const look = () => {
            count++;
            first ??= say.textContent;
            const range = document.createRange();
            range.selectNodeContents(say);
            const words = range.getBoundingClientRect();
            const row = Number.parseFloat(getComputedStyle(at("head")).gridTemplateRows);
            if (words.height > row + 1) wrong.push(`${words.height}px of words in ${row}px: ${say.textContent}`);
            for (const box of [say, range].map((n) => n.getBoundingClientRect())) {
              for (const figure of document.querySelectorAll(`${lab} .grid__totals :is(dt, dd)`)) {
                const over = figure.getBoundingClientRect();
                if (box.bottom > over.top + 0.5 && over.bottom > box.top + 0.5) wrong.push(`on "${figure.textContent}": ${say.textContent}`);
              }
            }
          };
          at("play").click();
          look();
          const timer = setInterval(look, 50);
          setTimeout(() => {
            clearInterval(timer);
            done({ count, wrong, first });
          }, 1500);
        }),
      LAB,
    );
    assert.ok(count >= 20, `looked ${count} times`);
    assert.deepEqual(wrong, [], "the sentence and the figures overlap after Start");
    assert.match(first, /^(No power to spare|Spare power is going to waste)/, "the words of the first block");
    await view.close();
  }

  // ----- Nothing moves, so nothing is drawn: at rest the lab asks for no frames.
  const frames = await live.evaluate(async (lab) => {
    const canvases = [...document.querySelectorAll(`${lab} canvas`)];
    let count = 0;
    for (const canvas of canvases) {
      const ctx = canvas.getContext("2d");
      const clear = ctx.clearRect.bind(ctx);
      ctx.clearRect = (...box) => (count++, clear(...box));
    }
    const ask = window.requestAnimationFrame;
    let asked = 0;
    window.requestAnimationFrame = (fn) => (asked++, ask(fn));
    await new Promise((done) => setTimeout(done, 500));
    window.requestAnimationFrame = ask;
    return [count, asked];
  }, LAB);
  assert.deepEqual(frames, [0, 0], "drawing or waiting for frames at rest");

  // ----- On every phone nothing moves when the time of day changes, and the fault's picture keeps its
  // place and its height under the finger. The clock runs six times faster here.
  await Promise.all(
    [[320], [360], [375], [390], [412], [430], [360, 24], [430, 24]].map(async ([width, font]) => {
      const view = await start({ reducedMotion: false, viewport: { width, height: 740 } });
      const phone = `${width}px${font ? `, ${font}px text` : ""}`;
      if (font) await view.evaluate((size) => document.documentElement.style.setProperty("font-size", `${size}px`), font);
      await view.$eval(LAB, (n) => n.scrollIntoView({ block: "start", behavior: "instant" }));
      await view.waitForTimeout(150);
      const { tops, parts } = await view.evaluate(async (lab) => {
        const ask = window.requestAnimationFrame.bind(window);
        const now = performance.now.bind(performance);
        performance.now = () => now() * 6;
        window.requestAnimationFrame = (fn) => ask((time) => fn(time * 6));
        const at = (key) => document.querySelector(`${lab} [data-${key}]`);
        const stage = document.querySelector(lab);
        const tops = new Set();
        const parts = new Set();
        const playing = () => at(`act="shift"`).classList.contains("is-on");
        const look = () => {
          tops.add((at("canvas").getBoundingClientRect().top - stage.getBoundingClientRect().top).toFixed(1));
          parts.add(at("where").textContent);
        };
        look();
        at("play").click();
        for (let i = 0; playing() && i < 5000; i++) {
          look();
          if (i % 40 === 0) at("switch").click();
          if (at("play").textContent === "Continue") at("play").click();
          await new Promise((next) => ask(next));
        }
        return { tops: [...tops], parts: [...parts] };
      }, LAB);
      for (const day of [1, 2, 3]) {
        for (const part of ["night", "morning", "afternoon", "evening"]) assert.ok(parts.includes(`Day ${day}, ${part}`), `${phone}: day ${day}, ${part}`);
      }
      assert.equal(tops.length, 1, `${phone}: the picture's top moves, ${tops}`);

      await pick(view, "always");
      await click(view, "next");
      await click(view, "trip");
      await says(view, "fault-say", /cut off/);
      const boxes = new Set();
      const lines = new Set();
      for (let step = 2; step <= 20; step++) {
        await slide(view, step / 20);
        lines.add((await text(view, "fault-say")).slice(0, 8));
        boxes.add(
          await view.$eval(`${LAB} [data-trace]`, (n) => {
            const { top, height } = n.getBoundingClientRect();
            return `${(top - n.closest(".grid").getBoundingClientRect().top).toFixed(1)}, ${height.toFixed(1)} tall`;
          }),
        );
      }
      assert.deepEqual([...lines], ["In time:", "Too slow"], `${phone}: both outcomes`);
      assert.equal(boxes.size, 1, `${phone}: the fault's picture moves, ${[...boxes]}`);
      if (process.env.SHOW) console.log(phone, "shift", tops, "fault", [...boxes]);
      await view.close();
    }),
  );

  // ----- The keyboard's ring on the fault slider goes around the thumb and touches no words.
  for (const [width, height] of [[320, 740], [390, 844], [1440, 900]]) {
    const view = await start({ viewport: { width, height } });
    await click(view, "play");
    await click(view, "skip");
    await pick(view, "gas");
    await click(view, "next");
    await click(view, "trip");
    await view.focus("#grid-delay");
    for (const key of ["Home", "End", "ArrowLeft"]) {
      await view.keyboard.press(key);
      const { ring, whole, words } = await view.$eval("#grid-delay", (input) => {
        // The thumb is not an element a script can measure, so its ring is read from the style sheet.
        const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]);
        const { style } = rules.find((rule) => /:focus-visible::-webkit-slider-thumb$/.test(rule.selectorText ?? ""));
        const reach = parseFloat(style.outline.match(/\d+px/)[0]) + parseFloat(style.outlineOffset);
        const box = input.getBoundingClientRect();
        const middle = (box.top + box.bottom) / 2;
        const half = 28 / 2 + reach;
        const texts = input.closest(".slider").querySelectorAll("label, [data-delay-label], [data-tipping]");
        return {
          ring: [middle - half, middle + half],
          whole: getComputedStyle(input).outlineStyle,
          words: [...texts].map((n) => [n.textContent, n.getBoundingClientRect().top, n.getBoundingClientRect().bottom]),
        };
      });
      assert.equal(whole, "none");
      assert.equal(ring[1] - ring[0], 40, `${width}px: 3px of ring, 3px off the thumb`);
      for (const [word, top, bottom] of words) assert.ok(bottom <= ring[0] || top >= ring[1], `${width}px, ${key}: the ring is on "${word}"`);
    }
    await view.close();
  }

  // ----- The budget: eight things at most, in every step and at every rest. And the picture's top
  // stays where it is from the start to the end of the shift.
  for (const viewport of [{ width: 390, height: 664 }, { width: 390, height: 844 }, { width: 1280, height: 650 }]) {
    const view = await start({ reducedMotion: false, viewport });
    const counts = {};
    const count = async (state) => {
      const list = await things(view);
      counts[state] = list.length;
      assert.ok(list.length <= 8, `${viewport.width}px, ${state}: ${list.length} things, ${list}`);
    };
    const tops = new Set();
    const talls = new Set();
    const top = async () => {
      talls.add(await view.$eval(`${LAB} [data-canvas]`, (n) => n.offsetHeight));
      tops.add(await view.$eval(`${LAB} [data-canvas]`, (n) => Math.round(n.getBoundingClientRect().top - n.closest(".grid").getBoundingClientRect().top)));
    };
    await count("ready");
    await top();
    await click(view, "play");
    await count("running");
    for (let i = 0; i < 12; i++) {
      await top();
      if (i % 3 === 0) await click(view, "switch");
      await view.waitForTimeout(250);
    }
    await says(view, "say", /^Evening is coming/);
    await count("evening");
    await top();
    await click(view, "switch");
    await top();
    await click(view, "play");
    await view.waitForTimeout(3500);
    await top();
    await click(view, "play");
    await count("paused");
    await top();
    assert.equal(tops.size, 1, `${viewport.width}x${viewport.height}: the picture's top moves, ${[...tops]}`);
    assert.equal(talls.size, 1, `${viewport.width}x${viewport.height}: the picture's height changes, ${[...talls]}`);
    await click(view, "skip");
    await count("verdict");
    await pick(view, "always");
    await count("rule");
    await click(view, "next");
    await count("before the fault");
    await click(view, "trip");
    await says(view, "fault-say", /cut off/);
    await count("after the fault");
    assert.deepEqual(
      counts,
      { ready: 4, running: 7, evening: 8, paused: 8, verdict: 7, rule: 8, "before the fault": 6, "after the fault": 6 },
    );
  }

  // ----- Contrast: words 4.5 to 1, and the parts of a bar 3 to 1, in both schemes.
  for (const dark of [false, true]) {
    const view = await start({ dark });
    await click(view, "play");
    await click(view, "switch");
    await click(view, "skip");
    await pick(view, "always");
    await view.waitForTimeout(400);
    const scheme = dark ? "dark" : "light";
    const words = ['[data-run="rule"] [data-town]', '[data-run="rule"] .stat__unit', '[data-run="you"] .stat__unit', ".grid__days", '[data-run="you"] .grid__name'];
    for (const name of words) {
      const ratio = await contrast(view, `${LAB} ${name}`);
      assert.ok(ratio >= 4.5, `${scheme}, ${name}: ${ratio.toFixed(2)}`);
    }
    for (const part of ["spare", "gas", "town"]) {
      const selector = `${LAB} [data-run="rule"] [data-part="${part}"]`;
      const ratio = await contrast(view, selector, { fill: true });
      assert.ok(ratio >= 3, `${scheme}, ${part}: ${ratio.toFixed(2)}`);
      if (process.env.SHOW) console.log(scheme, part, ratio.toFixed(2));
    }
    if (process.env.SHOW) for (const name of words) console.log(scheme, name, (await contrast(view, `${LAB} ${name}`)).toFixed(2));
    // The line of the miners who let go, as drawn on the picture.
    const line = await view.$eval(LAB, (n) => {
      const probe = n.appendChild(Object.assign(document.createElement("p"), { className: "probe" }));
      probe.style.setProperty("color", "var(--accent-text)");
      return Boolean(probe);
    });
    assert.ok(line);
    const ratio = await contrast(view, `${LAB} .probe`);
    assert.ok(ratio >= 4.5, `${scheme}, the miners' line: ${ratio.toFixed(2)}`);
    if (process.env.SHOW) console.log(scheme, "miners line", ratio.toFixed(2));
  }

  // ----- No script, or not yet: no controls that do nothing, and a line that says why.
  const plain = await browser.newContext({ viewport: { width: 320, height: 800 }, javaScriptEnabled: false });
  const words = await plain.newPage();
  await words.goto(baseUrl);
  assert.ok(!(await words.isVisible(`${LAB} .grid__live`)));
  assert.equal(await words.locator(`${LAB} :is(button, input, canvas):visible`).count(), 0);
  assert.ok(await words.isVisible(`${LAB} .noscript`));
  assert.ok(await words.isVisible("#grid .grid__lesson"), "the takeaway is simply there");
  assert.doesNotMatch(await words.textContent("#grid .grid__lesson"), /"/, "it names no rule the reader never saw");
  assert.ok(await words.isVisible(`${LAB} .chip >> text=Illustrative`));
  assert.ok(!(await words.isVisible("#grid .grid__invite")));
  await words.locator("#grid-sources > summary").click();
  assert.ok(await words.isVisible("#grid-sources ul >> nth=1"));
  assert.ok(!(await words.isVisible("#grid [data-table]")), "a table with no rows");
  assert.ok(!(await words.isVisible("#grid >> text=Everything in this table")), "words about a table with no rows");
  const box = await words.locator("#grid").evaluate((n) =>
    Math.max(...[n, ...n.querySelectorAll("*")].filter((x) => !x.closest(".vh")).map((x) => x.getBoundingClientRect().right)),
  );
  assert.ok(box <= 320.5, `before the script, 320px: reaches ${box}px`);
  assert.ok((await spill(words)) <= 0, "before the script, 320px: the page scrolls sideways");
  await plain.close();

  // ----- A phone on its side: the picture and the switch are on screen together.
  const side = await start({ seed: null, viewport: { width: 844, height: 390 } });
  await click(side, "play");
  await click(side, "ahead");
  await side.$eval(LAB, (n) => n.scrollIntoView({ block: "start", behavior: "instant" }));
  const top = await side.evaluate(() => document.querySelector("header").getBoundingClientRect().bottom);
  for (const key of ["canvas", "switch", "ahead", "where"]) {
    const part = await side.$eval(`${LAB} [data-${key}]`, (n) => {
      const { top: upper, bottom } = n.getBoundingClientRect();
      return { upper, bottom };
    });
    assert.ok(part.upper >= top - 1 && part.bottom <= 390, `${key} fits: ${part.upper} to ${part.bottom}`);
  }

  // ----- One screen holds each step: sentence, picture, control and figures, all under the top bar.
  for (const [width, height] of [[390, 664], [390, 844], [1280, 650], [844, 390]]) {
    for (const reducedMotion of [true, false]) {
      const view = await start({ seed: null, reducedMotion, viewport: { width, height } });
      const fits = async (state, keys) => {
        const over = await view.evaluate(
          ([lab, list]) => {
            const bar = document.querySelector(".bar").getBoundingClientRect().bottom;
            return list
              .map((key) => [key, document.querySelector(`${lab} [data-${key}]`).getBoundingClientRect()])
              .filter(([, box]) => box.height === 0 || box.top < bar - 0.5 || box.bottom > window.innerHeight + 0.5)
              .map(([key, box]) => `${key} ${box.top} to ${box.bottom}`);
          },
          [LAB, keys],
        );
        assert.deepEqual(over, [], `${width}x${height}, ${state}: off the screen`);
      };
      const move = reducedMotion ? "ahead" : "play";
      await fits("start", ["say", "canvas", "play"]);
      await click(view, "play");
      await click(view, "switch");
      await fits("under way", ["say", "score", "canvas", "switch", move]);
      await click(view, move);
      const labels = await view.$$eval(`${LAB} .grid__totals dt`, (nodes) =>
        nodes.map((n) => {
          const range = document.createRange();
          range.selectNodeContents(n);
          const { left, right } = range.getBoundingClientRect();
          return [left, right];
        }),
      );
      assert.ok(labels[1][0] - labels[0][1] >= 8, `${width}x${height}: the labels over the score touch, ${labels}`);
      await fits("standing still", ["say", "score", "canvas", "switch", move, "skip"]);
      await click(view, "skip");
      const board = ["outcome", 'run="you"', 'run="same"', "rules", 'run="rule"', "next", "again"];
      await fits("the verdict", board);
      await pick(view, "always");
      await fits("a rule", board);
      await click(view, "next");
      await fits("before the fault", ["fault-say", "trace", "trip", "back", "delay"]);
      await click(view, "trip");
      await fits("during the fault", ["fault-say", "trace", "finish", "restart", "delay"]);
      await says(view, "fault-say", /cut off/);
      await fits("after the fault", ["fault-say", "trace", "finish", "restart", "delay", "tipping"]);
      await slide(view, 1);
      await fits("slow miners", ["fault-say", "trace", "finish", "delay", "tipping"]);
    }
  }

  // ----- The table in the sources comes with its rows, and "Run" stays whole.
  for (const [width, root] of [[320, 24], [320, 16], [360, 16], [1440, 16]]) {
    const view = await start({ seed: null, viewport: { width, height: 800 } });
    await view.evaluate((size) => document.documentElement.style.setProperty("font-size", `${size}px`), root);
    await view.$eval("#grid-sources", (n) => (n.open = true));
    assert.ok(await view.isVisible("#grid >> text=Everything in this table"));
    const lines = await view.$eval("#grid [data-table] thead th", (n) => {
      const range = document.createRange();
      range.selectNodeContents(n);
      return range.getClientRects().length;
    });
    assert.equal(lines, 1, `${width}px: "Run" takes ${lines} lines`);
    assert.ok((await spill(view)) <= 0, `${width}px, the table: the page scrolls sideways`);
  }

  // ----- Sizes: one stage height in every step and state, and no sideways scroll on the page.
  for (const reducedMotion of [true, false]) {
    for (const [width, height] of [[320, 664], [320, 900], [390, 900], [844, 390], [1280, 900]]) {
      const view = await start({ seed: null, reducedMotion, viewport: { width, height } });
      const heights = [];
      const measure = async (state) => {
        heights.push(await view.$eval(LAB, (n) => n.offsetHeight));
        const over = await view.$$eval(`#grid, #grid *`, (nodes) =>
          nodes
            .filter((n) => !n.closest(".vh") && n.getBoundingClientRect().right > window.innerWidth + 0.5)
            .map((n) => `${n.tagName}.${n.className}`),
        );
        assert.deepEqual(over, [], `${width}px, ${state}: wider than the screen`);
        const inner = await view.$eval(LAB, (stage) => {
          const right = stage.getBoundingClientRect().right - parseFloat(getComputedStyle(stage).paddingRight);
          return [...stage.querySelectorAll("*")]
            .filter((n) => !n.closest(".vh, [aria-hidden]") && n.getBoundingClientRect().right > right + 1)
            .map((n) => `${n.tagName}.${n.className}`);
        });
        assert.deepEqual(inner, [], `${width}px, ${state}: past the stage's padding`);
        assert.ok((await spill(view)) <= 0, `${width}px, ${state}: the page scrolls sideways`);
        const small = await view.$$eval(`${LAB} :is(button, .grid__pick label)`, (nodes) =>
          nodes
            .filter((n) => n.checkVisibility({ checkVisibilityCSS: true }) && n.getBoundingClientRect().height < 43.9)
            .map((n) => n.textContent.trim()),
        );
        assert.deepEqual(small, [], `${width}px, ${state}: too small to tap`);
      };
      await measure("start");
      await click(view, "play");
      await click(view, "switch");
      await measure("miners on");
      await click(view, reducedMotion ? "ahead" : "play");
      await measure("under way");
      await click(view, "skip");
      await measure("the rules");
      for (const rule of ["gas", "spare", "always"]) {
        await pick(view, rule);
        await says(view, "outcome", /^(Spare only|Also on gas|Never stop|Gas costs)/);
        await measure(rule);
      }
      await click(view, "next");
      await measure("before the fault");
      await click(view, "trip");
      await says(view, "fault-say", /cut off/);
      await measure("after the fault");
      await slide(view, 1);
      await measure("slow miners");
      assert.equal(new Set(heights).size, 1, `${width}px: stage height changes, ${heights}`);
    }
  }

  // ----- Pictures of each step.
  const sizes = [
    ["small", { width: 320, height: 1200 }],
    ["phone", { width: 390, height: 1200 }],
    ["landscape", { width: 844, height: 390 }],
    ["desktop", { width: 1280, height: 1000 }],
  ];
  for (const [label, viewport] of sizes) {
    for (const dark of [false, true]) {
      const view = await start({ seed: null, viewport, dark });
      const picture = async (state) => {
        await view.waitForTimeout(120);
        const file = await shot(view, `grid-${state}-${label}-${dark ? "dark" : "light"}`);
        if (label !== "landscape") await view.locator(LAB).screenshot({ path: file });
      };
      await picture("1-start");
      await click(view, "play");
      await click(view, "switch");
      await click(view, "ahead");
      await picture("1-evening");
      await click(view, "skip");
      await picture("2-verdict");
      await pick(view, "gas");
      await picture("2-rule");
      await click(view, "next");
      await click(view, "trip");
      await picture("3-fault");
      await slide(view, 1);
      await picture("3-late");
      if (!dark) await view.locator("#grid").screenshot({ path: await shot(view, `grid-chapter-${label}`) });
    }
  }
}
