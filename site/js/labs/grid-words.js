// Every changing word of chapter 8, and the small sums behind them. Pure functions, no DOM.
// No engine number is written down here: each comes from the scenario or the run it is given.
// Tested in tests/unit/grid-words.test.js.

import { formatInt, formatSig, formatStamp } from "../lib/format.js";
import { SHIFT_SEEDS, SHIFT_SEEDS_SEARCHED, blockTime, gasSatsPerKwh, minerSources } from "../lib/grid.js";

/** Energies under this many MWh, and powers under this many MW, count as none. */
export const DUST = 1e-6;

const strong = (text) => ({ strong: text });

/** A sentence made of strings, { strong } and { source, text } pieces, as plain text. */
export const plainText = (pieces) => pieces.map((p) => (typeof p === "string" ? p : (p.strong ?? p.text))).join("");

/**
 * Splits a sentence so that the words for what the miners run on, or what goes to waste, become
 * { source, text } pieces. The page puts the picture's own colour beside them, so the sentence is
 * the legend. Each source is marked once, and spare power that is wasted is marked as waste only.
 * @param {(string | object)[]} sentence
 */
export function markSources(sentence) {
  const pieces = [...sentence];
  const names = [
    ["waste", /(?<=to )waste/],
    ["spare", /spare power|^Spare(?= only)/],
    ["gas", /(?:extra|more) gas|(?<= on )gas/],
  ];
  for (const [source, pattern] of names) {
    if (source === "spare" && pieces.some((p) => p.source === "waste")) continue;
    const n = pieces.findIndex((p) => typeof p === "string" && pattern.test(p));
    if (n < 0) continue;
    const { 0: found, index } = pieces[n].match(pattern);
    const cut = [pieces[n].slice(0, index), { source, text: found }, pieces[n].slice(index + found.length)];
    pieces.splice(n, 1, ...cut.filter((p) => p !== ""));
  }
  return pieces;
}

/** Three figures at most, with no zeros trailing after the point: 70, 59.8, 5,000. */
export const number = (x) => formatSig(x, 3).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");

// ----- Quantities

/** Sats in whole millions: "0", "<1 million", "33 million", "1,029 million". */
export function millions(sats) {
  if (!(sats > 0)) return "0";
  if (sats < 1e6) return "<1 million";
  return `${formatInt(sats / 1e6)} million`;
}

/** The same with its unit, for the score: "0 sats", "33 million sats". */
export const earned = (sats) => `${millions(sats)} sats`;

/** Sats a day, from the sats earned in a number of blocks. */
export const perDay = (sats, blocks, params) => (sats * 24) / (blocks * params.stepHours);

/** The same in words, one form for the bars and for the sentence over them: "0 sats a day", "<1 million sats a day", "69 million sats a day". */
export const daily = (satsPerDay) => `${earned(satsPerDay)} a\u00a0day`;

/** A count of blocks as time: "0 hours", "50 minutes", "1 hour", "3.2 hours". */
export function duration(blocks, params) {
  const hours = blocks * params.stepHours;
  if (!(hours > 0)) return "0 hours";
  if (hours < 0.99) return `${Math.round(hours * 60)} minutes`;
  const text = hours < 9.95 ? number(Math.round(hours * 10) / 10) : formatInt(hours);
  return `${text} ${text === "1" ? "hour" : "hours"}`;
}

/** Whole MWh, for the table in the sources. */
export function mwh(value) {
  if (!(value > DUST)) return "0";
  return value < 1 ? "<1" : formatInt(value);
}

/** The share of all the wind and sun so far that nobody used. */
export function wastedShare(totals) {
  const made = totals.windMwh + totals.solarMwh;
  if (!(totals.curtailedMwh > DUST) || !(made > 0)) return "0%";
  const share = (100 * totals.curtailedMwh) / made;
  return share < 1 ? "<1%" : `${Math.round(share)}%`;
}

/**
 * Whole percentages that add up to 100, and no real part shown as 0.
 * @param {number[]} values
 */
export function shares(values) {
  const real = values.map((v) => (v > DUST ? v : 0));
  const sum = real.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return values.map(() => 0);
  const exact = real.map((v) => (100 * v) / sum);
  const whole = exact.map((v) => (v > 0 ? Math.max(1, Math.floor(v)) : 0));
  let left = 100 - whole.reduce((a, b) => a + b, 0);
  // What is missing goes to the largest remainders. What the raised parts took comes off the largest.
  for (; left > 0; left--) {
    const rest = exact.map((v, i) => v - whole[i]);
    whole[rest.indexOf(Math.max(...rest))] += 1;
  }
  for (; left < 0; left++) whole[whole.indexOf(Math.max(...whole))] -= 1;
  return whole;
}

/** Length of the period in days. */
export const daysIn = (blocks, params) => Math.round((blocks * params.stepHours) / 24);


// ----- Step 1: the shift

export const GOAL =
  "Switch the miners on when power goes to waste. Switch them off before the town runs short.";

/** Where the reader is, in the stage's top line. While time runs the clock takes its place. */
export const STEPS = { shift: "1 of 3 \u00b7 Your shift", rule: "2 of 3 \u00b7 The rule", fault: "3 of 3 \u00b7 The fault" };

/** "Day 1, morning" for the block about to be played. */
export function clock(t, shiftSteps, params) {
  const { day, hour } = blockTime(Math.min(t, shiftSteps - 1), params);
  const part = hour < 6 || hour >= 22 ? "night" : hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";
  return `Day ${day + 1}, ${part}`;
}

/**
 * What is happening in one block.
 * @param {object} block the engine's result for the block
 * @param {object} without the same block with the miners off
 * @returns {{ key: string, text: string, short?: boolean }}
 */
export function blockWords(block, without) {
  if (block.unservedMw > DUST) {
    return { key: "short", text: "The town is short of power. Switch the miners off.", short: true };
  }
  if (block.minerMw > DUST) {
    const { spareMw, extraGasMw } = minerSources(without, block);
    if (!(extraGasMw > DUST)) return { key: "spare", text: "The miners are running on spare power." };
    if (spareMw > DUST) return { key: "mixed", text: "The miners are on part spare power, part extra gas." };
    return { key: "gas", text: "The miners are burning extra gas." };
  }
  return block.curtailedMw > DUST
    ? { key: "waste", text: "Spare power is going to waste." }
    : { key: "none", text: "No power to spare. The town uses it all." };
}

const NOW_ON = {
  short: "The town is short now.",
  spare: "On spare power now.",
  mixed: "Partly on extra gas now.",
  gas: "On extra gas now.",
};

/**
 * What the miners run on now and what the forecast on show holds, for a reader who flips the switch
 * while time stands still.
 * @param {object[]} blocks the blocks on show, from the current one
 * @param {object} without the current block with the miners off
 */
export function aheadWords(blocks, on, without) {
  if (on) {
    const now = NOW_ON[blockWords(blocks[0], without).key];
    if (blocks.some((b) => b.unservedMw > DUST)) {
      return { text: `${now} Left on, the town runs short.`, short: true };
    }
    return { text: `${now} No shortage in sight.` };
  }
  return blocks.some((b) => b.curtailedMw > DUST)
    ? { text: "Look ahead: with the miners off, spare power goes to waste." }
    : { text: "Look ahead: no power to spare." };
}

/** The one pause before the first evening. `risk`: miners left on would leave the town short. */
export function eveningWords(on, risk) {
  if (!risk) return { text: "Evening is coming. The town is about to need more power." };
  return on
    ? { text: "Evening is coming. Switch off before the town runs short." }
    : { text: "Evening is coming. Keep them off, or the town runs short." };
}

/** One line about one whole day. `blocks` and `base` hold that day's results. */
export function dayWords(day, blocks, base, params) {
  const sum = (list, key) => list.reduce((total, b) => total + b[key], 0);
  const start = `Day ${day}:`;
  const shortBlocks = blocks.filter((b) => b.unservedMw > DUST).length;
  if (shortBlocks > 0) {
    return { text: `${start} the town was short of power for ${duration(shortBlocks, params)}.`, short: true };
  }
  const mined = sum(blocks, "minerMw");
  if (mined > DUST) {
    const gas = sum(blocks, "gasMw") - sum(base, "gasMw");
    const [spareShare, gasShare] = shares([mined - gas, gas]);
    if (gasShare === 0) return { text: `${start} your miners ran on nothing but spare power.` };
    if (spareShare === 0) return { text: `${start} your miners ran on nothing but extra gas.` };
    return { text: `${start} ${gasShare}% of your miners' power was extra gas.` };
  }
  const wasted = sum(blocks, "curtailedMw");
  if (!(wasted > DUST)) return { text: `${start} nothing was wasted that day.` };
  const share = wastedShare({ curtailedMwh: wasted, windMwh: sum(blocks, "windMw"), solarMwh: sum(blocks, "solarMw") });
  return { text: `${start} ${share} of the wind and sun went to waste.` };
}

/** The sign over a shortage in the picture: a forecast until it has begun. */
export const shortSign = (begun) => (begun ? "Town short" : "Will run short");

// ----- Step 2: the rule

/** The three rules on offer. `never stop` ignores the price; the others compare with a level. */
export const RULES = ["spare", "gas", "always"];

/** The highest price each rule will pay, in sats per kWh. */
export function ruleLimit(rule, params) {
  // Spare power is free and gas is not, so "below the gas price" means spare power only.
  if (rule === "spare") return gasSatsPerKwh(params);
  return rule === "gas" ? params.minerSatsPerKwh : Infinity;
}

/** The line under the sats, with the block their rate was read at: "Snapshot · Block 982,078 · 28 Dec 2026". */
export const satsStamp = (tip) => `${tip.live ? "Live" : "Snapshot"} · ${formatStamp(tip.height, tip.time)}`;

/** A run's sats, split by where the miners' power came from. The three add up to the total. */
export function satsBySource(split, params) {
  const sats = (value) => (value > DUST ? value * 1000 * params.minerSatsPerKwh : 0);
  return { spare: sats(split.fromCurtailmentMwh), gas: sats(split.fromGasMwh), town: sats(split.fromTownMwh) };
}

/** Each rule's name, as the control has it. */
export const RULE_NAMES = { spare: "Spare only", gas: "Also on gas", always: "Never stop" };

/** The hours are a total beside sats a day, so the words say so. */
const shortInAll = (blocks, params) => [", town short ", strong(duration(blocks, params)), " in all."];

const NEVER_SHORT = [", town never short."];

/** The reader's own days, the first `blocks` of the period, in one true account. */
export function yourWords(totals, split, params, blocks) {
  const isShort = totals.unservedBlocks > 0;
  if (!(totals.minerMwh > DUST)) return ["Your miners never ran, so they earned nothing. The town was never short."];
  const start = [`Your ${daysIn(blocks, params)} days: `, strong(daily(perDay(totals.minerSats, blocks, params))), ", "];
  const [, gas] = shares([split.fromCurtailmentMwh, split.fromGasMwh, split.fromTownMwh]);
  const fuel = gas === 0 ? ["all on spare power"] : [strong(gas === 100 ? "all" : `${gas}%`), " on gas"];
  // Gas is named whenever a bar shows it, because this sentence is the bar's key.
  const ending = isShort ? shortInAll(totals.unservedBlocks, params) : NEVER_SHORT;
  return [...start, ...fuel, ...ending];
}

/** "Days 4 to 14" */
export const restOfDays = (from, params) => `Days ${daysIn(from, params) + 1} to ${daysIn(params.steps, params)}`;

/** What a rule did in its days. Both arguments cover those days only, and start at block `from`. */
export function ruleWords(rule, run, base, params, from) {
  const days = restOfDays(from, params);
  const sats = strong(daily(perDay(run.minerSats, params.steps - from, params)));
  const moreGas = run.gasMwh - base.gasMwh;
  const more = moreGas > DUST ? morePercent(moreGas, base.gasMwh) : null;
  const town = run.unservedBlocks > 0 ? shortInAll(run.unservedBlocks, params) : NEVER_SHORT;
  if (rule === "gas" && !more) return ["Gas costs more than they earn, so only spare power is used: ", sats, ...town];
  const gas = more ? [`, ${more} more gas`] : rule === "spare" ? [", no extra gas"] : [];
  return [`${RULE_NAMES[rule]}, ${days.toLowerCase()}: `, sats, ...gas, ...town];
}

function morePercent(more, base) {
  const share = (100 * more) / base;
  return share < 1 ? "under 1%" : `${Math.round(share)}%`;
}

// ----- Step 3: the fault

export const faultAsk = (params) =>
  `If a wind farm fails, the grid's frequency (${number(params.nominalHz)} beats a second) falls. Can miners stop in time?`;
export const FAULT_RUNNING = "The wind farm is gone. The frequency is falling.";

export const hz = (value) => `${value.toFixed(2)} Hz`;
const mw = (value) => `${formatSig(value, 2)} MW`;

/** True when the frequency climbs clearly above normal, not by a hair. */
export const overshoots = (event, params) => event.peakHz - params.nominalHz > 0.1;

/** What the two traces show, as pieces of a sentence. */
export function faultWords(stay, drop, params) {
  if (drop.townShedMw > 0) {
    return [
      "Too slow: ", strong(mw(drop.townShedMw)), " of the town is cut off",
      overshoots(drop, params) ? ". Then the miners stop, and the frequency overshoots." : " anyway.",
    ];
  }
  if (stay.townShedMw > 0) {
    return ["In time: nobody loses power. If the miners stay on, ", strong(mw(stay.townShedMw)), " of the town is cut off."];
  }
  return ["Nobody loses power, with the miners or without them switching off."];
}

/** The fault chart in words. */
export function faultPicture(stay, drop, params, tipping) {
  const one = (event) =>
    event.townShedMw > 0 ? `${mw(event.townShedMw)} of the town cut off` : "nobody cut off";
  const top = overshoots(drop, params) ? `, then a peak of ${hz(drop.peakHz)}` : "";
  return (
    `Frequency for ${params.eventSeconds} seconds after the fault. Miners stay on: lowest ${hz(stay.nadirHz)}, ${one(stay)}. ` +
    `Miners switch off: lowest ${hz(drop.nadirHz)}, ${one(drop)}${top}. ` +
    `Below ${hz(params.uflsHz[0])} part of the town is cut off.${tipping ? ` ${tipping}.` : ""}`
  );
}

/** The mark on the slider, at the slowest response that still saves the town. */
export const tippingWords = (seconds) => `Too late after\u00a0${number(seconds)}\u00a0s`;

// ----- After the stage

/** Told once to a screen reader, when the takeaway takes the invitation's place. */
export const TAKEAWAY_OPEN = "What this grid showed is now below the stage.";

/** The takeaway's line about running on spare power alone. */
export const SPARE_LESSON = 'With "spare only", they used power that would have been wasted.';

/** Millions of sats inside a sentence: "nothing" only for a true zero. */
const inWords = (sats) => (sats > 0 ? millions(sats).replace("<", "under ") : "nothing");

/**
 * The takeaway's line about running on gas: what it earned a day beside "spare only", as step 2
 * gives it, and what it cost. `blocks` is the length of the rules' days.
 */
export function gasLesson(rules, params, blocks) {
  const { totals, base } = rules.gas;
  const extra = totals.gasMwh - base.gasMwh;
  if (!(extra > DUST)) return 'With "also on gas", they did the same, because gas cost more than they earned.';
  const [gas, spare] = [totals, rules.spare.totals].map((run) => inWords(perDay(run.minerSats, blocks, params)));
  return (
    `With "also on gas", they earned ${gas} sats a day, against ${spare} with "spare only", ` +
    `before the power bill, and burned ${morePercent(extra, base.gasMwh)} more gas.`
  );
}

/** The takeaway's line about never stopping, true of the weather on show. */
export const neverStopLesson = (rules) =>
  rules.always.totals.unservedBlocks > 0
    ? 'With "never stop", they also left the town short.'
    : 'With "never stop", they left the town short in most weathers, but not in this one.';

// ----- Numbers and sources

/**
 * What never stopping saves and costs beside the other rules, in this weather.
 * @param {Record<string, { totals: object, base: object, split: object }>} rules
 */
export function neverStopWords(rules, params) {
  const { totals, base, split } = rules.always;
  const best = Math.max(rules.spare.split.fromCurtailmentMwh, rules.gas.split.fromCurtailmentMwh);
  const more = totals.gasMwh - base.gasMwh;
  const costs = [
    ...(more > DUST ? [`${morePercent(more, base.gasMwh)} more gas`] : []),
    ...(totals.unservedBlocks > 0 ? [`a town short for ${duration(totals.unservedBlocks, params)}`] : []),
  ];
  return (
    `No rule wastes less than never stopping: in this weather it uses ${mwh(split.fromCurtailmentMwh)} MWh that would have ` +
    `gone to waste${split.fromCurtailmentMwh - best < 0.5 ? ', the same as "also on gas"' : ""}. ` +
    `It costs ${costs.join(" and ") || "nothing else here"}. In most weathers the town runs short.`
  );
}

/** The settings in use, read from the scenario. */
export function facts(scenario, rate) {
  const p = scenario.params;
  const n = number;
  const low = scenario.demandMw.reduce((least, mw) => Math.min(least, mw), Infinity);
  const high = scenario.demandMw.reduce((most, mw) => Math.max(most, mw), 0);
  return [
    `Wind gives up to ${n(p.windCapacityMw)} MW and sun up to ${n(p.solarCapacityMw * (p.solarDerate ?? 1))} MW, driven by random weather. This is weather number ${formatInt(scenario.seed)}. Of the first ${formatInt(SHIFT_SEEDS_SEARCHED)}, ${formatInt(SHIFT_SEEDS.length)} suit a three-day shift, and the game picks from those.`,
    `The town needs between ${formatInt(low)} and ${formatInt(high)} MW in these two weeks.`,
    `Gas makes up what wind and sun do not, between ${n(p.gasMinMw)} and ${n(p.gasCapacityMw)} MW. Its power costs ${n(gasSatsPerKwh(p))} sats per kWh. The miners draw ${n(p.minerMw)} MW, all on or all off.`,
    `Rules compare a price. Spare power costs ${n(p.surplusSatsPerKwh)}. "Also on gas" runs while power costs less than the ${n(rate)} sats per kWh the miners earn. The cost of a blackout in this model is ${n(p.unservedPenaltySatsPerKwh)} sats per kWh, a stand-in for harm and not a market price.`,
    `The fault takes away ${n(p.eventLossMw)} MW of wind. The response time counts from the moment the frequency reaches ${n(p.minerTripHz)} Hz. Below ${n(p.uflsHz[0])} Hz, relays start to cut off parts of the town.`,
    `${n(p.gasOnlineMw)} of the ${n(p.gasCapacityMw)} MW of gas is running when the fault comes. Only that part can push back in the first minute.`,
    `Wind that is still connected turns down when the frequency is too high, and never up. Its droop of ${n(100 * p.windDroop)}% and deadband of ${p.windDeadbandHz} Hz are what the United States requires new generators to be capable of (FERC Order No. 842, 2018; figures checked on 29 Dec 2026 against summaries of the order, not its full text).`,
  ];
}
