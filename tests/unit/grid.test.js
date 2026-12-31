import test from "node:test";
import assert from "node:assert/strict";
import { createRng, meanReverting } from "../../site/js/lib/grid-rng.js";
import {
  DEFAULTS,
  SHIFT_SEEDS,
  SHIFT_SEEDS_SEARCHED,
  blockTime,
  clearSkyShare,
  compareRuns,
  createScenario,
  demandShapeMw,
  gasSatsPerKwh,
  hasFullShift,
  initialState,
  isOver,
  minerSources,
  preview,
  runEvent,
  runPeriod,
  sinSolarElevation,
  stepDispatch,
  strategies,
  tippingDelayS,
  windPowerShare,
} from "../../site/js/lib/grid.js";

const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
const SURPLUS_ONLY = 35; // a strike between the surplus price (0) and the gas price (70)
const near = (actual, expected, tolerance, message) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message ?? ""} ${actual} is not ${expected} within ${tolerance}`);
const clone = (x) => JSON.parse(JSON.stringify(x));

test("random source: repeatable, in range, and the mean-reverting series keeps its shape", () => {
  const a = createRng(7);
  const b = createRng(7);
  for (let i = 0; i < 1000; i++) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
  }
  assert.notEqual(createRng(7, 0)(), createRng(7, 1)());
  const shape = { count: 200000, mean: 8, sd: 3, tauHours: 15, stepHours: 1 / 6 };
  const xs = meanReverting(createRng(3), shape);
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  const variance = xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length;
  near(mean, 8, 0.4);
  near(Math.sqrt(variance), 3, 0.3);
  let lag = 0;
  for (let i = 0; i + 90 < xs.length; i++) lag += (xs[i] - mean) * (xs[i + 90] - mean);
  near(lag / (xs.length - 90) / variance, Math.exp(-1), 0.08, "correlation after one time constant");
});

test("wind power curve: cut-in, cubic rise, rated, cut-out", () => {
  assert.equal(windPowerShare(-1), 0);
  assert.equal(windPowerShare(2.99), 0);
  assert.equal(windPowerShare(3), 0);
  near(windPowerShare(8), (512 - 27) / (1728 - 27), 1e-12);
  assert.equal(windPowerShare(12), 1);
  assert.equal(windPowerShare(24.99), 1);
  assert.equal(windPowerShare(25), 0);
  assert.equal(windPowerShare(NaN), 0);
  for (let v = 3; v < 12; v += 0.1) assert.ok(windPowerShare(v + 0.1) >= windPowerShare(v));
});

test("sun: height at noon on known days, dark at night, highest at solar noon", () => {
  const RAD = Math.PI / 180;
  near(sinSolarElevation(35, 172, 12), Math.sin((90 - 35 + 23.45) * RAD), 1e-4, "June solstice");
  near(sinSolarElevation(35, 355, 12), Math.sin((90 - 35 - 23.45) * RAD), 1e-4, "December solstice");
  near(sinSolarElevation(0, 81, 12), 1, 1e-4, "equator at the equinox");
  assert.equal(clearSkyShare(-0.2), 0);
  assert.equal(clearSkyShare(0), 0);
  near(clearSkyShare(0.5), 0.549 * Math.exp(-0.118), 1e-12);
  assert.equal(clearSkyShare(1), 1);

  // With no cloud, each day's best blocks are the two either side of noon.
  const clear = createScenario({ seed: 1, cloudMean: 1, cloudSd: 0 });
  for (let day = 0; day < 14; day++) {
    const today = clear.solarMw.slice(day * 144, (day + 1) * 144);
    near(today.indexOf(Math.max(...today)), 71.5, 0.51, "brightest block");
  }
  for (const seed of SEEDS) {
    const { solarMw } = createScenario({ seed });
    solarMw.forEach((mw, t) => {
      const { hour } = blockTime(t);
      if (hour < 5 || hour > 19) assert.equal(mw, 0);
      assert.ok(mw >= 0 && mw <= DEFAULTS.solarCapacityMw * DEFAULTS.solarDerate);
    });
  }
});

test("town demand: two peaks, the evening one higher, and quieter weekends", () => {
  const at = (hour) => demandShapeMw(0, hour);
  assert.ok(at(8) > at(3) && at(8) > at(12.5));
  assert.ok(at(19) > at(8));
  near(demandShapeMw(5, 19), 0.92 * at(19), 1e-9);
  near(demandShapeMw(5, 3), 0.96 * demandShapeMw(1, 3), 1e-9, "halfway into Saturday's quiet");
  near(demandShapeMw(6, 1), 0.92 * demandShapeMw(1, 1), 1e-9);
  near(demandShapeMw(0, 3), 0.96 * demandShapeMw(1, 3), 1e-9, "halfway out of Sunday's");
  near(demandShapeMw(0, 6), demandShapeMw(1, 6), 1e-9);
  // No step anywhere, midnight included.
  for (let day = 0; day < 7; day++) near(demandShapeMw(day, 24), demandShapeMw(day + 1, 0), 1e-9);
});

test("a scenario is plain data, the same for the same seed, and survives bad overrides", () => {
  const a = createScenario({ seed: 5 });
  assert.deepEqual(a, createScenario({ seed: 5 }));
  assert.deepEqual(clone(a), a);
  assert.notDeepEqual(a.windMw, createScenario({ seed: 6 }).windMw);
  assert.equal(a.windMw.length, 2016);
  assert.equal(createScenario({ seed: 5, minerSatsPerKwh: 42 }).params.minerSatsPerKwh, 42);
  assert.deepEqual(createScenario({ seed: 5, minerSatsPerKwh: undefined }), a);
  // The period includes one fault, and the wind series already carries its outage.
  for (const seed of SEEDS) {
    const s = createScenario({ seed });
    assert.ok(s.event);
    assert.equal(s.windMw[s.event.block], s.event.windBeforeMw);
  }
});

test("overrides that would break the model are turned down by name", () => {
  const standard = createScenario({ seed: 5 });
  const bad = {
    inertiaS: 0, baseMva: -1, droop: 0, governorTauS: 0, stepHours: 0, eventStepS: 0, windTauHours: 0,
    demandEveningWidthHours: 0, windSpreadSteps: 1.5, minerMw: NaN, uflsHz: 3, shedMinersFirst: "yes",
    minerSatsPerKwh: -1, latitudeDeg: 200, loadDamping: Infinity,
  };
  const { rejected, ...rest } = createScenario({ seed: 5, ...bad });
  assert.deepEqual([...rejected].sort(), Object.keys(bad).sort());
  const { rejected: none, ...good } = standard;
  assert.deepEqual(none, []);
  assert.deepEqual(rest, good);
  // Values that are fine alone but not together.
  assert.deepEqual(createScenario({ gasMinMw: 200 }).rejected, ["gasMinMw"]);
  assert.deepEqual(createScenario({ windRatedMs: 2 }).rejected, ["windRatedMs"]);
  assert.deepEqual(createScenario({ uflsHz: [59] }).rejected, ["uflsHz"]);
  assert.deepEqual(createScenario({ inertiaS: 0.1, droop: 0.001 }).rejected.sort(), ["droop", "inertiaS"]);
});

test("the fault cannot be seen coming, and surplus-only miners are on when it does", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const s = createScenario({ seed });
    const { block, lossMw, outageSteps, windBeforeMw } = s.event;
    assert.equal(s.windMw[block], windBeforeMw);
    assert.ok(windBeforeMw >= 2 * lossMw);
    const strike = runPeriod(s, strategies.strike(SURPLUS_ONLY));
    assert.equal(strike.steps[block].minerMw, DEFAULTS.minerMw, `seed ${seed}`);
    assert.equal(strike.steps[block].priceKind, "surplus");
    assert.ok(runPeriod(s, strategies.never).steps[block].curtailedMw > DEFAULTS.minerMw);
    const longer = createScenario({ seed, eventOutageSteps: outageSteps + 1 });
    const calm = createScenario({ seed, eventOutageSteps: 0 });
    assert.deepEqual(calm.event.block, block);
    s.windMw.forEach((mw, t) => {
      const out = t > block && t <= block + outageSteps;
      assert.equal(mw, out ? Math.max(0, calm.windMw[t] - lossMw) : calm.windMw[t]);
    });
    assert.equal(longer.windMw[block + outageSteps + 1], Math.max(0, calm.windMw[block + outageSteps + 1] - lossMw));
  }
});

test("when the middle of the period has no moment for the fault, the rest is searched", () => {
  const { event, redraws } = createScenario({ seed: 33 });
  assert.equal(redraws, 0, "found without drawing new weather");
  assert.ok(event.block < 504 || event.block >= 1512);
});

test("weather with no moment for the fault is drawn again", () => {
  const s = createScenario({ seed: 1, windMeanMs: 4, windSdMs: 2 });
  assert.ok(s.redraws > 0);
  assert.deepEqual(s, createScenario({ seed: 1, windMeanMs: 4, windSdMs: 2 }));
  assert.equal(createScenario({ seed: 1 }).redraws, 0);
});

test("every block balances, nothing is negative, and gas keeps its limits", () => {
  // The last strategy flips the miners on a fixed rhythm, as a restless reader might.
  const all = [strategies.never, strategies.always, strategies.strike(SURPLUS_ONLY), strategies.strike(100), ({ t }) => t % 5 < 2];
  for (const seed of SEEDS) {
    const scenario = createScenario({ seed });
    for (const strategy of all) {
      let previous = initialState(scenario).gasMw;
      for (const r of runPeriod(scenario, strategy).steps) {
        near(r.windMw + r.solarMw + r.gasMw + r.unservedMw, r.demandMw + r.minerMw + r.curtailedMw, 1e-9, "balance");
        for (const k of ["windMw", "solarMw", "gasMw", "curtailedMw", "unservedMw", "minerMw", "headroomMw"]) assert.ok(r[k] >= 0, k);
        assert.ok(r.gasMw >= DEFAULTS.gasMinMw && r.gasMw <= DEFAULTS.gasCapacityMw);
        assert.ok(Math.abs(r.gasMw - previous) <= DEFAULTS.gasRampMwPerStep + 1e-9);
        assert.ok(r.curtailedMw <= r.windMw + r.solarMw + 1e-9, "only wind and sun are curtailed");
        assert.ok(r.curtailedMw === 0 || r.unservedMw === 0);
        previous = r.gasMw;
      }
    }
  }
});

test("a gas ramp limit that bites is kept, and shows up as unserved energy", () => {
  const scenario = createScenario({ seed: 1, gasRampMwPerStep: 5 });
  const { steps, totals } = runPeriod(scenario, strategies.never);
  let previous = initialState(scenario).gasMw;
  for (const r of steps) {
    assert.ok(Math.abs(r.gasMw - previous) <= 5 + 1e-9);
    previous = r.gasMw;
  }
  assert.ok(totals.unservedMwh > 0);
});

/** A tiny hand-made scenario: wind, sun and demand given block by block. */
const byHand = (windMw, demandMw, overrides = {}) => {
  const base = createScenario({ seed: 1, steps: windMw.length, minerSatsPerKwh: 100, ...overrides });
  return { ...base, windMw, solarMw: windMw.map(() => 0), demandMw, event: null };
};

test("prices: nothing in surplus, fuel cost on gas, the scarcity value in a shortage", () => {
  const scenario = byHand([80, 0, 0], [90, 118, 130], { gasMinMw: 40 });
  const { steps, totals } = runPeriod(scenario, strategies.always);
  // Surplus: 80 wind + 40 gas - 90 town - 20 miners = 10 left over.
  assert.deepEqual([steps[0].gasMw, steps[0].curtailedMw, steps[0].priceSatsPerKwh, steps[0].priceKind], [40, 10, 0, "surplus"]);
  // Gas may climb 28 MW a block, so 138 is out of reach.
  assert.deepEqual([steps[1].gasMw, steps[1].unservedMw, steps[1].priceSatsPerKwh, steps[1].priceKind], [68, 70, 5000, "penalty"]);
  assert.deepEqual([steps[2].gasMw, steps[2].unservedMw], [96, 54]);
  assert.equal(totals.unservedBlocks, 2);
  near(totals.unservedMwh, 124 / 6, 1e-9);
  near(totals.minerMwh, 10, 1e-9);
  near(totals.minerSats, 10 * 1000 * 100, 1e-6);
  near(totals.minerPowerCostSats, (20 / 6) * 1000 * 10000, 1e-6);
  near(totals.minerPenaltySats, totals.minerPowerCostSats, 1e-6); // the surplus block was free
  near(totals.gasFuelMwhThermal, totals.gasMwh * 2.5, 1e-9);
  assert.equal(gasSatsPerKwh(), 70);
  assert.equal(runPeriod(byHand([0], [100]), strategies.never).steps[0].priceSatsPerKwh, 70);
});

test("the penalty answers to its old name too", () => {
  assert.equal(createScenario().params.scarcitySatsPerKwh, 5000);
  for (const name of ["scarcitySatsPerKwh", "unservedPenaltySatsPerKwh"]) {
    const { params, rejected } = createScenario({ [name]: 900 });
    assert.deepEqual([params.scarcitySatsPerKwh, params.unservedPenaltySatsPerKwh, rejected.length], [900, 900, 0]);
  }
});

test("shedding the miners first: the town goes short only by what is left", () => {
  const wind = [0, 0, 0];
  const town = [100, 115, 147];
  const scenario = byHand(wind, town, { shedMinersFirst: true });
  const { steps, totals } = runPeriod(scenario, strategies.always);
  const row = (r) => [r.gasMw, r.minerMw, r.minerShedMw, r.unservedMw, r.priceSatsPerKwh, r.priceKind];
  assert.deepEqual(row(steps[0]), [120, 20, 0, 0, 70, "gas"]);
  assert.deepEqual(row(steps[1]), [135, 20, 0, 0, 70, "gas"]);
  assert.deepEqual(row(steps[2]), [140, 0, 20, 7, 5000, "penalty"]);
  const part = runPeriod(byHand([0], [130], { shedMinersFirst: true, minerSatsPerKwh: 90 }), strategies.always).steps[0];
  assert.deepEqual(row(part), [140, 10, 10, 0, 90, "minersShed"]);
  near(totals.minerMwh, 40 / 6, 1e-9);
  near(totals.minerShedMwh, 20 / 6, 1e-9);
  near(totals.minerSats, (40 / 6) * 1000 * 100, 1e-6); // unserved miners earn nothing
  // Left to the reader, the miners keep their 20 MW and the town loses all 27.
  assert.equal(runPeriod(byHand(wind, town), strategies.always).steps[2].unservedMw, 27);
});

test("strategies: strike counts the miners' own load, manual replays the flips", () => {
  // 15 MW spare without the miners. With them the last 5 MW would be gas, at 70.
  const scenario = byHand([85], [90]);
  const next = preview(scenario, initialState(scenario));
  assert.deepEqual([next.off.priceSatsPerKwh, next.on.priceSatsPerKwh], [0, 70]);
  assert.equal(runPeriod(scenario, strategies.strike(SURPLUS_ONLY)).totals.minerMwh, 0);
  assert.ok(runPeriod(scenario, strategies.strike(100)).totals.minerMwh > 0);

  const flat = byHand(Array(6).fill(0), Array(6).fill(100));
  const run = runPeriod(flat, strategies.manual([{ t: 4, on: false }, { t: 1, on: true }]));
  assert.deepEqual(run.steps.map((r) => r.minerMw), [0, 20, 20, 20, 0, 0]);
  assert.equal(run.totals.minerSwitches, 2);
  assert.equal(runPeriod(flat, strategies.manual([])).totals.minerMwh, 0);
  // Starting the period with the miners on is not a switch.
  assert.equal(runPeriod(flat, strategies.always).totals.minerSwitches, 0);
  assert.equal(runPeriod(flat, strategies.manual([{ t: 0, on: true }, { t: 3, on: false }])).totals.minerSwitches, 1);
});

test("stepping live gives the same run as playing it whole, and leaves its inputs alone", () => {
  const scenario = createScenario({ seed: 9 });
  const before = clone(scenario);
  const flips = [{ t: 100, on: true }, { t: 700, on: false }, { t: 1200, on: true }];
  const whole = runPeriod(scenario, strategies.manual(flips));
  let state = initialState(scenario);
  while (!isOver(scenario, state)) {
    const kept = clone(state);
    const minersOn = (state.t >= 100 && state.t < 700) || state.t >= 1200;
    const next = stepDispatch(scenario, state, { minersOn });
    assert.deepEqual(state, kept);
    state = clone(next.state); // a saved and reloaded state plays on the same
  }
  assert.deepEqual(state.totals, whole.totals);
  assert.deepEqual(scenario, before);
  assert.deepEqual(stepDispatch(scenario, state, { minersOn: true }), { state, result: null });
  assert.equal(preview(scenario, state), null);
});

test("each block's miner power splits into spare, extra gas and the town's", () => {
  // 85 wind + 20 gas - 90 town leaves 15 spare, and the miners' other 5 are gas. No surplus shows.
  const scenario = byHand([85], [90]);
  const state = initialState(scenario);
  const played = stepDispatch(scenario, state, { minersOn: true }).result;
  assert.equal(played.curtailedMw, 0);
  assert.deepEqual(minerSources(preview(scenario, state).off, played), { spareMw: 15, extraGasMw: 5, fromTownMw: 0 });

  for (const seed of [1, 147]) {
    const real = createScenario({ seed });
    let now = initialState(real);
    while (!isOver(real, now)) {
      const { off } = preview(real, now);
      const next = stepDispatch(real, now, { minersOn: now.t % 5 < 2 });
      const from = minerSources(off, next.result);
      for (const part of Object.values(from)) assert.ok(part >= -1e-9);
      near(from.spareMw + from.extraGasMw + from.fromTownMw, next.result.minerMw, 1e-9);
      now = next.state;
    }
  }
});

test("the lesson holds across seeds, and the miners' energy is always accounted for", () => {
  let shortWithMinersAlwaysOn = 0;
  for (const seed of SEEDS) {
    const scenario = createScenario({ seed });
    const never = runPeriod(scenario, strategies.never).totals;
    const always = runPeriod(scenario, strategies.always).totals;
    const strike = runPeriod(scenario, strategies.strike(SURPLUS_ONLY)).totals;
    const greedy = runPeriod(scenario, strategies.strike(100)).totals;
    const tamed = runPeriod(createScenario({ seed, shedMinersFirst: true }), strategies.always).totals;

    assert.equal(never.unservedMwh, 0, "the grid serves the town on its own");
    assert.equal(never.minerSats, 0);

    // Surplus only: less waste, some sats, no extra gas, no shortage.
    assert.ok(strike.curtailedMwh < never.curtailedMwh);
    assert.ok(strike.minerSats > 0);
    assert.equal(strike.unservedMwh, 0);
    near(strike.gasMwh, never.gasMwh, 1e-6);
    near(compareRuns(never, strike).shareFromCurtailment, 1, 1e-9);

    // A strike above the gas price: still no shortage, but it burns gas for the miners.
    assert.equal(greedy.unservedMwh, 0);
    assert.ok(greedy.gasMwh > never.gasMwh);

    // Always on: the least curtailment of all, paid for in gas and sometimes by the town.
    assert.ok(always.curtailedMwh < strike.curtailedMwh);
    assert.ok(always.gasMwh > never.gasMwh);
    if (always.unservedMwh > 0) shortWithMinersAlwaysOn++;

    // The same miners, cut before the town: no shortage, because it never exceeds their load.
    assert.equal(tamed.unservedMwh, 0);
    near(tamed.minerShedMwh, always.unservedMwh, 1e-6);

    // Among these rules, stopping at the miners' own revenue pays them best.
    const net = (x) => x.minerSats - x.minerPowerCostSats;
    assert.ok(net(greedy) > net(strike) && net(greedy) >= net(always));

    // True by construction, so this checks the bookkeeping and not the physics.
    for (const run of [strike, greedy, always, tamed]) {
      const from = compareRuns(never, run);
      near(from.fromCurtailmentMwh + from.fromGasMwh + from.fromTownMwh, run.minerMwh, 1e-6);
    }
  }
  // Not every seed has a windless evening peak, so this is "most", not "all".
  assert.ok(shortWithMinersAlwaysOn >= 0.8 * SEEDS.length, `${shortWithMinersAlwaysOn} of ${SEEDS.length}`);
  assert.equal(compareRuns({ curtailedMwh: 1, gasMwh: 1, unservedMwh: 0 }, { curtailedMwh: 1, gasMwh: 1, unservedMwh: 0, minerMwh: 0 }).shareFromCurtailment, null);
});

test("miners off cannot mend a shortage the grid has without them", () => {
  // A smaller gas plant leaves the town short on its own.
  const scenario = createScenario({ seed: 1, gasCapacityMw: 100 });
  const never = runPeriod(scenario, strategies.never).totals;
  const strike = runPeriod(scenario, strategies.strike(SURPLUS_ONLY)).totals;
  const always = runPeriod(scenario, strategies.always).totals;
  assert.ok(never.unservedMwh > 0);
  near(strike.unservedMwh, never.unservedMwh, 1e-9);
  assert.ok(always.unservedMwh > never.unservedMwh);
  assert.deepEqual([never, always].map((x) => Math.round(x.unservedMwh)), [506, 1502]);
});

test("swing equation: the first slope is the lost power times f0 over 2H", () => {
  const scenario = createScenario({ seed: 1 });
  const { params: p, event } = scenario;
  const expected = -((event.lossMw / p.baseMva) * p.nominalHz) / (2 * p.inertiaS);
  near(expected, -0.9375, 1e-12);
  // Sampled every integration step, so the first difference is the slope at time zero.
  const fine = createScenario({ seed: 1, eventSampleS: DEFAULTS.eventStepS });
  const run = runEvent(fine, { minersRespond: false });
  near((run.trace.hz[1] - run.trace.hz[0]) / (run.trace.timeS[1] - run.trace.timeS[0]), expected, 1e-9);
  near(run.initialHzPerS, expected, 1e-12);
});

test("swing equation: settles where droop and load damping say it should", () => {
  // A loss small enough that no relay acts.
  const scenario = createScenario({ seed: 1, eventLossMw: 5, eventSeconds: 120 });
  const p = scenario.params;
  const run = runEvent(scenario, { minersRespond: false });
  assert.deepEqual(run.trips, []);
  const stiffnessMw = p.gasOnlineMw / p.droop + p.loadDamping * run.before.demandMw;
  near(run.endHz, p.nominalHz * (1 - 5 / stiffnessMw), 1e-4);

  // The full loss with the miners off leaves 5 MW for the governor, so it ends in the same way.
  const full = createScenario({ seed: 1, eventSeconds: 120, eventLossMw: 25 });
  const eased = runEvent(full);
  const stiffness = 1400 + eased.before.demandMw;
  near(eased.endHz, 60 * (1 - 5 / stiffness), 1e-4);
});

test("miners that respond keep the frequency higher and the town connected", () => {
  for (const seed of SEEDS) {
    const scenario = createScenario({ seed });
    const eased = runEvent(scenario);
    const stiff = runEvent(scenario, { minersRespond: false });
    assert.ok(eased.nadirHz > stiff.nadirHz + 0.2);
    assert.equal(eased.townShedMw, 0);
    assert.ok(stiff.townShedMw > 0);
    assert.ok(stiff.nadirHz < DEFAULTS.uflsHz[0]);
    assert.deepEqual(eased.trips.map((x) => x.what), ["miners"]);
    assert.equal(eased.before.gasMw, DEFAULTS.gasMinMw);
    assert.deepEqual(clone(eased), eased);
    assert.ok(Math.max(...stiff.trace.governorMw) <= DEFAULTS.gasOnlineMw - stiff.before.gasMw);
    // True by construction: the miners' load is constant and gas is at its minimum either way.
    const none = runEvent(scenario, { minerLoadMw: 0 });
    assert.deepEqual(none.trace, stiff.trace);
    assert.equal(none.before.minerMw, 0);
  }
});

test("the time step is fine enough, with the response and without", () => {
  for (const minersRespond of [true, false]) {
    const coarse = runEvent(createScenario({ seed: 1 }), { minersRespond });
    const fine = runEvent(createScenario({ seed: 1, eventStepS: 0.00125 }), { minersRespond });
    near(coarse.nadirHz, fine.nadirHz, 0.005);
    near(coarse.nadirS, fine.nadirS, 0.02);
    near(coarse.endHz, fine.endHz, 0.001);
    assert.deepEqual(coarse.trips.map((x) => x.what), fine.trips.map((x) => x.what));
  }
});

/** An event from numbers given by hand, sampled at every step. No feeder stages unless asked. */
const eventByHand = (overrides, options, { demandMw = 100, windMw = 100 } = {}) => {
  const base = createScenario({ seed: 1, uflsHz: [1], uflsShare: [0], eventSampleS: DEFAULTS.eventStepS, ...overrides });
  assert.deepEqual(base.rejected, []);
  const scenario = {
    ...base, windMw: [windMw], solarMw: [0], demandMw: [demandMw],
    event: { block: 0, lossMw: 25, outageSteps: 0, windBeforeMw: windMw },
  };
  return runEvent(scenario, options);
};

test("event: only the gas running at the time can answer", () => {
  // Gas starts at 20 of 30 MW, so it has 10 to give. Load damping has to find the other 15.
  const run = eventByHand({ gasOnlineMw: 30, droop: 0.01, loadDamping: 1 }, { minersRespond: false });
  assert.ok(Math.max(...run.trace.governorMw) <= 10 + 1e-9);
  near(run.trace.governorMw.at(-1), 10, 1e-6);
  const long = eventByHand({ gasOnlineMw: 30, droop: 0.01, eventSeconds: 300 }, { minersRespond: false });
  near(long.endHz, 60 * (1 - 15 / 100), 0.01);
  // Never more than the plant has, whatever is said to be running.
  const small = eventByHand({ gasCapacityMw: 25, droop: 0.01 }, { minersRespond: false });
  assert.ok(Math.max(...small.trace.governorMw) <= 5 + 1e-9);
});

test("event: a grid with too much power cannot push gas below its minimum", () => {
  // 25 MW lost, 60 MW of miners off: 35 MW too much, and gas already as low as it goes.
  const run = eventByHand({ eventSeconds: 300, windDeadbandHz: 60 }, { minerLoadMw: 60 }, { demandMw: 60 });
  assert.equal(run.before.gasMw, DEFAULTS.gasMinMw);
  assert.ok(Math.min(...run.trace.governorMw) >= -1e-9);
  near(run.endHz, 60 * (1 + 35 / 60), 0.02);
});

test("event: wind turns down when the frequency is high, and only then", () => {
  // The same 35 MW too much. 75 of 100 MW of wind is left, so 75% of the 90 MW rating is.
  const run = eventByHand({ eventSeconds: 300 }, { minerLoadMw: 60 }, { demandMw: 60 });
  const perUnit = 0.036 / 60;
  const slope = (0.75 * 90) / 0.05;
  near(run.endHz, 60 * (1 + (35 + slope * perUnit) / (slope + 60)), 1e-3);
  const free = eventByHand({ eventSeconds: 300, windDeadbandHz: 60 }, { minerLoadMw: 60 }, { demandMw: 60 });
  assert.ok(run.peakHz < free.peakHz);
  assert.equal(Math.max(...free.trace.windCutMw), 0);
  let highest = 60;
  run.trace.windCutMw.forEach((mw, i) => {
    assert.ok(mw >= 0 && mw <= 75);
    if (highest <= 60.036) assert.equal(mw, 0);
    highest = Math.max(highest, run.trace.hz[i]);
  });
  // It can give up no more than it is making: 5 MW here, against 40 too much.
  const calm = eventByHand({ eventSeconds: 300 }, { minerLoadMw: 60, lossMw: 20 }, { demandMw: 60, windMw: 25 });
  near(calm.trace.windCutMw.at(-1), 5, 1e-6);
});

test("event: feeder relays forget a dip that ends inside their delay", () => {
  // A slow governor and no damping make the frequency swing below the stage twice. Each dip is
  // shorter than the delay, but the two together, or the time since the first, are longer.
  const shape = { governorTauS: 20, loadDamping: 0, uflsHz: [59], uflsShare: [0.05] };
  const free = eventByHand({ ...shape, uflsHz: [1] }, { minersRespond: false });
  const dips = [];
  free.trace.hz.forEach((hz, i, all) => {
    if (hz <= 59 && !(all[i - 1] <= 59)) dips.push({ from: i, to: i });
    else if (hz <= 59) dips.at(-1).to = i;
  });
  assert.ok(dips.length >= 2);
  const dt = DEFAULTS.eventStepS;
  const longest = Math.max(...dips.map((d) => (d.to - d.from) * dt));
  const delay = longest + 0.1;
  assert.ok((dips[1].from - dips[0].from) * dt > delay);
  assert.deepEqual(eventByHand({ ...shape, uflsDelayS: delay }, { minersRespond: false }).trips, []);
  assert.equal(eventByHand({ ...shape, uflsDelayS: longest - 0.1 }, { minersRespond: false }).trips.length, 1);
});

test("event: town load that has been cut no longer damps", () => {
  const run = eventByHand(
    { uflsHz: [59.5], uflsShare: [0.2], loadDamping: 10, eventSeconds: 300 }, { minersRespond: false },
  );
  near(run.townShedMw, 20, 1e-12);
  // 5 MW left to find, from 1,400 MW of droop and 10 x 80 MW of damping.
  near(run.endHz, 60 * (1 - 5 / 2200), 1e-6);
});

test("event: relays act exactly their delay after the level is reached", () => {
  const dt = DEFAULTS.eventStepS;
  const crossing = (run, level) => run.trace.timeS[run.trace.hz.findIndex((hz) => hz <= level)];
  const eased = eventByHand({}, {});
  assert.deepEqual(eased.trips.map((x) => [x.what, x.mw]), [["miners", 20]]);
  near(eased.trips[0].timeS, crossing(eased, 59.8) + 0.25, dt / 2);
  // 0.2 Hz at a little under 0.94 Hz a second.
  near(crossing(eased, 59.8), 0.2 / 0.9375, 0.01);
  const stiff = eventByHand({ uflsHz: [59.3], uflsShare: [0.05] }, { minersRespond: false });
  assert.deepEqual(stiff.trips.map((x) => [x.what, x.mw]), [["town", 5]]);
  near(stiff.trips[0].timeS, crossing(stiff, 59.3) + 0.2, dt / 2);
});

test("event: once the miners' relay has started, a recovery does not call it back", () => {
  // Without the miners the frequency climbs back over 59.8 Hz well inside the 10 s delay.
  const options = { lossMw: 4.5, minerTripDelayS: 10 };
  const run = eventByHand({}, options);
  const at = (seconds) => Math.round(seconds / DEFAULTS.eventStepS);
  const first = run.trace.hz.findIndex((hz) => hz <= 59.8);
  assert.ok(run.trace.hz.slice(first, first + at(10)).some((hz) => hz > 59.8));
  assert.ok(run.trace.hz[first + at(10)] > 59.8, "above the trigger when the delay runs out");
  assert.equal(run.trips.length, 1);
  near(run.trips[0].timeS, first * DEFAULTS.eventStepS + 10, 1e-9);
  assert.ok(run.trace.minersOffMw.slice(at(run.trips[0].timeS)).every((mw) => mw === 20));
});

test("event: the lowest point is reported where the trace has it", () => {
  for (const minersRespond of [true, false]) {
    const run = eventByHand({ uflsHz: [59.3], uflsShare: [0.05] }, { minersRespond });
    const lowest = Math.min(...run.trace.hz);
    assert.equal(run.nadirHz, lowest);
    near(run.nadirS, run.trace.timeS[run.trace.hz.indexOf(lowest)], 1e-9);
    assert.ok(run.nadirS > 0.3 && run.nadirS < 3);
    assert.deepEqual([run.peakHz, run.peakS], [60, 0]);
  }
  // Too slow: the town is cut, then the miners go too, and the frequency overshoots.
  const late = eventByHand({ uflsHz: [59.3], uflsShare: [0.1] }, { minerTripDelayS: 2 });
  const highest = Math.max(...late.trace.hz);
  assert.ok(highest > 60.1);
  assert.equal(late.peakHz, highest);
  near(late.peakS, late.trace.timeS[late.trace.hz.indexOf(highest)], 1e-9);
});

test("event options: delay, loss and miner load, for one call only", () => {
  const scenario = createScenario({ seed: 1 });
  const before = clone(scenario);
  const plain = runEvent(scenario);
  assert.deepEqual([plain.minerTripDelayS, plain.lossMw, plain.before.minerMw], [0.25, 25, 20]);
  assert.ok(runEvent(scenario, { minerTripDelayS: 1 }).townShedMw > 0, "too late to save the feeders");
  assert.ok(runEvent(scenario, { lossMw: 40 }).townShedMw > 0, "too big a fault");
  assert.equal(runEvent(scenario, { lossMw: 0 }).nadirHz, 60);
  assert.equal(runEvent(scenario, { lossMw: 1e6 }).lossMw, scenario.event.windBeforeMw);
  assert.equal(runEvent(scenario, { minerLoadMw: 10 }).trips[0].mw, 10);
  assert.deepEqual(runEvent(scenario, { minerTripDelayS: NaN, lossMw: -3, minerLoadMw: "x" }), plain);
  assert.deepEqual(scenario, before);
});

test("the tipping delay is the longest that cuts nobody", () => {
  for (const seed of [1, 2, 3, 147]) {
    const scenario = createScenario({ seed });
    const tip = tippingDelayS(scenario);
    // Every delay up to it is safe and every later one is not.
    for (let i = 0; i <= 150; i++) {
      assert.equal(runEvent(scenario, { minerTripDelayS: i / 100 }).townShedMw === 0, i / 100 <= tip, `${i / 100} s`);
    }
  }
  const scenario = createScenario({ seed: 1 });
  assert.ok(tippingDelayS(scenario, { lossMw: 22 }) > tippingDelayS(scenario));
  assert.equal(tippingDelayS(scenario, { lossMw: 40 }), null, "too big for any response");
  assert.equal(tippingDelayS(scenario, { lossMw: 5 }), 5, "nobody cut either way");
  assert.equal(tippingDelayS(scenario, { maxDelayS: 0.3 }), 0.3);
  assert.equal(tippingDelayS(createScenario({ seed: 1, windCapacityMw: 0 })), null);
});

test("no fault, no event", () => {
  assert.equal(runEvent(createScenario({ seed: 1, windCapacityMw: 0 })), null);
});

test("the worked examples in docs/grid-model.md", () => {
  const expected = {
    1: {
      rows: [[2439, 17880, 0, 0, 0, 0], [1449, 17880, 0, 0, 990, 99], [1178, 23136, 0, 0, 6517, 652], [1178, 23291, 48, 61, 6720, 672]],
      nadirs: [59.525, 58.829], cut: 13.48, tip: 0.57,
    },
    147: {
      rows: [[1869, 17699, 0, 0, 0, 0], [1052, 17699, 0, 0, 817, 82], [639, 22986, 0, 0, 6517, 652], [639, 23135, 54, 61, 6720, 672]],
      nadirs: [59.522, 58.792], cut: 10.6, tip: 0.57,
    },
  };
  for (const [seed, want] of Object.entries(expected)) {
    const scenario = createScenario({ seed: Number(seed) });
    const rows = [strategies.never, strategies.strike(35), strategies.strike(100), strategies.always].map((s) => {
      const x = runPeriod(scenario, s).totals;
      return [x.curtailedMwh, x.gasMwh, x.unservedMwh, x.unservedBlocks, x.minerMwh, x.minerSats / 1e6].map(Math.round);
    });
    assert.deepEqual(rows, want.rows);
    const events = [runEvent(scenario), runEvent(scenario, { minersRespond: false })];
    events.forEach((e, i) => near(e.nadirHz, want.nadirs[i], 0.001));
    assert.equal(events[0].townShedMw, 0);
    near(events[1].townShedMw, want.cut, 0.01);
    assert.equal(tippingDelayS(scenario), want.tip);
  }
});

test("each seed kept for the shift has spare power and a short evening on all three days", () => {
  assert.ok(SHIFT_SEEDS.length > 1 && new Set(SHIFT_SEEDS).size === SHIFT_SEEDS.length);
  for (const seed of SHIFT_SEEDS) {
    assert.ok(seed >= 1 && seed <= SHIFT_SEEDS_SEARCHED);
    const scenario = createScenario({ seed });
    assert.ok(scenario.event, `seed ${seed} has a fault`);
    assert.ok(hasFullShift(scenario), `seed ${seed}`);
    // The same rule again, from whole runs and counted in blocks.
    const never = runPeriod(scenario, strategies.never).steps;
    const always = runPeriod(scenario, strategies.always).steps;
    for (let day = 0; day < 3; day++) {
      const count = (steps, only) => steps.slice(day * 144, (day + 1) * 144).filter(only).length;
      assert.ok(count(never, (b) => b.curtailedMw >= 10) >= 12, `seed ${seed}, day ${day + 1}: spare`);
      assert.ok(count(never, (b) => b.curtailedMw >= 20) >= 3, `seed ${seed}, day ${day + 1}: all spare`);
      assert.ok(count(always, (b) => b.unservedMw > 1e-6) >= 3, `seed ${seed}, day ${day + 1}: short`);
    }
  }
});

test("a shift with a day that has nothing to do is turned down", () => {
  for (const seed of [1, 2, 147]) assert.equal(hasFullShift(createScenario({ seed })), false, String(seed));
  const good = createScenario({ seed: SHIFT_SEEDS[0] });
  assert.equal(hasFullShift({ ...good, demandMw: good.demandMw.map((mw) => mw - 40) }), false, "no shortage");
  assert.equal(hasFullShift({ ...good, windMw: good.windMw.map(() => 0), solarMw: good.solarMw.map(() => 0) }), false);
  assert.equal(hasFullShift(good, 15), false, "longer than the period");
});

test("a strike at the gas price itself runs on spare power only", () => {
  // The price is then exactly the strike, so "below" and "at or below" part ways here.
  for (const seed of SHIFT_SEEDS.slice(0, 4)) {
    const scenario = createScenario({ seed, minerSatsPerKwh: 153 });
    const never = runPeriod(scenario, strategies.never).totals;
    const spare = runPeriod(scenario, strategies.strike(gasSatsPerKwh(scenario.params))).totals;
    assert.ok(spare.minerMwh > 0, `seed ${seed}: the miners run`);
    near(spare.gasMwh, never.gasMwh, 1e-6);
    near(spare.unservedMwh, 0, 1e-9);
  }
});
