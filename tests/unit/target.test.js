import test from "node:test";
import assert from "node:assert/strict";
import { hexToBytes, reversed } from "../../site/js/lib/bytes.js";
import {
  GENESIS_BITS,
  HASH_SPACE,
  POW_LIMIT,
  bitsToTarget,
  bitsToTargetChecked,
  chancePerHash,
  difficultyFromBits,
  digestToNumber,
  expectedHashes,
  leadingZeroBits,
  meetsTarget,
  targetToBits,
  targetToHex,
} from "../../site/js/lib/target.js";

test("genesis bits expand to the well known target", () => {
  assert.equal(targetToHex(bitsToTarget(GENESIS_BITS)), "00000000ffff0000000000000000000000000000000000000000000000000000");
});

test("pow limit packs to the genesis bits (Bitcoin Core: powLimit.GetCompact)", () => {
  assert.equal(targetToHex(POW_LIMIT), "00000000ffffffffffffffffffffffffffffffffffffffffffffffffffffffff");
  assert.equal(targetToBits(POW_LIMIT), GENESIS_BITS);
});

test("compact vectors from Bitcoin Core's arith_uint256_tests.cpp (bignum_SetCompact)", () => {
  // [bits in, bits out after a round trip, negative, overflow]
  const vectors = [
    [0x00000000, 0x00000000, false, false],
    [0x00123456, 0x00000000, false, false],
    [0x01003456, 0x00000000, false, false],
    [0x02000056, 0x00000000, false, false],
    [0x03000000, 0x00000000, false, false],
    [0x04000000, 0x00000000, false, false],
    [0x00923456, 0x00000000, false, false],
    [0x01803456, 0x00000000, false, false],
    [0x02800056, 0x00000000, false, false],
    [0x03800000, 0x00000000, false, false],
    [0x04800000, 0x00000000, false, false],
    [0x01123456, 0x01120000, false, false],
    [0x02123456, 0x02123400, false, false],
    [0x03123456, 0x03123456, false, false],
    [0x04123456, 0x04123456, false, false],
    [0x05009234, 0x05009234, false, false],
    [0x20123456, 0x20123456, false, false],
  ];
  for (const [bits, back, negative, overflow] of vectors) {
    const r = bitsToTargetChecked(bits);
    assert.equal(r.negative, negative, bits.toString(16));
    assert.equal(r.overflow, overflow, bits.toString(16));
    assert.equal(targetToBits(r.target), back, bits.toString(16));
  }
  assert.equal(targetToBits(0x80n), 0x02008000);
  assert.equal(bitsToTargetChecked(0x01fedcba).negative, true);
  assert.equal(bitsToTargetChecked(0x04923456).negative, true);
  assert.equal(bitsToTargetChecked(0xff123456).overflow, true);
});

test("overflow starts exactly where Bitcoin Core's SetCompact says", () => {
  // Core: size > 34, or word > 0xff and size > 33, or word > 0xffff and size > 32.
  const cases = [
    [0x207fffff, false],
    [0x2100ffff, false],
    [0x21010000, true],
    [0x220000ff, false],
    [0x22000100, true],
    [0x23000001, true],
    [0x23000000, false], // a zero word never overflows
  ];
  for (const [bits, overflow] of cases) {
    const r = bitsToTargetChecked(bits);
    assert.equal(r.overflow, overflow, bits.toString(16));
    if (!overflow) assert.ok(r.target < HASH_SPACE, bits.toString(16));
    if (overflow) assert.throws(() => bitsToTarget(bits), bits.toString(16));
  }
  assert.equal(bitsToTarget(0x2100ffff), 0xffffn << 240n);
  assert.equal(bitsToTarget(0x220000ff), 0xffn << 248n);
});

test("the mantissa is 23 bits wide", () => {
  assert.equal(bitsToTarget(0x04423456), 0x42345600n);
  assert.equal(bitsToTarget(0x047fffff), 0x7fffff00n);
  assert.equal(targetToBits(0x42345600n), 0x04423456);
  assert.equal(bitsToTargetChecked(0x04c23456).target, 0x42345600n);
});

test("bitsToTarget refuses bits no block can carry", () => {
  assert.throws(() => bitsToTarget(0));
  assert.throws(() => bitsToTarget(0x04923456));
  assert.throws(() => bitsToTarget(0xff123456));
  // It does not check the pow limit: the practice miner's targets are easier than any real one.
  assert.ok(bitsToTarget(0x207fffff) > POW_LIMIT);
});

test("difficulty", () => {
  assert.equal(difficultyFromBits(GENESIS_BITS), 1);
  // Block 32,256, the first retarget: 0x1d00d86a. Bitcoin Core reports 1.18.
  assert.ok(Math.abs(difficultyFromBits(0x1d00d86a) - 1.182899534312841) < 1e-12);
  // Difficulty is the ratio of the genesis target to the target.
  const bits = 0x1b0404cb;
  const ratio = Number(bitsToTarget(GENESIS_BITS) * 10n ** 9n / bitsToTarget(bits)) / 1e9;
  assert.ok(Math.abs(difficultyFromBits(bits) / ratio - 1) < 1e-9);
  assert.ok(Math.abs(difficultyFromBits(bits) - 16307.420938523983) < 1e-6);
});

test("digestToNumber reads the digest least significant byte first", () => {
  const display = "000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f";
  const digest = reversed(hexToBytes(display));
  assert.equal(digestToNumber(digest), BigInt("0x" + display));
  assert.ok(meetsTarget(digest, bitsToTarget(GENESIS_BITS)));
  assert.ok(!meetsTarget(digest, BigInt("0x" + display) - 1n));
  assert.ok(meetsTarget(digest, BigInt("0x" + display)));
});

test("leadingZeroBits", () => {
  const digest = reversed(hexToBytes("000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f"));
  assert.equal(leadingZeroBits(digest), 43);
  assert.equal(leadingZeroBits(new Uint8Array(32)), 256);
  assert.equal(leadingZeroBits(new Uint8Array(32).fill(0xff)), 0);
});

test("expected hashes and chance per hash", () => {
  // At difficulty 1 the average is close to 2^32 hashes.
  const t = bitsToTarget(GENESIS_BITS);
  assert.equal(expectedHashes(t), 4295032833n);
  assert.ok(Math.abs(chancePerHash(t) * 4295032833 - 1) < 1e-9);
  assert.equal(expectedHashes(HASH_SPACE - 1n), 1n);
});
