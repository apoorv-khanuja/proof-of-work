import test from "node:test";
import assert from "node:assert/strict";
import {
  energyPerBlock,
  hashesPerBlock,
  hashrateFromDifficulty,
  joulesToKwh,
  powerFromHashrate,
  satsPerKwh,
  secondsPerBlockAt,
  subsidySats,
  triesPerJoule,
} from "../../site/js/lib/energy.js";
import { bitsToTarget, difficultyFromBits, expectedHashes } from "../../site/js/lib/target.js";

/** Equal to within a part in a trillion, the room floating point needs. */
const close = (actual, expected, tolerance = 1e-12) =>
  assert.ok(Math.abs(actual / expected - 1) <= tolerance, `${actual} is not close to ${expected}`);

test("difficulty 1 is 2^32 hashes per block and about 7.158 MH/s", () => {
  assert.equal(hashesPerBlock(1), 4_294_967_296);
  close(hashrateFromDifficulty(1), 7_158_278.826666667);
});

test("difficulty * 2^32 sits 1 part in 65,536 below the exact average, at any difficulty", () => {
  // expectedHashes is Bitcoin Core's block proof arithmetic, 2^256 / (target + 1).
  assert.equal(expectedHashes(bitsToTarget(0x1d00ffff)), 4_295_032_833n);
  // Block 0's bits, then two smaller targets.
  for (const bits of [0x1d00ffff, 0x1b0404cb, 0x170238da]) {
    const exact = Number(expectedHashes(bitsToTarget(bits)));
    close(exact / hashesPerBlock(difficultyFromBits(bits)), 65536 / 65535, 1e-9);
  }
});

test("power: 1 TH/s at 1 J/TH is 1 W, and a published machine gives its published watts", () => {
  assert.equal(powerFromHashrate(1e12, 1), 1);
  // Antminer S21 XP as Bitmain states it: 270 TH/s, 13.5 J/TH, 3645 W.
  close(powerFromHashrate(270e12, 13.5), 3645);
});

test("energy: 1 kW for one block is 600,000 J, and six blocks of it are 1 kWh", () => {
  assert.equal(energyPerBlock(1000), 600_000);
  assert.equal(joulesToKwh(3.6e6), 1);
  close(joulesToKwh(6 * energyPerBlock(1000)), 1);
});

test("one published machine, worked by hand", () => {
  // Antminer S21 XP: 270 TH/s at 13.5 J/TH. In 600 s it makes 1.62e17 hashes and uses
  // 3,645 W * 600 s = 2,187,000 J = 0.6075 kWh. It would find one block in ten minutes at
  // difficulty 1.62e17 / 4,294,967,296 = 37,718,564.27.
  close(hashrateFromDifficulty(37_718_564.27), 270e12, 1e-9);
  assert.equal(energyPerBlock(3645), 2_187_000);
  close(joulesToKwh(2_187_000), 0.6075);
});

test("block 982,078 matches figures worked outside this code", () => {
  // From the header's bits, 0x170238da, in Python's decimal module with 30 digits:
  // 65535 / 0x0238da * 256^6 = 126,670,117,964,737.347, then each step in turn at 13.5 J/TH.
  const difficulty = difficultyFromBits(0x170238da);
  close(difficulty, 126_670_117_964_737.347);
  close(hashrateFromDifficulty(difficulty), 906_740_023_398_348_314_224.67);
  close(powerFromHashrate(906_740_023_398_348_314_224.67, 13.5), 12_240_990_315.8777);
  close(energyPerBlock(12_240_990_315.8777), 7_344_594_189_526.62);
  close(joulesToKwh(7_344_594_189_526.62), 2_040_165.05264628);
  close(satsPerKwh({ difficulty, joulesPerTerahash: 13.5, blockRewardSats: 312_500_000 }), 153.173881492901);
});

test("tries per joule, against a published machine", () => {
  assert.equal(triesPerJoule(1), 1e12);
  assert.equal(triesPerJoule(10), 1e11);
  // Antminer S21 XP: 270e12 hashes a second for 3,645 J a second = 74,074,074,074 per joule.
  close(triesPerJoule(13.5), 270e12 / 3645);
});

test("one watt's time to a block, by hand and against the network's ten minutes", () => {
  // Difficulty 1, 1 J/TH: 4,294,967,296 hashes at 10^12 a second.
  close(secondsPerBlockAt(1, { difficulty: 1, joulesPerTerahash: 1 }), 0.004294967296);
  // Block 982,078 at 13.5 J/TH: 7,344,594,189,526.62 J (worked above) at 1 J a second.
  const block = { difficulty: difficultyFromBits(0x170238da), joulesPerTerahash: 13.5 };
  close(secondsPerBlockAt(1, block), 7_344_594_189_526.62);
  // The network's own power gives the network's own pace.
  close(secondsPerBlockAt(12_240_990_315.8777, block), 600);
});

test("subsidy follows Bitcoin Core's GetBlockSubsidy", () => {
  assert.equal(subsidySats(0), 5_000_000_000);
  assert.equal(subsidySats(209_999), 5_000_000_000);
  assert.equal(subsidySats(210_000), 2_500_000_000);
  assert.equal(subsidySats(839_999), 625_000_000);
  assert.equal(subsidySats(840_000), 312_500_000);
  // The shift drops fractions of a sat: the tenth halving is 4,882,812.5, paid as 4,882,812.
  assert.equal(subsidySats(10 * 210_000), 4_882_812);
  // 50 BTC lies between 2^32 and 2^33 sats, so one sat is left after 32 halvings, none after 33.
  assert.equal(subsidySats(32 * 210_000), 1);
  assert.equal(subsidySats(33 * 210_000), 0);
  assert.equal(subsidySats(64 * 210_000), 0);
  assert.equal(subsidySats(1000 * 210_000), 0);
});

test("total issuance matches Bitcoin Core's subsidy_limit_test", () => {
  // src/test/validation_tests.cpp checks the sum of every subsidy: 2,099,999,997,690,000 sats.
  let sum = 0n;
  for (let h = 0; h < 64 * 210_000; h += 210_000) sum += BigInt(subsidySats(h)) * 210_000n;
  assert.equal(sum, 2_099_999_997_690_000n);
});

test("sats per kWh by hand", () => {
  // Difficulty 100 trillion (1e14), 20 J/TH, subsidy 3.125 BTC. Round inputs, worked by hand:
  //   hashes per block   1e14 * 4,294,967,296      = 4.294967296e23 hashes
  //   hash rate          4.294967296e23 / 600      = 7.158278827e20 H/s = 715,827,882.7 TH/s
  //   power              715,827,882.7 * 20        = 14,316,557,653 W   = 14.3 GW
  //   energy per block   14,316,557,653 * 600      = 8.589934592e12 J   = 8.59 TJ
  //   in kWh             8.589934592e12 / 3.6e6    = 2,386,092.942 kWh  = 2,390 MWh
  //   sats per kWh       312,500,000 / 2,386,092.942 = 130.9672371
  const rate = hashrateFromDifficulty(1e14);
  const watts = powerFromHashrate(rate, 20);
  const joules = energyPerBlock(watts);
  close(hashesPerBlock(1e14), 4.294967296e23);
  close(rate, 7.158278826666667e20);
  close(watts, 14_316_557_653.333334);
  close(joules, 8.589934592e12);
  close(joulesToKwh(joules), 2_386_092.942222222);
  const sats = satsPerKwh({ difficulty: 1e14, joulesPerTerahash: 20, blockRewardSats: 312_500_000 });
  close(sats, 130.9672371, 1e-9);
  // The same answer from the other side: a block's pay over a block's energy.
  close(sats, 312_500_000 / joulesToKwh(joules));
});

test("sats per kWh falls in step with difficulty and with joules per terahash", () => {
  const base = { difficulty: 1e14, joulesPerTerahash: 15, blockRewardSats: 312_500_000 };
  const sats = satsPerKwh(base);
  close(satsPerKwh({ ...base, difficulty: 2e14 }), sats / 2);
  close(satsPerKwh({ ...base, joulesPerTerahash: 30 }), sats / 2);
  close(satsPerKwh({ ...base, blockRewardSats: 625_000_000 }), sats * 2);
});
