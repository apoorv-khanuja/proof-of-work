// A chain of simulated blocks under Bitcoin's real retarget rule. Pure logic, no DOM.
// Tested in tests/unit/chain-sim.test.js.
//
// Finding a block is a Poisson process: at H hashes per second and target T the wait for the
// next one is exponential with mean expectedHashes(T) / H. Each block's timestamp is its true
// arrival time cut to a whole second. Real miners' clocks are less tidy.
//
// At constant hashrate the average wait settles near 600.6 s, not 600. The next period's mean
// wait is 1,209,600 s over G, where G is the sum of 2,015 unit exponential waits, and the mean of
// 1 / G is 1 / 2014. Half of that tenth of a percent is the missing gap, half is the randomness.

import { createRng, exponential } from "./rng.js";
import { INTERVAL, TARGET_SPACING, TARGET_TIMESPAN, explainRetarget } from "./retarget.js";
import { bitsToTarget, expectedHashes } from "./target.js";

/** The hashrate that finds blocks at this target every ten minutes on average. */
export function hashrateForPace(bits) {
  return Number(expectedHashes(bitsToTarget(bits))) / TARGET_SPACING;
}

/**
 * @typedef {ReturnType<typeof explainRetarget> & { index: number, span: number, onTime: number, landings: number[] }} Period
 *   One finished period and the adjustment that ended it. `index` counts from 1. `span` is the
 *   whole wait for its 2,016 blocks, from the end of the period before, and `onTime` is how many
 *   of them landed within two weeks. `landings` is when each one landed, in seconds from the end
 *   of the period before.
 */

/**
 * A chain that starts at the first block of a period and grows as time is fed to it.
 * @param {{ bits: number, seed: number }} options
 */
export function createChain({ bits: startBits, seed }) {
  const rng = createRng(seed);
  let bits = startBits;
  let mean = Number(expectedHashes(bitsToTarget(bits)));
  let clock = 0;
  let found = 0; // blocks in the current period
  let onTime = 0; // how many of those landed within two weeks
  let landings = []; // when each of those landed, counted from the end of the period before
  let index = 1;
  let periodStart = 0;
  let firstTime = 0;
  let lastTime = 0;
  // Hashes still to do before the next block. Drawing the work, not the wait, means the
  // hashrate can change half way through a block and the odds stay right.
  let hashesLeft = exponential(rng, mean);

  /** Lands the next block. Returns the finished period when it was the last one of it. */
  const step = (hashrate) => {
    clock += hashesLeft / hashrate;
    lastTime = Math.floor(clock);
    if (found === 0) firstTime = lastTime;
    found++;
    landings.push(clock - periodStart);
    if (clock - periodStart <= TARGET_TIMESPAN) onTime++;
    let period = null;
    if (found === INTERVAL) {
      period = { index, span: clock - periodStart, onTime, landings, ...explainRetarget(bits, firstTime, lastTime) };
      bits = period.newBits;
      mean = Number(expectedHashes(bitsToTarget(bits)));
      found = 0;
      onTime = 0;
      landings = [];
      index++;
      periodStart = clock;
    }
    hashesLeft = exponential(rng, mean);
    return period;
  };

  return {
    step,
    /**
     * Lets time pass. Stops early at the end of a period, so the caller can show it.
     * @returns {Period | null}
     */
    advance(seconds, hashrate) {
      let left = seconds;
      while (hashesLeft / hashrate <= left) {
        left -= hashesLeft / hashrate;
        const period = step(hashrate);
        if (period) return period;
      }
      clock += left;
      hashesLeft -= left * hashrate;
      return null;
    },
    /** Runs to the end of the current period. @returns {Period} */
    finishPeriod(hashrate) {
      for (;;) {
        const period = step(hashrate);
        if (period) return period;
      }
    },
    /** Where the chain is now. */
    get state() {
      return {
        index,
        bits,
        found,
        onTime,
        landings,
        clock,
        elapsed: clock - periodStart,
        /** Average gap so far this period, or null before there is one to measure. */
        averageInterval: found > 1 ? (lastTime - firstTime) / (found - 1) : null,
      };
    },
  };
}

/**
 * Runs whole periods in one go.
 * @param {{ bits: number, seed: number, periods: number, hashrate: number | ((at: { period: number, block: number, time: number }) => number) }} options
 *   A hashrate function is asked once per block, with the period (from 1), the block within it
 *   (from 0) and the time so far.
 * @returns {{ periods: Period[], intervals: number[], arrivals: number[] }}
 *   The wait for every block, and the moment each one arrived.
 */
export function simulatePeriods({ bits, seed, periods, hashrate }) {
  const chain = createChain({ bits, seed });
  const rate = typeof hashrate === "function" ? hashrate : () => hashrate;
  const out = [];
  const intervals = [];
  const arrivals = [];
  while (out.length < periods) {
    const { index, found, clock } = chain.state;
    const period = chain.step(rate({ period: index, block: found, time: clock }));
    arrivals.push(chain.state.clock);
    intervals.push(chain.state.clock - clock);
    if (period) out.push(period);
  }
  return { periods: out, intervals, arrivals };
}

/**
 * Stacks blocks by when they landed, a few blocks to a mark. A mark goes where its last block
 * landed, and a block that lands exactly as a column ends belongs to that column.
 * @param {number[]} landings Seconds from the start, in order.
 * @param {number} perMark How many blocks one mark stands for.
 * @param {number} columnSeconds How much time one column covers.
 * @returns {number[]} Marks in each column, up to the last one that has any.
 */
export function stackMarks(landings, perMark, columnSeconds) {
  const columns = [];
  for (let i = perMark - 1; i < landings.length; i += perMark) {
    const at = Math.max(0, Math.ceil(landings[i] / columnSeconds) - 1);
    while (columns.length <= at) columns.push(0);
    columns[at]++;
  }
  return columns;
}
