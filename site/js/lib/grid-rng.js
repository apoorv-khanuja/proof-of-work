// A tiny seeded random source for the grid model. Pure state in, numbers out, no Math.random.
// The generator is mulberry32: 32 bits of state, good enough for weather in a game, never for
// keys. Tested in tests/unit/grid.test.js.

/**
 * A repeatable source of numbers from 0 up to (not including) 1.
 * @param {number} seed any number; only its lowest 32 bits as an integer are used
 * @param {number} [stream] picks an independent sequence for the same seed
 * @returns {() => number}
 */
export function createRng(seed, stream = 0) {
  let state = (seed ^ Math.imul(stream + 1, 0x9e3779b9)) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 15), z | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
}

/** One draw from the standard normal distribution (Box-Muller). */
export function normal(rng) {
  const radius = Math.sqrt(-2 * Math.log(1 - rng()));
  return radius * Math.cos(2 * Math.PI * rng());
}

/**
 * A mean-reverting (Ornstein-Uhlenbeck) series, stepped with its exact discrete form and
 * started from its long-run distribution.
 * @param {() => number} rng
 * @param {{ count: number, mean: number, sd: number, tauHours: number, stepHours: number }} shape
 * @returns {number[]}
 */
export function meanReverting(rng, { count, mean, sd, tauHours, stepHours }) {
  const keep = Math.exp(-stepHours / tauHours);
  const kick = sd * Math.sqrt(1 - keep * keep);
  const out = [];
  let x = mean + sd * normal(rng);
  for (let i = 0; i < count; i++) {
    out.push(x);
    x = mean + keep * (x - mean) + kick * normal(rng);
  }
  return out;
}
