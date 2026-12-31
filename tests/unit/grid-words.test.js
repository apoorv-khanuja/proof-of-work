import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as g from "../../site/js/lib/grid.js";
import * as w from "../../site/js/labs/grid-words.js";

// Every input below comes from the engine, or from an engine result with one field changed.
const SEED = 147;
const RATE = 153;
const scenario = g.createScenario({ seed: SEED, minerSatsPerKwh: RATE });
const p = scenario.params;
const never = g.runPeriod(scenario, g.strategies.never);
const always = g.runPeriod(scenario, g.strategies.always);
const byRule = (rule) =>
  rule === "always" ? always : g.runPeriod(scenario, g.strategies.strike(w.ruleLimit(rule, p)));
const say = (pieces) => w.plainText(pieces).replaceAll("\u00a0", " ");
const DAY = 144;

test("quantities read plainly at every size", () => {
  assert.equal(w.millions(0), "0");
  assert.equal(w.millions(999), "<1 million");
  assert.equal(w.millions(1_029_400_000), "1,029 million");
  assert.equal(w.earned(0), "0 sats");
  assert.equal(w.earned(51_400_000), "51 million sats");
  assert.equal(w.duration(0, p), "0 hours");
  assert.equal(w.daily(0), "0 sats a\u00a0day");
  assert.equal(w.daily(460_000), "<1 million sats a\u00a0day");
  assert.equal(w.daily(73_440_000), "73 million sats a\u00a0day");
  assert.equal(w.perDay(33, 3 * DAY, p), 11);
  assert.equal(w.duration(5, p), "50 minutes");
  assert.equal(w.duration(6, p), "1 hour");
  assert.equal(w.duration(19, p), "3.2 hours");
  assert.equal(w.duration(150, p), "25 hours");
  assert.equal(w.mwh(0), "0");
  assert.equal(w.mwh(0.4), "<1");
  assert.equal(w.mwh(5294.2), "5,294");
  assert.equal(w.number(70), "70");
  assert.equal(w.number(59.8), "59.8");
  assert.equal(w.number(5000), "5,000");
  assert.equal(w.hz(59.304), "59.30 Hz");
});

test("the wasted share is of all wind and sun", () => {
  const { totals } = never;
  const share = Math.round((100 * totals.curtailedMwh) / (totals.windMwh + totals.solarMwh));
  assert.equal(w.wastedShare(totals), `${share}%`);
  assert.equal(w.wastedShare(g.initialState(scenario).totals), "0%");
  assert.equal(w.wastedShare({ curtailedMwh: 1, windMwh: 500, solarMwh: 0 }), "<1%");
});

test("shares are whole, add up to 100 and never hide a real part", () => {
  for (const values of [[1, 1, 1], [0.1, 99, 0.9], [1000, 1, 1], [5, 0, 0], [1, 2, 4], [0.001, 0.001, 9]]) {
    const parts = w.shares(values);
    assert.equal(parts.reduce((a, b) => a + b, 0), 100, String(values));
    parts.forEach((part, i) => assert.equal(part > 0, values[i] > 0, String(values)));
  }
  assert.deepEqual(w.shares([0, 0, 0]), [0, 0, 0]);
});

test("the clock names the day and the part of the day, and stays inside the shift", () => {
  assert.equal(w.clock(0, 3 * DAY, p), "Day 1, night");
  assert.equal(w.clock(DAY + 60, 3 * DAY, p), "Day 2, morning");
  assert.equal(w.clock(DAY + 84, 3 * DAY, p), "Day 2, afternoon");
  assert.equal(w.clock(2 * DAY + 114, 3 * DAY, p), "Day 3, evening");
  assert.equal(w.clock(3 * DAY, 3 * DAY, p), "Day 3, night");
});

test("the line for a block follows where the miners' power comes from", () => {
  const wanted = {
    short: "The town is short of power. Switch the miners off.",
    spare: "The miners are running on spare power.",
    mixed: "The miners are on part spare power, part extra gas.",
    gas: "The miners are burning extra gas.",
    waste: "Spare power is going to waste.",
    none: "No power to spare. The town uses it all.",
  };
  const met = new Set();
  for (const minersOn of [true, false]) {
    let state = g.initialState(scenario);
    while (!g.isOver(scenario, state)) {
      const { off } = g.preview(scenario, state);
      const { state: next, result } = g.stepDispatch(scenario, state, { minersOn });
      const line = w.blockWords(result, off);
      const { spareMw, extraGasMw } = g.minerSources(off, result);
      if (line.key === "short") assert.ok(result.unservedMw > 0);
      if (line.key === "spare") assert.ok(spareMw > 0 && !(extraGasMw > w.DUST));
      if (line.key === "mixed") assert.ok(spareMw > 0 && extraGasMw > 0);
      if (line.key === "gas") assert.ok(!(spareMw > w.DUST) && extraGasMw > 0);
      if (line.key === "waste") assert.ok(result.curtailedMw > 0 && result.minerMw === 0);
      assert.equal(line.text, wanted[line.key]);
      met.add(line.key);
      state = next;
    }
  }
  assert.deepEqual([...met].sort(), Object.keys(wanted).sort(), "every line was met");
});

test("looking ahead says what the miners run on now and what the forecast holds", () => {
  const ahead = (run, from, to, on) => w.aheadWords(run.steps.slice(from, to), on, never.steps[from]).text;
  const shortAt = always.steps.findIndex((b) => b.unservedMw > 0);
  assert.equal(ahead(always, shortAt, shortAt + 1, true), "The town is short now. Left on, the town runs short.");
  assert.match(ahead(always, 0, shortAt + 1, true), /now\. Left on, the town runs short\.$/);
  assert.match(ahead(always, 0, shortAt, true), /now\. No shortage in sight\.$/);
  const spareAt = never.steps.findIndex((b) => b.curtailedMw > p.minerMw);
  assert.equal(ahead(always, spareAt, spareAt + 1, true), "On spare power now. No shortage in sight.");
  const wasteAt = never.steps.findIndex((b) => b.curtailedMw > 0);
  assert.match(ahead(never, 0, wasteAt + 1, false), /goes to waste/);
  assert.match(ahead(never, 0, wasteAt, false), /no power to spare/);
});

test("the evening line fits the switch and the risk", () => {
  assert.equal(w.eveningWords(true, true).text, "Evening is coming. Switch off before the town runs short.");
  assert.equal(w.eveningWords(false, true).text, "Evening is coming. Keep them off, or the town runs short.");
  assert.doesNotMatch(w.eveningWords(true, false).text, /short/);
});

test("a day is summed up in one line", () => {
  const cut = (run, day) => run.steps.slice(day * DAY, (day + 1) * DAY);
  const seen = new Set();
  for (const run of [never, byRule("spare"), byRule("gas"), always]) {
    for (let day = 0; day < 14; day++) {
      const { text } = w.dayWords(day + 1, cut(run, day), cut(never, day), p);
      assert.ok(text.startsWith(`Day ${day + 1}: `));
      const isShort = cut(run, day).some((b) => b.unservedMw > w.DUST);
      assert.equal(/short of power/.test(text), isShort, text);
      seen.add(text.replace(/^Day \d+: /, "").replace(/<?\d+(\.\d+)?/g, "#"));
    }
  }
  assert.ok(seen.has("nothing was wasted that day."));
  assert.ok(seen.has("your miners ran on nothing but spare power."));
  assert.ok(seen.has("#% of the wind and sun went to waste."));
  assert.ok(seen.has("#% of your miners' power was extra gas."));
  assert.ok([...seen].some((text) => text.startsWith("the town was short")));
});

test("the three rules are the engine's own", () => {
  assert.equal(w.ruleLimit("spare", p), g.gasSatsPerKwh(p));
  assert.equal(w.ruleLimit("gas", p), RATE);
  assert.equal(w.ruleLimit("always", p), Infinity);
  assert.ok(Math.abs(byRule("spare").totals.gasMwh - never.totals.gasMwh) < w.DUST, "no extra gas");
  assert.equal(byRule("gas").totals.unservedBlocks, 0, "no shortage");
  assert.equal(w.restOfDays(3 * DAY, p), "Days 4 to 14");
});

// The page's own weather, with the figures written out, so a wrong word cannot check itself.
const page = g.createScenario({ seed: 133298, minerSatsPerKwh: RATE });
const SHIFT = 3 * DAY;
const less = (a, b) => Object.fromEntries(Object.keys(a).map((key) => [key, a[key] - b[key]]));
const play = (strategy, from = 0) =>
  g.runPeriod(page, (block) => block.t >= from && strategy(block));
/** Totals of the first three days with one strategy. */
const threeDays = (strategy) => {
  let state = g.initialState(page);
  while (state.t < SHIFT) {
    state = g.stepDispatch(page, state, { minersOn: strategy({ preview: g.preview(page, state) }) }).state;
  }
  return state.totals;
};
const idle = threeDays(g.strategies.never);
const restIdle = less(play(g.strategies.never).totals, idle);

/** What each rule does after the first three days, as the lab hands it over. */
const ruleRuns = () =>
  Object.fromEntries(
    w.RULES.map((rule) => {
      const strategy = rule === "always" ? g.strategies.always : g.strategies.strike(w.ruleLimit(rule, page.params));
      const totals = less(play(strategy, SHIFT).totals, idle);
      return [rule, { totals, base: restIdle, split: g.compareRuns(restIdle, totals) }];
    }),
  );

test("what never stopping saves and costs is worked out for the weather on show", () => {
  assert.equal(
    w.neverStopWords(ruleRuns(), page.params),
    'No rule wastes less than never stopping: in this weather it uses 667 MWh that would have gone to waste, the same as "also on gas". ' +
      "It costs 30% more gas and a town short for 4.8 hours. In most weathers the town runs short.",
  );
  const calm = ruleRuns();
  calm.always.totals.unservedBlocks = 0;
  assert.match(w.neverStopWords(calm, page.params), /It costs 30% more gas\. In most/);
  // "In most weathers" is counted over the weathers the game picks from.
  const short = g.SHIFT_SEEDS.filter((seed) => {
    const run = g.runPeriod(g.createScenario({ seed, minerSatsPerKwh: RATE }), g.strategies.always);
    return run.steps.slice(SHIFT).some((b) => b.unservedMw > w.DUST);
  });
  assert.ok(short.length > g.SHIFT_SEEDS.length / 2, `${short.length} of ${g.SHIFT_SEEDS.length}`);
});

test("a sentence marks each source it names once, and changes no word", () => {
  const marked = (...pieces) => {
    const parts = w.markSources(pieces);
    assert.equal(w.plainText(parts), w.plainText(pieces));
    return parts.filter((p) => p.source).map((p) => `${p.source}:${p.text}`);
  };
  assert.deepEqual(marked(w.GOAL), ["waste:waste"]);
  assert.deepEqual(marked("Spare power is going to waste."), ["waste:waste"]);
  assert.deepEqual(marked("Look ahead: with the miners off, spare power goes to waste."), ["waste:waste"]);
  assert.deepEqual(marked("The miners are running on spare power."), ["spare:spare power"]);
  assert.deepEqual(marked("The miners are on part spare power, part extra gas."), ["spare:spare power", "gas:extra gas"]);
  assert.deepEqual(marked("Also on gas, days 4 to 14: ", { strong: "7 million sats a day" }, ", 29% more gas."), ["gas:gas"]);
  assert.deepEqual(marked("Spare only, days 4 to 14: ", { strong: "7 million sats a day" }, "."), ["spare:Spare"]);
  assert.deepEqual(marked("No power to spare. The town uses it all."), []);
});

test("each rule has one sentence about its own days", () => {
  const line = (rule, change = {}) => {
    const strategy = rule === "always" ? g.strategies.always : g.strategies.strike(w.ruleLimit(rule, page.params));
    const run = less(play(strategy, SHIFT).totals, idle);
    return say(w.ruleWords(rule, { ...run, ...change }, restIdle, page.params, SHIFT));
  };
  assert.equal(line("spare"), "Spare only, days 4 to 14: 7 million sats a day, no extra gas, town never short.");
  assert.equal(line("gas"), "Also on gas, days 4 to 14: 72 million sats a day, 29% more gas, town never short.");
  assert.equal(line("always"), "Never stop, days 4 to 14: 73 million sats a day, 30% more gas, town short 4.8 hours in all.");
  assert.match(line("always", { unservedBlocks: 0 }), /30% more gas, town never short\.$/);
  // Miners who earn less than gas costs never choose to run on it.
  assert.match(line("gas", { gasMwh: restIdle.gasMwh }), /^Gas costs more than they earn/);
});

test("the takeaway's lessons hold in every weather the game picks", () => {
  const lessons = g.SHIFT_SEEDS.map((seed) => {
    const world = g.createScenario({ seed, minerSatsPerKwh: RATE });
    const from = (rule) => {
      const pays = rule === "always" ? g.strategies.always : g.strategies.strike(w.ruleLimit(rule, world.params));
      return g.runPeriod(world, (block) => block.t >= SHIFT && pays(block)).totals;
    };
    const idleRun = g.runPeriod(world, g.strategies.never).totals;
    const [spare, gas, always] = w.RULES.map(from);
    // Spare only: power that would have been wasted, and nothing else.
    assert.ok(spare.minerMwh > 0 && Math.abs(spare.minerMwh - (idleRun.curtailedMwh - spare.curtailedMwh)) < 1e-3, `${seed}`);
    // Also on gas: gas is burned, and the town is never short.
    assert.ok(gas.gasMwh > idleRun.gasMwh && gas.unservedBlocks === 0, `${seed}`);
    // The fault: in time nobody is cut off, late somebody is.
    assert.equal(g.runEvent(world, { minerTripDelayS: 0.1 }).townShedMw, 0);
    assert.ok(g.runEvent(world, { minerTripDelayS: 1 }).townShedMw > 0);
    const line = w.neverStopLesson({ always: { totals: always } });
    assert.equal(line.includes("not in this one"), always.unservedBlocks === 0, `${seed}: ${line}`);
    return line;
  });
  assert.equal(lessons[g.SHIFT_SEEDS.indexOf(133298)], 'With "never stop", they also left the town short.');
  assert.equal(new Set(lessons).size, 2, "both lines are met");
});

test("the takeaway says what gas earned and what it cost, in every weather", () => {
  // Sums over blocks, worked out here, against the words. Eleven days after the reader's three.
  const lines = new Map();
  const inWords = (satsADay) => (satsADay < 1e6 ? "under 1 million" : `${Math.round(satsADay / 1e6)} million`);
  for (const seed of g.SHIFT_SEEDS) {
    const world = g.createScenario({ seed, minerSatsPerKwh: RATE });
    const runOf = (rule) => {
      const pays = g.strategies.strike(w.ruleLimit(rule, world.params));
      const { steps } = g.runPeriod(world, (block) => block.t >= SHIFT && pays(block));
      const sum = (key) => steps.slice(SHIFT).reduce((total, b) => total + b[key] / 6, 0);
      return { minerSats: sum("minerMw") * 1000 * RATE, gasMwh: sum("gasMw"), unservedBlocks: 0 };
    };
    const idleGas = g.runPeriod(world, g.strategies.never).steps.slice(SHIFT).reduce((total, b) => total + b.gasMw / 6, 0);
    const [spare, gas] = ["spare", "gas"].map(runOf);
    const base = { gasMwh: idleGas };
    const line = w.gasLesson({ spare: { totals: spare }, gas: { totals: gas, base } }, world.params, world.params.steps - SHIFT);
    const more = Math.round((100 * (gas.gasMwh - idleGas)) / idleGas);
    assert.ok(spare.minerSats > 0, `${seed}`);
    assert.equal(
      line,
      `With "also on gas", they earned ${inWords(gas.minerSats / 11)} sats a day, against ${inWords(spare.minerSats / 11)} ` +
        `with "spare only", before the power bill, and burned ${more}% more gas.`,
      `${seed}`,
    );
    assert.doesNotMatch(line, /\b0 million|<|profit|\$/);
    // Step 2 gives the same two figures.
    for (const [rule, run] of [["spare", spare], ["gas", gas]]) {
      const [, figure] = say(w.ruleWords(rule, run, base, world.params, SHIFT)).match(/: (.+? million) sats a day/);
      assert.ok(line.includes(figure.replace("<", "under ")), `${seed}: ${figure} in ${line}`);
    }
    lines.set(seed, line);
  }
  assert.match(lines.get(108935), /73 million sats a day, against 18 million with .* 34% more gas/, "spare power earns most here");
  assert.match(lines.get(230569), /71 million sats a day, against under 1 million with .* 32% more gas/, "and least here");
  // The words in the page, for a reader without scripts, give the default weather's figures and name no rule.
  const written = readFileSync(new URL("../../src/chapters/08-grid.html", import.meta.url), "utf8").replace(/\s+/g, " ");
  const still = written.match(/<p class="grid__lesson">(.*?)<\/p>/)[1].replace(/<[^>]+>/g, "").trim();
  assert.doesNotMatch(still, /"/);
  assert.match(still, /in the game's first weather/);
  assert.equal(Number(written.match(/data-seed="(\d+)"/)[1]), 133298);
  const figures = (text) => text.match(/\d+(?: million|%)/g);
  assert.deepEqual(figures(still), figures(lines.get(133298)));
  assert.deepEqual(figures(still), ["72 million", "7 million", "29%"]);
});

test("the takeaway stays true at the edges", () => {
  const day = 24 / page.params.stepHours;
  const lesson = (spareSats, gasSats, gasMwh) =>
    w.gasLesson(
      { spare: { totals: { minerSats: spareSats } }, gas: { totals: { minerSats: gasSats, gasMwh }, base: { gasMwh: 100 } } },
      page.params,
      day,
    );
  assert.match(lesson(0, 5e6, 129), /they earned 5 million sats a day, against nothing with "spare only", before the power bill, and burned 29% more gas\.$/);
  assert.match(lesson(1, 5e6, 129), /against under 1 million with/);
  assert.match(lesson(999_999, 5e6, 129), /against under 1 million with/);
  assert.match(lesson(1e6, 5e6, 129), /against 1 million with/);
  assert.match(lesson(5, 5, 100), /they did the same, because gas cost more than they earned\.$/);
});

test("the percentage of gas is taken against the rule's own days", () => {
  const run = less(play(g.strategies.always, SHIFT).totals, idle);
  const whole = play(g.strategies.never).totals.gasMwh;
  const more = run.gasMwh - restIdle.gasMwh;
  assert.notEqual(Math.round((100 * more) / restIdle.gasMwh), Math.round((100 * more) / whole), "the two bases differ here");
});

test("the reader's three days are told on their own", () => {
  const account = (strategy) => {
    const totals = threeDays(strategy);
    return say(w.yourWords(totals, g.compareRuns(idle, totals), page.params, SHIFT));
  };
  assert.equal(account(g.strategies.always), "Your 3 days: 73 million sats a day, 80% on gas, town short 2.3 hours in all.");
  assert.equal(account(g.strategies.strike(RATE)), "Your 3 days: 71 million sats a day, 80% on gas, town never short.");
  assert.equal(account(g.strategies.strike(70)), "Your 3 days: 10 million sats a day, all on spare power, town never short.");
  assert.equal(account(g.strategies.never), "Your miners never ran, so they earned nothing. The town was never short.");
});

test("a bar's three parts add up to the sats earned", () => {
  for (const strategy of [g.strategies.always, g.strategies.strike(RATE), g.strategies.strike(70), g.strategies.never]) {
    const totals = threeDays(strategy);
    const parts = w.satsBySource(g.compareRuns(idle, totals), page.params);
    assert.deepEqual(Object.keys(parts), ["spare", "gas", "town"]);
    const sum = parts.spare + parts.gas + parts.town;
    assert.ok(Math.abs(sum - totals.minerSats) < 1, `${sum} against ${totals.minerSats}`);
    for (const part of Object.values(parts)) assert.ok(part >= 0);
  }
});

test("the sentence about the reader's days names gas whenever the bar shows it", () => {
  for (const strategy of [g.strategies.always, g.strategies.strike(RATE), g.strategies.strike(70), g.strategies.never]) {
    const totals = threeDays(strategy);
    const split = g.compareRuns(idle, totals);
    const marked = w.markSources(w.yourWords(totals, split, page.params, SHIFT)).filter((piece) => piece.source);
    assert.equal(marked.some((piece) => piece.source === "gas"), w.satsBySource(split, page.params).gas > 0);
  }
});

test("a shortage is a forecast until it has begun", () => {
  assert.equal(w.shortSign(false), "Will run short");
  assert.equal(w.shortSign(true), "Town short");
});

test("the sats carry their block, block first", () => {
  const tip = { height: 976656, time: 1795046400 };
  assert.equal(w.satsStamp({ ...tip, live: true }), "Live \u00b7 Block 976,656 \u00b7 19 Nov 2026");
  assert.equal(w.satsStamp({ ...tip, live: false }), "Snapshot \u00b7 Block 976,656 \u00b7 19 Nov 2026");
});

test("the fault is told as it went", () => {
  const stay = g.runEvent(scenario, { minersRespond: false });
  const edge = g.tippingDelayS(scenario);
  const inTime = g.runEvent(scenario, { minerTripDelayS: edge });
  const late = g.runEvent(scenario, { minerTripDelayS: 1 });
  const mw = (event) => `${Number(event.townShedMw.toPrecision(2))} MW`;
  assert.equal(
    say(w.faultWords(stay, inTime, p)),
    `In time: nobody loses power. If the miners stay on, ${mw(stay)} of the town is cut off.`,
  );
  assert.ok(w.overshoots(late, p));
  assert.equal(
    say(w.faultWords(stay, late, p)),
    `Too slow: ${mw(late)} of the town is cut off. Then the miners stop, and the frequency overshoots.`,
  );
  assert.ok(!w.overshoots(stay, p));
  assert.equal(say(w.faultWords(stay, stay, p)), `Too slow: ${mw(stay)} of the town is cut off anyway.`);
  assert.match(say(w.faultWords(inTime, inTime, p)), /^Nobody loses power/);
  assert.equal(w.tippingWords(edge), `Too late after\u00a0${edge}\u00a0s`);
  const picture = w.faultPicture(stay, late, p, w.tippingWords(edge));
  for (const piece of [stay.nadirHz, late.nadirHz, late.peakHz, p.uflsHz[0]].map(w.hz).concat(`${edge}\u00a0s.`)) {
    assert.ok(picture.includes(piece), piece);
  }
  assert.doesNotMatch(w.faultPicture(stay, inTime, p), /peak|undefined/);
});

test("the fault's question says what frequency is, from the scenario", () => {
  assert.equal(w.faultAsk(page.params), "If a wind farm fails, the grid's frequency (60 beats a second) falls. Can miners stop in time?");
  assert.match(w.faultAsk({ ...page.params, nominalHz: 50 }), /50 beats a second/);
});

test("the fault's words, written out for the page's own weather", () => {
  const stay = g.runEvent(page, { minersRespond: false });
  const drop = g.runEvent(page);
  assert.equal(say(w.faultWords(stay, drop, page.params)), "In time: nobody loses power. If the miners stay on, 13 MW of the town is cut off.");
});

test("the listed settings are the scenario's", () => {
  const text = w.facts(scenario, RATE).join(" ");
  for (const value of [
    p.windCapacityMw, p.gasMinMw, p.gasCapacityMw, p.minerMw, g.gasSatsPerKwh(p), RATE, p.eventLossMw, p.gasOnlineMw, p.windDeadbandHz,
    p.minerTripHz, p.uflsHz[0], w.number(p.unservedPenaltySatsPerKwh),
  ]) {
    assert.ok(text.includes(String(value)), String(value));
  }
  assert.doesNotMatch(text, /undefined|NaN/);
});

test("no fixed line claims what the model cannot show", () => {
  const lines = [w.GOAL, w.faultAsk(page.params), w.FAULT_RUNNING, ...Object.values(w.STEPS), w.neverStopWords(ruleRuns(), page.params)];
  for (const line of lines) assert.doesNotMatch(line, /emission|stabili|prevent|profit|!|\u2014/i);
});

test("a rule's sentence and its bar say the same sats a day, and no other sats", () => {
  for (const [rule, { totals, base }] of Object.entries(ruleRuns())) {
    const line = w.plainText(w.ruleWords(rule, totals, base, page.params, SHIFT));
    const onTheBar = w.daily(w.perDay(totals.minerSats, page.params.steps - SHIFT, page.params));
    assert.ok(line.includes(onTheBar), `${line} against ${onTheBar}`);
    assert.equal(line.match(/sats/g).length, 1, line);
    assert.ok(w.RULE_NAMES[rule], "the bar has a name");
  }
});
