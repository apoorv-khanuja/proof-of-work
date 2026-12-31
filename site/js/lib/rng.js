// Seeded random numbers for the simulations. Pure functions, no DOM. Tested in tests/unit/rng.test.js.
// Good for showing how chance behaves. Never for keys or anything secret.

/**
 * The mulberry32 generator: the same seed always gives the same sequence.
 * @param {number} seed Any 32-bit integer.
 * @returns {() => number} Each call gives the next number, at least 0 and below 1.
 */
export function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** An exponential waiting time with the given mean. */
export function exponential(rng, mean) {
  return -mean * Math.log(1 - rng());
}

/** How many events land in a stretch that expects `mean` of them (a Poisson count). */
export function poisson(rng, mean) {
  let count = 0;
  for (let t = exponential(rng, 1); t < mean; t += exponential(rng, 1)) count++;
  return count;
}
