import test from "node:test";
import assert from "node:assert/strict";
import { createChain, hashrateForPace, simulatePeriods, stackMarks } from "../../site/js/lib/chain-sim.js";
import { INTERVAL, TARGET_TIMESPAN, nextBits } from "../../site/js/lib/retarget.js";
import { difficultyFromBits } from "../../site/js/lib/target.js";

const bits = 0x1c05a3f4;
const base = hashrateForPace(bits);
const near = (value, want, share) =>
  assert.ok(Math.abs(value / want - 1) < share, `${value} is not within ${share * 100}% of ${want}`);
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

test("constant hashrate holds ten minutes and difficulty stays near its start", () => {
  const { periods, intervals } = simulatePeriods({ bits, seed: 1, periods: 60, hashrate: base });
  near(mean(intervals), 600, 0.01);
  for (const p of periods) near(p.newDifficulty, difficultyFromBits(bits), 0.12);
});

test("waits are exponential: about e^-1 of them run past the mean", () => {
  const { intervals } = simulatePeriods({ bits, seed: 4, periods: 10, hashrate: base });
  near(intervals.filter((x) => x > 600).length / intervals.length, Math.exp(-1), 0.04);
});

test("doubling the hashrate gives a 7 day period, then twice the difficulty and two weeks again", () => {
  const { periods } = simulatePeriods({ bits, seed: 2, periods: 3, hashrate: ({ period }) => (period === 1 ? base : 2 * base) });
  near(periods[0].actualSeconds, 14 * 86400, 0.08);
  near(periods[1].actualSeconds, 7 * 86400, 0.08);
  near(periods[1].ratio, 2, 0.08);
  near(periods[2].actualSeconds, 14 * 86400, 0.08);
});

test("a tenfold jump is held to four times, so it takes two periods to absorb", () => {
  const { periods } = simulatePeriods({ bits, seed: 3, periods: 3, hashrate: 10 * base });
  assert.equal(periods[0].limited, true);
  near(periods[0].ratio, 4, 0.001);
  assert.equal(periods[1].limited, false);
  near(periods[1].ratio, 2.5, 0.08);
  near(periods[2].averageInterval, 600, 0.08);
});

test("the same seed gives the same chain", () => {
  const run = (seed) => simulatePeriods({ bits, seed, periods: 2, hashrate: base });
  assert.deepEqual(run(9), run(9));
  assert.notDeepEqual(run(9).intervals, run(10).intervals);
});

test("each period starts at the bits the rule gives, from whole-second times", () => {
  const { periods } = simulatePeriods({ bits, seed: 5, periods: 3, hashrate: base });
  assert.deepEqual(periods.map((p) => p.index), [1, 2, 3]);
  for (let i = 0; i < 3; i++) {
    assert.ok(Number.isInteger(periods[i].actualSeconds));
    assert.equal(periods[i].newBits, nextBits(periods[i].oldBits, 0, periods[i].actualSeconds));
    if (i) assert.equal(periods[i].oldBits, periods[i - 1].newBits);
  }
});

test("feeding time in small steps gives the same chain as running straight through", () => {
  const period = createChain({ bits, seed: 6 }).finishPeriod(base);
  const slow = createChain({ bits, seed: 6 });
  let result = null;
  while (!result) {
    result = slow.advance(3000, base);
    const { found, elapsed } = slow.state;
    assert.ok(found < INTERVAL && elapsed >= 0);
  }
  assert.ok(Math.abs(result.actualSeconds - period.actualSeconds) <= 1);
  assert.equal(slow.state.found, 0);
  assert.equal(slow.state.index, 2);
});

test("a hashrate change half way through a block scales only the work that is left", () => {
  const a = createChain({ bits, seed: 11 });
  const b = createChain({ bits, seed: 11 });
  a.step(base);
  const wait = a.state.clock;
  assert.equal(b.advance(wait / 2, base), null);
  assert.equal(b.state.found, 0);
  b.step(2 * base);
  near(b.state.clock, wait * 0.75, 1e-9);
});

test("a period is timed from its own first block to its last, not from the period before", () => {
  const { periods, arrivals } = simulatePeriods({ bits, seed: 12, periods: 4, hashrate: base / 2 });
  periods.forEach((period, i) => {
    const mine = arrivals.slice(i * INTERVAL, (i + 1) * INTERVAL);
    const start = i ? arrivals[i * INTERVAL - 1] : 0;
    assert.equal(period.actualSeconds, Math.floor(mine[INTERVAL - 1]) - Math.floor(mine[0]));
    assert.equal(period.span, mine[INTERVAL - 1] - start);
    assert.equal(period.onTime, mine.filter((t) => t - start <= TARGET_TIMESPAN).length);
  });
  near(periods[0].onTime, INTERVAL / 2, 0.1);
});

test("landings are when each block of the period arrived, and start again with the next one", () => {
  const { periods, arrivals } = simulatePeriods({ bits, seed: 6, periods: 2, hashrate: base });
  assert.equal(periods[0].landings.length, INTERVAL);
  assert.deepEqual(periods[0].landings, arrivals.slice(0, INTERVAL));
  assert.equal(periods[1].landings.length, INTERVAL);
  for (const p of periods) {
    assert.equal(p.landings.at(-1), p.span);
    assert.equal(p.landings.filter((t) => t <= TARGET_TIMESPAN).length, p.onTime);
  }
  const chain = createChain({ bits, seed: 6 });
  chain.advance(86400, base);
  assert.deepEqual(chain.state.landings, periods[0].landings.slice(0, chain.state.found));
});

test("marks stack by the day they landed: ten minutes a block is fourteen days of six marks", () => {
  const exact = Array.from({ length: INTERVAL }, (_, i) => (i + 1) * 600);
  assert.deepEqual(stackMarks(exact, 24, 86400), Array(14).fill(6));
  assert.deepEqual(stackMarks(exact, 24, 2 * 86400), Array(7).fill(12));
  assert.deepEqual(stackMarks(exact.map((t) => t / 2), 24, 86400), Array(7).fill(12));
  assert.deepEqual(stackMarks(exact.map((t) => t * 2), 24, 86400), Array(28).fill(3));
  assert.deepEqual(stackMarks([5, 25, 26, 31, 90], 2, 10), [0, 0, 1, 1], "a mark waits for its last block");
  assert.deepEqual(stackMarks([], 24, 86400), []);
});
