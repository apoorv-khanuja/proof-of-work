// The difficulty retarget. Pure functions, no DOM.
// Follows Bitcoin Core: GetNextWorkRequired, CalculateNextWorkRequired and
// PermittedDifficultyTransition (src/pow.cpp), mainnet rules. Tested in tests/unit/retarget.test.js.

import { POW_LIMIT, bitsToTarget, difficultyFromBits, targetToBits } from "./target.js";

/** The time one block should take, in seconds: ten minutes. */
export const TARGET_SPACING = 600;

/** The time one period should take, in seconds: two weeks. */
export const TARGET_TIMESPAN = 1_209_600;

/** Blocks in a period. */
export const INTERVAL = TARGET_TIMESPAN / TARGET_SPACING;

const MIN_TIMESPAN = TARGET_TIMESPAN / 4;
const MAX_TIMESPAN = TARGET_TIMESPAN * 4;

/** True when the block at this height is the first of a period, the only place bits may change. */
export function isRetargetHeight(height) {
  return height % INTERVAL === 0;
}

/**
 * The height whose time starts the measurement, given the last block of a period. It is the
 * first block of that same period, 2,015 blocks back. So the window holds 2,016 blocks but only
 * the 2,015 gaps between them, while the rule divides by the time meant for 2,016. This is
 * Bitcoin's well known off-by-one, and it is part of the consensus rules.
 */
export function windowStartHeight(lastHeight) {
  return lastHeight - (INTERVAL - 1);
}

/** The measured time, held between a quarter of two weeks and four times two weeks. */
export function clampTimespan(actualSeconds) {
  return Math.min(MAX_TIMESPAN, Math.max(MIN_TIMESPAN, actualSeconds));
}

/** The old target scaled by a timespan, capped at the easiest target Bitcoin allows. */
function scaleBits(bits, timespan) {
  const scaled = (bitsToTarget(bits) * BigInt(timespan)) / BigInt(TARGET_TIMESPAN);
  return targetToBits(scaled > POW_LIMIT ? POW_LIMIT : scaled);
}

/**
 * The compact target for the next period.
 * @param {number} bits The compact target of the period that just ended.
 * @param {number} firstTime Timestamp of the period's first block, whole seconds.
 * @param {number} lastTime Timestamp of the period's last block, whole seconds.
 * @returns {number}
 */
export function nextBits(bits, firstTime, lastTime) {
  return scaleBits(bits, clampTimespan(lastTime - firstTime));
}

/** Whether a block at `height` may carry `newBits` after a block with `oldBits`. */
export function permittedTransition(height, oldBits, newBits) {
  if (!isRetargetHeight(height)) return oldBits === newBits;
  const observed = bitsToTarget(newBits);
  return (
    observed <= bitsToTarget(scaleBits(oldBits, MAX_TIMESPAN)) &&
    observed >= bitsToTarget(scaleBits(oldBits, MIN_TIMESPAN))
  );
}

/**
 * One retarget, in numbers a page can print.
 * @returns {{
 *   actualSeconds: number, clampedSeconds: number, limited: boolean, averageInterval: number,
 *   oldBits: number, newBits: number, oldDifficulty: number, newDifficulty: number, ratio: number,
 * }}
 *   `ratio` is new difficulty over old. `averageInterval` is over the 2,015 measured gaps.
 */
export function explainRetarget(bits, firstTime, lastTime) {
  const actualSeconds = lastTime - firstTime;
  const clampedSeconds = clampTimespan(actualSeconds);
  const newBits = nextBits(bits, firstTime, lastTime);
  const oldDifficulty = difficultyFromBits(bits);
  const newDifficulty = difficultyFromBits(newBits);
  return {
    actualSeconds,
    clampedSeconds,
    limited: actualSeconds !== clampedSeconds,
    averageInterval: actualSeconds / (INTERVAL - 1),
    oldBits: bits,
    newBits,
    oldDifficulty,
    newDifficulty,
    ratio: newDifficulty / oldDifficulty,
  };
}

/** A stretch of time to the nearest hour: 1286060 -> "14 days 21 hours". */
export function formatDaysHours(seconds) {
  const hours = Math.max(0, Math.round(seconds / 3600));
  const unit = (n, name) => `${n} ${name}${n === 1 ? "" : "s"}`;
  const days = Math.floor(hours / 24);
  if (days === 0) return unit(hours, "hour");
  return hours % 24 === 0 ? unit(days, "day") : `${unit(days, "day")} ${unit(hours % 24, "hour")}`;
}
