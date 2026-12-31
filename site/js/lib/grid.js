// A small power grid, run for one Bitcoin difficulty period. Pure functions, no DOM.
// Every equation, parameter and simplification is written down in docs/grid-model.md; change
// the two together. All parameters are illustrative. Tested in tests/unit/grid.test.js.
import { createRng, meanReverting } from "./grid-rng.js";

/** Default parameters. All illustrative; the reason for each is in docs/grid-model.md. */
export const DEFAULTS = Object.freeze({
  // Time. Block 0 starts at midnight on a Monday, in solar time.
  steps: 2016,
  stepHours: 1 / 6,

  // Wind fleet.
  windCapacityMw: 90,
  windMeanMs: 8,
  windSdMs: 3,
  windTauHours: 15,
  windCutInMs: 3,
  windRatedMs: 12,
  windCutOutMs: 25,
  windSpreadSteps: 6,

  // Solar.
  solarCapacityMw: 60,
  solarDerate: 0.85,
  latitudeDeg: 35,
  dayOfYear: 100,
  cloudMean: 0.75,
  cloudSd: 0.25,
  cloudTauHours: 6,
  cloudFloor: 0.15,

  // Town demand.
  demandBaseMw: 70,
  demandMorningMw: 25,
  demandMorningHour: 8,
  demandMorningWidthHours: 2,
  demandEveningMw: 60,
  demandEveningHour: 19,
  demandEveningWidthHours: 3,
  weekendFactor: 0.92,
  demandNoiseSdMw: 1.5,
  demandNoiseTauHours: 2,

  // Gas plant: four 35 MW units, never fewer than two running, and synchronous condensers.
  gasCapacityMw: 140,
  gasMinMw: 20,
  gasRampMwPerStep: 28,
  gasHeatRate: 2.5,
  gasFuelSatsPerKwhThermal: 28,

  // Miners.
  minerMw: 20,
  minerSatsPerKwh: 100,
  // When true, a shortfall is taken from the miners before the town.
  shedMinersFirst: false,

  // Prices, in sats per kWh. The gas price is gasHeatRate * gasFuelSatsPerKwhThermal.
  surplusSatsPerKwh: 0,
  // A penalty for leaving the town short, not a price anyone would pay.
  unservedPenaltySatsPerKwh: 5000,

  // The fault: part of the wind fleet trips.
  eventLossMw: 25,
  eventOutageSteps: 6,

  // Seconds after the fault. Only the gas units already running can answer.
  gasOnlineMw: 70,
  nominalHz: 60,
  baseMva: 160,
  inertiaS: 5,
  loadDamping: 1,
  droop: 0.05,
  governorTauS: 2,
  // Wind still connected turns down when the frequency is too high. It never turns up.
  windDroop: 0.05,
  windDeadbandHz: 0.036,
  windResponseTauS: 0.5,
  minerTripHz: 59.8,
  minerTripDelayS: 0.25,
  uflsHz: Object.freeze([59.3, 58.9, 58.5]),
  uflsShare: Object.freeze([0.05, 0.1, 0.1]),
  uflsDelayS: 0.2,
  eventSeconds: 60,
  eventStepS: 0.005,
  eventSampleS: 0.05,
});

const RAD = Math.PI / 180;
/** Powers smaller than this (1 watt) count as zero when a price or a shortage is judged. */
const TINY_MW = 1e-6;

/**
 * The allowed range of each parameter that has one, as [lowest, highest]. Anything not listed
 * may be any number from zero up.
 */
const RANGES = {
  steps: [2, 100000],
  stepHours: [0.001, 24],
  windTauHours: [0.01, Infinity],
  windSpreadSteps: [1, 1000],
  solarDerate: [0, 1],
  latitudeDeg: [-90, 90],
  cloudTauHours: [0.01, Infinity],
  cloudFloor: [0, 1],
  demandMorningWidthHours: [0.01, Infinity],
  demandEveningWidthHours: [0.01, Infinity],
  demandNoiseTauHours: [0.01, Infinity],
  nominalHz: [1, 1000],
  baseMva: [1, Infinity],
  inertiaS: [0.1, 1000],
  loadDamping: [0, 10],
  droop: [0.001, 1],
  governorTauS: [0.05, 1000],
  windDroop: [0.001, 1],
  windResponseTauS: [0.05, 1000],
  eventSeconds: [1, 600],
  eventStepS: [0.0001, 0.05],
  eventSampleS: [0.0001, 10],
};
const WHOLE = new Set(["steps", "windSpreadSteps", "eventOutageSteps"]);

/** Whether an override can be used for a parameter, judged on its own. */
function fits(key, value) {
  const standard = DEFAULTS[key];
  if (typeof standard === "boolean") return typeof value === "boolean";
  if (Array.isArray(standard)) {
    return Array.isArray(value) && value.length > 0 && value.every((x) => Number.isFinite(x) && x >= 0);
  }
  if (!Number.isFinite(value) || (WHOLE.has(key) && !Number.isInteger(value))) return false;
  const [low, high] = RANGES[key] ?? [0, Infinity];
  return value >= low && value <= high;
}

/** Groups of parameters that must also agree with each other. */
const AGREE = [
  { keys: ["gasMinMw", "gasCapacityMw"], ok: (p) => p.gasMinMw <= p.gasCapacityMw && p.gasCapacityMw > 0 },
  {
    keys: ["windCutInMs", "windRatedMs", "windCutOutMs"],
    ok: (p) => p.windCutInMs < p.windRatedMs && p.windRatedMs < p.windCutOutMs,
  },
  {
    keys: ["uflsHz", "uflsShare"],
    ok: (p) => p.uflsHz.length === p.uflsShare.length && p.uflsShare.reduce((a, b) => a + b, 0) <= 1,
  },
  {
    // The explicit time step has to stay well below the fastest thing it follows.
    keys: [
      "eventStepS", "inertiaS", "governorTauS", "droop", "baseMva", "gasOnlineMw",
      "windDroop", "windResponseTauS", "windCapacityMw",
    ],
    ok: (p) => {
      const gain = Math.max(p.gasOnlineMw / p.droop, p.windCapacityMw / p.windDroop) / p.baseMva;
      const fastest = Math.min(p.governorTauS, p.windResponseTauS, (2 * p.inertiaS) / gain);
      return p.eventStepS <= fastest / 5;
    },
  },
];

/** Defaults plus the overrides that can be used, and the names of those that cannot. */
function readParams(overrides) {
  const given = { ...overrides };
  // The old name of the penalty still works.
  if (given.unservedPenaltySatsPerKwh === undefined) given.unservedPenaltySatsPerKwh = given.scarcitySatsPerKwh;
  const copy = (value) => (Array.isArray(value) ? [...value] : value);
  const params = {};
  const rejected = [];
  for (const key of Object.keys(DEFAULTS)) {
    const usable = fits(key, given[key]);
    params[key] = copy(usable ? given[key] : DEFAULTS[key]);
    if (!usable && given[key] !== undefined) rejected.push(key);
  }
  for (const { keys, ok } of AGREE) {
    if (ok(params)) continue;
    for (const key of keys) {
      if (given[key] !== undefined && !rejected.includes(key)) rejected.push(key);
      params[key] = copy(DEFAULTS[key]);
    }
  }
  params.scarcitySatsPerKwh = params.unservedPenaltySatsPerKwh;
  return { params, rejected };
}

const clamp = (x, low, high) => Math.min(high, Math.max(low, x));

/**
 * One turbine's output as a share of its rating: nothing below cut-in, a cubic rise to rated
 * speed, flat to cut-out, nothing from there up.
 */
export function windPowerShare(speed, p = DEFAULTS) {
  if (!(speed >= p.windCutInMs) || speed >= p.windCutOutMs) return 0;
  if (speed >= p.windRatedMs) return 1;
  const cube = (v) => v * v * v;
  return (cube(speed) - cube(p.windCutInMs)) / (cube(p.windRatedMs) - cube(p.windCutInMs));
}

/** Sine of the sun's height above the horizon. Negative at night. */
export function sinSolarElevation(latitudeDeg, dayOfYear, solarHour) {
  const declination = 23.45 * RAD * Math.sin((2 * Math.PI * (284 + dayOfYear)) / 365);
  const hourAngle = 15 * RAD * (solarHour - 12);
  const latitude = latitudeDeg * RAD;
  return (
    Math.sin(latitude) * Math.sin(declination) +
    Math.cos(latitude) * Math.cos(declination) * Math.cos(hourAngle)
  );
}

/** Clear-sky sunlight on flat ground as a share of 1,000 W/m2 (Haurwitz), from 0 to 1. */
export function clearSkyShare(sinElevation) {
  if (sinElevation <= 0) return 0;
  return Math.min(1, 1.098 * sinElevation * Math.exp(-0.059 / sinElevation));
}

/** Hours after midnight over which Saturday's quiet sets in and Monday's bustle returns. */
const WEEKEND_BLEND_HOURS = 6;

/** How much of the weekend effect applies, from 0 to 1. Day 0 is a Monday. */
function weekendShare(weekday, hour) {
  const done = (1 - Math.cos(Math.PI * Math.min(1, hour / WEEKEND_BLEND_HOURS))) / 2;
  if (weekday === 5) return done;
  if (weekday === 6) return 1;
  return weekday === 0 ? 1 - done : 0;
}

/** The town's demand before noise, in MW. Day 0 is a Monday. */
export function demandShapeMw(day, hour, p = DEFAULTS) {
  const bump = (centre, width) => {
    const apart = Math.abs(hour - centre);
    const gap = Math.min(apart, 24 - apart);
    return Math.exp(-(gap * gap) / (2 * width * width));
  };
  const weekday =
    p.demandBaseMw +
    p.demandMorningMw * bump(p.demandMorningHour, p.demandMorningWidthHours) +
    p.demandEveningMw * bump(p.demandEveningHour, p.demandEveningWidthHours);
  return weekday * (1 + (p.weekendFactor - 1) * weekendShare(day % 7, hour));
}

/** Day and hour at the middle of a block, counting ten minutes per block. */
export function blockTime(t, p = DEFAULTS) {
  const hours = (t + 0.5) * p.stepHours;
  return { day: Math.floor(hours / 24), hour: hours % 24 };
}

/**
 * Builds the weather, the town and the fault for one period. The result is plain data.
 * An override that cannot be used (not a number, out of range, or at odds with another) is
 * replaced by the default, and its name is listed in `rejected`.
 * @param {{ seed?: number, minerSatsPerKwh?: number } & Partial<typeof DEFAULTS>} [options]
 */
export function createScenario({ seed = 1, ...overrides } = {}) {
  const { params, rejected } = readParams(overrides);
  const p = params;
  const { steps } = p;

  // Weather with no moment fit for the fault is thrown away and drawn again. With the default
  // sizes that happens to 1 of the first 2,000 seeds.
  let redraws = 0;
  let drawn = drawPeriod(seed, 0, p);
  let block = findEventBlock(p, drawn);
  while (block < 0 && redraws < MAX_REDRAWS) {
    redraws++;
    drawn = drawPeriod(seed, redraws, p);
    block = findEventBlock(p, drawn);
  }
  const { windMw, solarMw, demandMw } = drawn;
  let event = null;
  if (block >= 0) {
    event = {
      block,
      lossMw: p.eventLossMw,
      outageSteps: p.eventOutageSteps,
      windBeforeMw: windMw[block],
    };
    // The fault comes at the end of its block. Until then nothing in the data gives it away.
    const end = Math.min(steps, block + 1 + p.eventOutageSteps);
    for (let t = block + 1; t < end; t++) windMw[t] = Math.max(0, windMw[t] - p.eventLossMw);
  }
  return { seed, params, windMw, solarMw, demandMw, event, redraws, rejected };
}

/** How many times weather without a moment for the fault is drawn again before giving up. */
const MAX_REDRAWS = 10;

/** One draw of wind, sun and demand for the whole period, before any fault. */
function drawPeriod(seed, draw, p) {
  const { stepHours, steps } = p;
  // Each process has its own stream, so changing one leaves the others alone.
  const stream = (i) => createRng(seed, 3 * draw + i);
  const spread = p.windSpreadSteps;
  const speeds = meanReverting(stream(0), {
    count: steps + spread - 1, mean: p.windMeanMs, sd: p.windSdMs, tauHours: p.windTauHours, stepHours,
  });
  const clouds = meanReverting(stream(1), {
    count: steps, mean: p.cloudMean, sd: p.cloudSd, tauHours: p.cloudTauHours, stepHours,
  });
  const noise = meanReverting(stream(2), {
    count: steps, mean: 0, sd: p.demandNoiseSdMw, tauHours: p.demandNoiseTauHours, stepHours,
  });

  const windMw = [];
  const solarMw = [];
  const demandMw = [];
  for (let t = 0; t < steps; t++) {
    let share = 0;
    for (let k = 0; k < spread; k++) share += windPowerShare(speeds[t + k], p) / spread;
    windMw.push(p.windCapacityMw * share);
    const { day, hour } = blockTime(t, p);
    const sun = clearSkyShare(sinSolarElevation(p.latitudeDeg, p.dayOfYear + day, hour));
    solarMw.push(p.solarCapacityMw * p.solarDerate * sun * clamp(clouds[t], p.cloudFloor, 1));
    demandMw.push(Math.max(0, demandShapeMw(day, hour, p) + noise[t]));
  }
  return { windMw, solarMw, demandMw };
}

/**
 * Where the fault strikes: a windy block with a surplus even while the miners run, so miners who
 * run only on surplus are on when it comes. Of the blocks in the middle half of the period where
 * wind, sun and gas at its minimum more than cover the town and the miners, and wind makes at
 * least twice what will be lost, it is the one with the least left over. If there is none, the
 * whole period is searched. Returns -1 when no block fits.
 */
function findEventBlock(p, { windMw, solarMw, demandMw }) {
  const search = (from, to) => {
    let best = -1;
    let bestSpare = Infinity;
    for (let t = from; t < to; t++) {
      const spare = windMw[t] + solarMw[t] + p.gasMinMw - demandMw[t] - p.minerMw;
      if (windMw[t] >= 2 * p.eventLossMw && spare > TINY_MW && spare < bestSpare) {
        best = t;
        bestSpare = spare;
      }
    }
    return best;
  };
  const middle = search(Math.floor(p.steps / 4), Math.floor((3 * p.steps) / 4));
  return middle >= 0 ? middle : search(0, p.steps - 1);
}

/** The marginal fuel cost of gas power, in sats per kWh of electricity. */
export function gasSatsPerKwh(p = DEFAULTS) {
  return p.gasHeatRate * p.gasFuelSatsPerKwhThermal;
}

/**
 * The energy balance for one block, without changing anything.
 * wind + solar + gas + unserved = demand + miners + curtailed, where miners is the load they
 * were actually served.
 */
function balance(scenario, t, previousGasMw, minersOn) {
  const p = scenario.params;
  const windMw = scenario.windMw[t];
  const solarMw = scenario.solarMw[t];
  const demandMw = scenario.demandMw[t];
  const minersWantMw = minersOn ? p.minerMw : 0;
  const netLoadMw = demandMw + minersWantMw - windMw - solarMw;
  const lowest = Math.max(p.gasMinMw, previousGasMw - p.gasRampMwPerStep);
  const highest = Math.min(p.gasCapacityMw, previousGasMw + p.gasRampMwPerStep);
  const gasMw = clamp(netLoadMw, lowest, highest);
  const curtailedMw = Math.max(0, gasMw - netLoadMw);
  const shortMw = Math.max(0, netLoadMw - gasMw);
  const minerShedMw = p.shedMinersFirst ? Math.min(minersWantMw, shortMw) : 0;
  const unservedMw = shortMw - minerShedMw;
  let priceKind = "gas";
  if (unservedMw > TINY_MW) priceKind = "penalty";
  else if (minerShedMw > TINY_MW) priceKind = "minersShed";
  else if (curtailedMw > TINY_MW) priceKind = "surplus";
  const priceSatsPerKwh = {
    surplus: p.surplusSatsPerKwh,
    gas: gasSatsPerKwh(p),
    // The next kWh would go back to the miners, so it is worth what they make of it.
    minersShed: Math.max(gasSatsPerKwh(p), p.minerSatsPerKwh),
    penalty: p.unservedPenaltySatsPerKwh,
  }[priceKind];
  return {
    t, windMw, solarMw, demandMw, gasMw, curtailedMw, unservedMw, priceSatsPerKwh, priceKind,
    minerMw: minersWantMw - minerShedMw,
    minerShedMw,
    // How much more the gas plant could have given in this block.
    headroomMw: highest - gasMw,
  };
}

/** The state before block 0: gas already at the output the first block needs without miners. */
export function initialState(scenario) {
  const p = scenario.params;
  const need = scenario.demandMw[0] - scenario.windMw[0] - scenario.solarMw[0];
  return {
    t: 0,
    gasMw: clamp(need, p.gasMinMw, p.gasCapacityMw),
    minersOn: false,
    totals: {
      demandMwh: 0,
      windMwh: 0,
      solarMwh: 0,
      gasMwh: 0,
      gasFuelMwhThermal: 0,
      curtailedMwh: 0,
      unservedMwh: 0,
      unservedBlocks: 0,
      minerMwh: 0,
      minerSats: 0,
      minerPowerCostSats: 0,
      minerPenaltySats: 0,
      minerShedMwh: 0,
      minerSwitches: 0,
    },
  };
}

/** True when every block of the period has been played. */
export function isOver(scenario, state) {
  return state.t >= scenario.params.steps;
}

/**
 * What the coming block would look like with the miners off and with them on. For showing the
 * reader the choice, and for strategies. Null when the period is over.
 */
export function preview(scenario, state) {
  if (isOver(scenario, state)) return null;
  return {
    off: balance(scenario, state.t, state.gasMw, false),
    on: balance(scenario, state.t, state.gasMw, true),
  };
}

/**
 * Plays one block. Returns a new state and the block's result; changes neither argument.
 * After the last block the state comes back as it was, with a null result.
 * @param {ReturnType<typeof createScenario>} scenario
 * @param {ReturnType<typeof initialState>} state
 * @param {{ minersOn: boolean }} action
 */
export function stepDispatch(scenario, state, action) {
  if (isOver(scenario, state)) return { state, result: null };
  const p = scenario.params;
  const minersOn = Boolean(action?.minersOn);
  const r = balance(scenario, state.t, state.gasMw, minersOn);
  const h = p.stepHours;
  const minerKwh = r.minerMw * h * 1000;
  const was = state.totals;
  const totals = {
    demandMwh: was.demandMwh + r.demandMw * h,
    windMwh: was.windMwh + r.windMw * h,
    solarMwh: was.solarMwh + r.solarMw * h,
    gasMwh: was.gasMwh + r.gasMw * h,
    gasFuelMwhThermal: was.gasFuelMwhThermal + r.gasMw * h * p.gasHeatRate,
    curtailedMwh: was.curtailedMwh + r.curtailedMw * h,
    unservedMwh: was.unservedMwh + r.unservedMw * h,
    unservedBlocks: was.unservedBlocks + (r.unservedMw > TINY_MW ? 1 : 0),
    minerMwh: was.minerMwh + r.minerMw * h,
    minerSats: was.minerSats + minerKwh * p.minerSatsPerKwh,
    minerPowerCostSats: was.minerPowerCostSats + minerKwh * r.priceSatsPerKwh,
    minerPenaltySats: was.minerPenaltySats + (r.priceKind === "penalty" ? minerKwh * r.priceSatsPerKwh : 0),
    minerShedMwh: was.minerShedMwh + r.minerShedMw * h,
    minerSwitches: was.minerSwitches + (state.t > 0 && minersOn !== state.minersOn ? 1 : 0),
  };
  return { state: { t: state.t + 1, gasMw: r.gasMw, minersOn, totals }, result: r };
}

/**
 * The miners' rule books. A strategy is a function of { t, scenario, state, preview } that
 * returns true to run the miners in the coming block.
 */
export const strategies = Object.freeze({
  /** No miners at all: the baseline. */
  never: () => false,
  /** Miners on whatever happens. */
  always: () => true,
  /** On when the marginal price, with the miners' own load counted, is below the strike. */
  strike: (satsPerKwh) => ({ preview: next }) => next.on.priceSatsPerKwh < satsPerKwh,
  /**
   * Replays recorded switch flips. Off until the first flip.
   * @param {{ t: number, on: boolean }[]} flips in any order; the last one given wins a tie
   */
  manual: (flips) => {
    const sorted = [...flips].sort((a, b) => a.t - b.t);
    return ({ t }) => {
      let on = false;
      for (const flip of sorted) {
        if (flip.t > t) break;
        on = Boolean(flip.on);
      }
      return on;
    };
  },
});

/**
 * True when each of the first `days` has both things a reader's shift is about: power worth
 * switching on for, and a time when miners left on would leave the town short. In each day,
 * counted against a run without miners and a run with miners always on:
 * at least 2 hours with half the miners' power or more going to waste, at least half an hour with
 * all of it going to waste, and at least half an hour with the town short.
 * @param {ReturnType<typeof createScenario>} scenario
 */
export function hasFullShift(scenario, days = 3) {
  const { minerMw, stepHours, steps } = scenario.params;
  const perDay = Math.round(24 / stepHours);
  if (days * perDay > steps) return false;
  let off = initialState(scenario);
  let on = off;
  for (let day = 0; day < days; day++) {
    const hours = { half: 0, full: 0, short: 0 };
    for (let i = 0; i < perDay; i++) {
      const without = stepDispatch(scenario, off, { minersOn: false });
      const nonstop = stepDispatch(scenario, on, { minersOn: true });
      if (without.result.curtailedMw >= minerMw / 2) hours.half += stepHours;
      if (without.result.curtailedMw >= minerMw) hours.full += stepHours;
      if (nonstop.result.unservedMw > TINY_MW) hours.short += stepHours;
      off = without.state;
      on = nonstop.state;
    }
    // A hair under the limits, because ten minutes is not a round number of hours.
    if (hours.half < 2 - 1e-9 || hours.full < 0.5 - 1e-9 || hours.short < 0.5 - 1e-9) return false;
  }
  return true;
}

/**
 * Every seed from 1 to SHIFT_SEEDS_SEARCHED that has a fault and passes `hasFullShift` with the
 * default sizes. Such weather is rare, so the search was done once and its result is kept here.
 */
export const SHIFT_SEEDS_SEARCHED = 400_000;
export const SHIFT_SEEDS = Object.freeze([
  4583, 7490, 21596, 43425, 60614, 70643, 108935, 125019, 125854, 133298, 163929, 230569, 263815, 385419,
]);

/**
 * Plays a whole period with one strategy.
 * @returns {{ steps: object[], totals: object }}
 */
export function runPeriod(scenario, strategy) {
  let state = initialState(scenario);
  const steps = [];
  while (!isOver(scenario, state)) {
    const minersOn = strategy({ t: state.t, scenario, state, preview: preview(scenario, state) });
    const next = stepDispatch(scenario, state, { minersOn });
    steps.push(next.result);
    state = next.state;
  }
  return { steps, totals: state.totals };
}

/**
 * Where the miners' energy came from, by comparing a run with the same period without miners.
 * The three sources always add up to the miners' energy: power that would have been curtailed,
 * extra gas, and power the town went without. Works part way through a period too, when both
 * totals cover the same blocks.
 * @param {object} baseline totals from a run with no miners
 * @param {object} run totals from the run to judge
 */
export function compareRuns(baseline, run) {
  const fromCurtailmentMwh = baseline.curtailedMwh - run.curtailedMwh;
  const fromGasMwh = run.gasMwh - baseline.gasMwh;
  const fromTownMwh = run.unservedMwh - baseline.unservedMwh;
  return {
    fromCurtailmentMwh,
    fromGasMwh,
    fromTownMwh,
    shareFromCurtailment: run.minerMwh > 0 ? fromCurtailmentMwh / run.minerMwh : null,
  };
}

/**
 * Where the miners' power came from in one block. The three parts add up to what the miners were
 * served in it. Live, pass `preview(scenario, state).off` and the result of playing that block:
 * then no part is ever negative. `steps[t]` of a run with `strategies.never` works too, but its gas
 * plant has a different past, so just after a switch a part can be negative.
 * @param {object} without the block's result with no miners
 * @param {object} withMiners the block's result as played
 * @returns {{ spareMw: number, extraGasMw: number, fromTownMw: number }}
 */
export function minerSources(without, withMiners) {
  return {
    spareMw: without.curtailedMw - withMiners.curtailedMw,
    extraGasMw: withMiners.gasMw - without.gasMw,
    fromTownMw: withMiners.unservedMw - without.unservedMw,
  };
}

/**
 * The seconds after part of the wind fleet trips, as one swing equation for the whole grid.
 * With `minersRespond` the miners switch off when the frequency falls to their trigger; without
 * it they stay on. Returns null when the scenario has no fault. An option that is not a number
 * from zero up is ignored.
 * @param {ReturnType<typeof createScenario>} scenario
 * @param {{ minersRespond?: boolean, minerLoadMw?: number, minerTripDelayS?: number, lossMw?: number }} [options]
 *   minerLoadMw: what the miners draw when the fault comes (default: the full shed);
 *   minerTripDelayS: seconds from trigger to off; lossMw: the size of the fault, at most the
 *   wind being made at the time.
 */
export function runEvent(scenario, { minersRespond = true, minerLoadMw, minerTripDelayS, lossMw: askedLossMw } = {}) {
  if (!scenario.event) return null;
  const p = scenario.params;
  const { block, windBeforeMw } = scenario.event;
  const pick = (value, standard) => (Number.isFinite(value) && value >= 0 ? value : standard);
  const lossMw = Math.min(windBeforeMw, pick(askedLossMw, scenario.event.lossMw));
  const minersMw = pick(minerLoadMw, p.minerMw);
  const minerDelayS = pick(minerTripDelayS, p.minerTripDelayS);
  const f0 = p.nominalHz;
  const demandMw = scenario.demandMw[block];
  const gasBeforeMw = clamp(
    demandMw + minersMw - windBeforeMw - scenario.solarMw[block], p.gasMinMw, p.gasCapacityMw,
  );
  const gasOnlineMw = clamp(p.gasOnlineMw, gasBeforeMw, p.gasCapacityMw);
  const headroomMw = gasOnlineMw - gasBeforeMw;
  const windLeftMw = windBeforeMw - lossMw;
  // The turbines still connected, by rating: the same share as of the output.
  const windLeftRatingMw = windBeforeMw > 0 ? (p.windCapacityMw * windLeftMw) / windBeforeMw : 0;
  const deadband = p.windDeadbandHz / f0;
  const dt = p.eventStepS;
  const count = Math.round(p.eventSeconds / dt);
  const every = Math.max(1, Math.round(p.eventSampleS / dt));

  let df = 0; // frequency deviation, per unit
  let governorMw = 0;
  let windCutMw = 0;
  let townShedMw = 0;
  let minersOffMw = 0;
  let minerTimer = null; // when the trigger was reached, in steps
  const stages = p.uflsHz.map((hz, i) => ({ hz, share: p.uflsShare[i] ?? 0, since: null, done: false }));
  const delaySteps = (seconds) => Math.round(seconds / dt);

  const trace = { timeS: [], hz: [], governorMw: [], minersOffMw: [], townShedMw: [], windCutMw: [] };
  const trips = [];
  let nadirHz = f0;
  let nadirS = 0;
  let peakHz = f0;
  let peakS = 0;

  for (let i = 0; i <= count; i++) {
    const hz = f0 * (1 + df);
    if (hz < nadirHz) {
      nadirHz = hz;
      nadirS = i * dt;
    }
    if (hz > peakHz) {
      peakHz = hz;
      peakS = i * dt;
    }
    // The miners' relay latches: once the trigger is reached the trip follows.
    if (minersRespond && minersMw > 0 && minersOffMw === 0) {
      if (minerTimer === null && hz <= p.minerTripHz) minerTimer = i;
      if (minerTimer !== null && i - minerTimer >= delaySteps(minerDelayS)) {
        minersOffMw = minersMw;
        trips.push({ timeS: i * dt, what: "miners", mw: minersMw });
      }
    }
    // Feeder relays reset if the frequency recovers before their delay is up.
    for (const stage of stages) {
      if (stage.done) continue;
      if (hz > stage.hz) {
        stage.since = null;
        continue;
      }
      stage.since ??= i;
      if (i - stage.since >= delaySteps(p.uflsDelayS)) {
        stage.done = true;
        const mw = stage.share * demandMw;
        townShedMw += mw;
        trips.push({ timeS: i * dt, what: "town", mw });
      }
    }
    if (i % every === 0) {
      trace.timeS.push(i * dt);
      trace.hz.push(hz);
      trace.governorMw.push(governorMw);
      trace.minersOffMw.push(minersOffMw);
      trace.townShedMw.push(townShedMw);
      trace.windCutMw.push(windCutMw);
    }
    const dampingMw = p.loadDamping * (demandMw - townShedMw) * df;
    const imbalanceMw = -lossMw + governorMw - windCutMw + minersOffMw + townShedMw - dampingMw;
    const wantedMw = clamp((-df / p.droop) * gasOnlineMw, p.gasMinMw - gasBeforeMw, headroomMw);
    const wantedCutMw = clamp(((df - deadband) / p.windDroop) * windLeftRatingMw, 0, windLeftMw);
    df += (dt * (imbalanceMw / p.baseMva)) / (2 * p.inertiaS);
    governorMw += (dt * (wantedMw - governorMw)) / p.governorTauS;
    windCutMw += (dt * (wantedCutMw - windCutMw)) / p.windResponseTauS;
  }

  return {
    block,
    minersRespond,
    before: { demandMw, minerMw: minersMw, gasMw: gasBeforeMw, windMw: windBeforeMw, solarMw: scenario.solarMw[block] },
    lossMw,
    minerTripDelayS: minerDelayS,
    trace,
    trips,
    nadirHz,
    nadirS,
    peakHz,
    peakS,
    endHz: trace.hz.at(-1),
    townShedMw,
    initialHzPerS: (-(lossMw / p.baseMva) * f0) / (2 * p.inertiaS),
  };
}

/**
 * The longest the miners can take to switch off, to 0.01 s, with nobody in the town cut off.
 * Found by halving, which is safe because a later trip never helps before the feeders act. Null
 * when there is no fault, or when even an instant trip is too late. When nobody is cut at
 * `maxDelayS` either, it returns `maxDelayS`.
 * @param {ReturnType<typeof createScenario>} scenario
 * @param {{ minerLoadMw?: number, lossMw?: number, maxDelayS?: number }} [options]
 */
export function tippingDelayS(scenario, { minerLoadMw, lossMw, maxDelayS = 5 } = {}) {
  if (!scenario.event) return null;
  const nobodyCut = (minerTripDelayS) =>
    runEvent(scenario, { minerLoadMw, lossMw, minerTripDelayS }).townShedMw === 0;
  const most = Number.isFinite(maxDelayS) && maxDelayS >= 0 ? maxDelayS : 5;
  if (nobodyCut(most)) return most;
  if (!nobodyCut(0)) return null;
  let safe = 0; // hundredths of a second
  let late = Math.ceil(most * 100);
  while (late - safe > 1) {
    const middle = Math.floor((safe + late) / 2);
    if (nobodyCut(middle / 100)) safe = middle;
    else late = middle;
  }
  return safe / 100;
}
