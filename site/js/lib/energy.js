// From difficulty to hashes, watts, joules and sats. Pure functions, no DOM, SI units inside:
// hashes per second (H/s), watts (W), joules (J). Tested in tests/unit/energy.test.js.
//
// One convention runs through this file: a block takes difficulty * 2^32 hashes on average.
// The exact average is 2^256 / (target + 1), `expectedHashes` in target.js. It is larger by the
// same factor at every difficulty, 65536 / 65535, or about 0.0015%, because difficulty 1 is the
// target 0xffff * 2^208 and not 2^224. No figure on the page is precise enough to show the gap.

/** Hashes per block, on average, for each unit of difficulty: 2^32. */
export const HASHES_PER_DIFFICULTY = 2 ** 32;

/** Seconds Bitcoin aims to leave between blocks. Bitcoin Core: nPowTargetSpacing = 10 * 60. */
export const BLOCK_SECONDS = 600;

/** Joules in one kilowatt-hour: 1,000 W for 3,600 s. Exact. */
export const JOULES_PER_KWH = 3.6e6;

/** Hashes in one terahash. */
export const HASHES_PER_TERAHASH = 1e12;

/** Blocks between halvings. Bitcoin Core: nSubsidyHalvingInterval = 210000. */
export const HALVING_INTERVAL = 210_000;

/** Sats in one bitcoin. Bitcoin Core: COIN = 100000000. */
export const SATS_PER_BTC = 100_000_000;

/**
 * Hashes needed to find one block, on average.
 * @param {number} difficulty No unit.
 * @returns {number} Hashes.
 */
export function hashesPerBlock(difficulty) {
  return difficulty * HASHES_PER_DIFFICULTY;
}

/**
 * The hash rate at which blocks arrive every ten minutes, on average, at this difficulty.
 * @param {number} difficulty No unit.
 * @returns {number} Hashes per second (H/s): difficulty * 2^32 / 600.
 */
export function hashrateFromDifficulty(difficulty) {
  return hashesPerBlock(difficulty) / BLOCK_SECONDS;
}

/**
 * Power drawn at a hash rate. TH/s times J/TH is J/s, which is W.
 * @param {number} hashrate Hashes per second (H/s).
 * @param {number} joulesPerTerahash Joules per terahash (J/TH), the same thing as W per TH/s.
 * @returns {number} Watts (W).
 */
export function powerFromHashrate(hashrate, joulesPerTerahash) {
  return (hashrate / HASHES_PER_TERAHASH) * joulesPerTerahash;
}

/**
 * Energy used in one ten-minute block interval.
 * @param {number} powerWatts Watts (W).
 * @returns {number} Joules (J): watts * 600 seconds.
 */
export function energyPerBlock(powerWatts) {
  return powerWatts * BLOCK_SECONDS;
}

/**
 * Joules to kilowatt-hours.
 * @param {number} joules Joules (J).
 * @returns {number} Kilowatt-hours (kWh).
 */
export function joulesToKwh(joules) {
  return joules / JOULES_PER_KWH;
}

/**
 * New bitcoin a block may create, as Bitcoin Core's GetBlockSubsidy (src/validation.cpp):
 * 50 BTC in sats, shifted right once per 210,000 blocks, and zero from the 64th halving.
 * @param {number} height Block height.
 * @returns {number} Sats. Fees are not included.
 */
export function subsidySats(height) {
  const halvings = Math.floor(height / HALVING_INTERVAL);
  if (halvings >= 64) return 0;
  return Number(BigInt(50 * SATS_PER_BTC) >> BigInt(halvings));
}

/**
 * What a miner earns on average for one kWh of electricity, before any other cost.
 * Hashes per kWh = 3.6e6 J / (J/TH / 1e12). Expected blocks = hashes / (difficulty * 2^32).
 * @param {object} input
 * @param {number} input.difficulty No unit.
 * @param {number} input.joulesPerTerahash Joules per terahash (J/TH).
 * @param {number} input.blockRewardSats Sats paid per block.
 * @returns {number} Sats per kilowatt-hour (sats/kWh).
 */
export function satsPerKwh({ difficulty, joulesPerTerahash, blockRewardSats }) {
  const hashesPerKwh = JOULES_PER_KWH / (joulesPerTerahash / HASHES_PER_TERAHASH);
  const expectedBlocks = hashesPerKwh / hashesPerBlock(difficulty);
  return expectedBlocks * blockRewardSats;
}

/**
 * How many hashes one joule buys. One joule is one watt for one second.
 * @param {number} joulesPerTerahash Joules per terahash (J/TH).
 * @returns {number} Hashes per joule: 10^12 / J/TH.
 */
export function triesPerJoule(joulesPerTerahash) {
  return HASHES_PER_TERAHASH / joulesPerTerahash;
}

/**
 * How long a steady supply of power takes to find one block, on average.
 * @param {number} watts Watts (W).
 * @param {object} input
 * @param {number} input.difficulty No unit.
 * @param {number} input.joulesPerTerahash Joules per terahash (J/TH).
 * @returns {number} Seconds: hashes per block / (watts * hashes per joule).
 */
export function secondsPerBlockAt(watts, { difficulty, joulesPerTerahash }) {
  return hashesPerBlock(difficulty) / (watts * triesPerJoule(joulesPerTerahash));
}
