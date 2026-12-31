// The attacker's race from section 11 of the Bitcoin whitepaper. Pure functions, no DOM.
// Tested against the paper's own tables in tests/unit/race.test.js.
//
// q is the attacker's share of all mining power and p = 1 - q is everyone else's.

import { poisson } from "./rng.js";

/** The chance of ever drawing level from `behind` blocks behind. */
export function catchUpChance(q, behind) {
  if (behind <= 0) return 1;
  const p = 1 - q;
  return q >= p ? 1 : (q / p) ** behind;
}

/** The chance of exactly 0, 1, ... `last` events when `mean` are expected. */
function poissonChances(mean, last) {
  const out = [Math.exp(-mean)];
  for (let k = 1; k <= last; k++) out.push((out[k - 1] * mean) / k);
  return out;
}

/**
 * The paper's chance that an attacker rewrites a payment buried under z blocks.
 *
 * The paper writes it as 1 - sum(k = 0..z) of poisson(k) * (1 - (q/p)^(z-k)), with a mean of
 * z * q / p. This is the same sum turned round, the chance of each way to win added up, because
 * taking a number near 1 away from 1 loses all the digits of a very small answer.
 */
export function attackerSuccess(q, z) {
  const p = 1 - q;
  if (q >= p || z <= 0) return 1;
  if (q <= 0) return 0;
  const mean = (z * q) / p;
  // Far enough past the mean that what is left out is below the last digit of the sum.
  const last = z + 60 + Math.ceil(12 * Math.sqrt(mean));
  const chances = poissonChances(mean, last);
  let total = 0;
  for (let k = last; k >= 0; k--) total += chances[k] * catchUpChance(q, z - k);
  return Math.min(1, total);
}

/**
 * The same race without the paper's shortcut. The paper lets the honest blocks take exactly
 * their average time while the merchant waits. Here every block is a fresh draw, so the
 * attacker's count follows a negative binomial distribution. Rosenfeld (arXiv:1402.2009) writes
 * it as 1 - sum(k = 0..z) of C(k+z-1, k) * (p^z q^k - p^k q^z). This is that sum turned round, for
 * the same reason as above. It can be above or below the paper's figure.
 */
export function attackerSuccessExact(q, z) {
  const p = 1 - q;
  if (q >= p || z <= 0) return 1;
  if (q <= 0) return 0;
  // Chance the attacker has k blocks when the honest chain reaches z: C(k+z-1, k) p^z q^k.
  let chance = p ** z;
  let total = 0;
  for (let k = 0; k <= z || chance > total * 1e-17; k++) {
    total += chance * catchUpChance(q, z - k);
    chance = (chance * q * (z + k)) / (k + 1);
  }
  return Math.min(1, total);
}

/**
 * How likely each closest gap is, on the paper's terms, if no race were ever called off.
 *
 * To get within g blocks from `behind` blocks behind is to make up behind - g of them, so the
 * chance of getting within g is attackerSuccess with the finish moved: sum(k) of poisson(k) *
 * (q/p)^max(0, z-k-g). The chance that g was the closest is that, less the chance of within g - 1.
 * @returns {number[]} [0] caught up, [1] got to one block behind, up to [z] never closer than z.
 */
export function closestGapChances(q, z) {
  const chances = Array(z + 1).fill(0);
  const p = 1 - q;
  if (q >= p || z <= 0) {
    chances[0] = 1;
    return chances;
  }
  const mean = (z * q) / p;
  const heads = poissonChances(mean, z + 60 + Math.ceil(12 * Math.sqrt(mean)));
  let nearer = 0;
  for (let g = 0; g <= z; g++) {
    const within = heads.reduce((sum, chance, k) => sum + chance * catchUpChance(q, z - k - g), 0);
    chances[g] = within - nearer;
    nearer = within;
  }
  return chances;
}

/** The smallest z that brings the paper's chance below `limit`. Infinity from half the power up. */
export function confirmationsFor(q, limit) {
  if (q >= 0.5) return Infinity;
  let z = 0;
  while (attackerSuccess(q, z) >= limit) z++;
  return z;
}

/** A race is called lost once the chance of catching up drops below this. */
export const GIVE_UP = 1e-6;

/** A race this long is counted by what is certain (from half the power up) instead of played on. */
const MAX_BLOCKS = 200_000;

/**
 * One race, on the paper's terms. While the honest chain adds z blocks the attacker finds a
 * Poisson number of them. After that each new block is the attacker's with chance q.
 * @param {() => number} rng
 * @param {number} q
 * @param {number} z
 * @param {number[]} [record] Filled with every block after the wait: 1 attacker, 0 everyone else.
 * @returns {{ won: boolean, headStart: number, closest: number, behind: number }}
 *   `headStart` is the attacker's blocks during the wait. `closest` is the fewest blocks the
 *   attacker was behind from the end of the wait to the end of play, from z down to 0, which is a
 *   win. `behind` is how far behind the attacker was when play ended.
 */
export function runRace(rng, q, z, record) {
  const headStart = poisson(rng, (z * q) / (1 - q));
  let behind = z - headStart;
  let closest = behind;
  const giveUpAt = q < 0.5 ? Math.log(GIVE_UP) / Math.log(q / (1 - q)) : Infinity;
  for (let n = 0; behind > 0 && behind <= giveUpAt; n++) {
    if (n === MAX_BLOCKS) return { won: q >= 0.5, headStart, closest: q >= 0.5 ? 0 : closest, behind };
    const attacker = rng() < q;
    record?.push(attacker ? 1 : 0);
    behind += attacker ? -1 : 1;
    if (behind < closest) closest = behind;
  }
  return { won: behind <= 0, headStart, closest: Math.max(0, closest), behind: Math.max(0, behind) };
}

/**
 * How many more blocks an attacker below half the power would ever make up on the honest chain,
 * from any moment on. The chance of d or more is (q/p)^d, so one even draw settles it.
 */
function gainStillToCome(rng, q) {
  return Math.floor(Math.log(1 - rng()) / Math.log(q / (1 - q)));
}

/**
 * How close the attacker got in each of `runs` races.
 *
 * A race is called off once a win is out of reach, but an attacker who played on could still have
 * got a little closer than before. That last gain is drawn, not left out, or the count would lean
 * towards "far". It never turns a loss into a win.
 * @param {() => number} rng Plays the races, so the wins are those of countWins.
 * @param {() => number} later A second generator, for what a race called off had still to come.
 * @returns {number[]} Races by closest gap: [0] caught up, [1] got to one block behind, up to [z].
 */
export function countClosest(rng, later, q, z, runs) {
  const counts = Array(z + 1).fill(0);
  for (let i = 0; i < runs; i++) {
    const { won, closest, behind } = runRace(rng, q, z);
    counts[won ? 0 : Math.min(closest, Math.max(1, behind - gainStillToCome(later, q)))]++;
  }
  return counts;
}

/** How many of `runs` races the attacker wins. */
export function countWins(rng, q, z, runs) {
  let wins = 0;
  for (let i = 0; i < runs; i++) if (runRace(rng, q, z).won) wins++;
  return wins;
}
