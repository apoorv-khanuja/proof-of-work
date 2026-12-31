import test from "node:test";
import assert from "node:assert/strict";
import { hexToBytes } from "../../site/js/lib/bytes.js";
import { headerDigest, headerHashDisplay, parseHeader } from "../../site/js/lib/header.js";
import { bitsToTarget, difficultyFromBits, meetsTarget, targetToBits } from "../../site/js/lib/target.js";
import { formatStamp } from "../../site/js/lib/format.js";
import { SNAPSHOT_RETARGET, SNAPSHOT_TIP } from "../../site/js/lib/snapshot.js";

const blocks = {
  tip: SNAPSHOT_TIP,
  ...SNAPSHOT_RETARGET,
};

// Block hashes as the data set lists them. The test recomputes each from the 80 bytes.
const hashes = {
  tip: "00000000000000000000a3a99ae37a6b3c1d911ae7656fe61a49926fdee6b8e9",
  periodFirst: "00000000000000000000c067ef208d790c0c7412a13491415298d39117cb8324",
  periodLast: "000000000000000000004b878e3886f7d4b4af9bb5f05cf95090d9ab69c92f4a",
  nextFirst: "00000000000000000001ccca3c473aaeff098227ccc95e14941237cd37284894",
};

test("every snapshot header hashes to its block hash and meets its own target", () => {
  for (const [name, block] of Object.entries(blocks)) {
    const bytes = hexToBytes(block.headerHex);
    assert.equal(bytes.length, 80, name);
    assert.equal(headerHashDisplay(bytes), hashes[name], name);
    assert.ok(meetsTarget(headerDigest(bytes), bitsToTarget(parseHeader(bytes).bits)), name);
  }
});

test("the first block of the new period points back at the last block of the old one", () => {
  const next = parseHeader(hexToBytes(SNAPSHOT_RETARGET.nextFirst.headerHex));
  assert.equal(next.prevHash, hashes.periodLast);
  assert.equal(SNAPSHOT_RETARGET.nextFirst.height, SNAPSHOT_RETARGET.periodLast.height + 1);
  assert.equal(SNAPSHOT_RETARGET.periodFirst.height % 2016, 0);
  assert.equal(SNAPSHOT_RETARGET.nextFirst.height % 2016, 0);
  assert.equal(SNAPSHOT_RETARGET.periodLast.height - SNAPSHOT_RETARGET.periodFirst.height, 2015);
});

test("the real adjustment at block 981,792 follows from the rule and the two timestamps", () => {
  // Bitcoin's rule, written out here so this test does not depend on the page's own port of it.
  const first = parseHeader(hexToBytes(SNAPSHOT_RETARGET.periodFirst.headerHex));
  const last = parseHeader(hexToBytes(SNAPSHOT_RETARGET.periodLast.headerHex));
  const next = parseHeader(hexToBytes(SNAPSHOT_RETARGET.nextFirst.headerHex));
  assert.equal(first.bits, 0x17021709);
  assert.equal(last.bits, 0x17021709);
  const actual = last.time - first.time;
  assert.equal(actual, 1286060); // 14 days 21 hours: blocks came a little slow
  const newTarget = (bitsToTarget(last.bits) * BigInt(actual)) / 1209600n;
  assert.equal(targetToBits(newTarget), next.bits);
  assert.equal(next.bits, 0x170238da);
  assert.ok(difficultyFromBits(next.bits) < difficultyFromBits(last.bits));
});

test("snapshot tip: same period, difficulty and stamp", () => {
  const tip = parseHeader(hexToBytes(SNAPSHOT_TIP.headerHex));
  assert.equal(tip.bits, 0x170238da);
  assert.ok(Math.abs(difficultyFromBits(tip.bits) - 126670117964737.3) < 1);
  assert.equal(formatStamp(SNAPSHOT_TIP.height, tip.time), "Block 982,078 · 28 Dec 2026");
  assert.equal(Math.floor(SNAPSHOT_TIP.height / 2016), Math.floor(SNAPSHOT_RETARGET.nextFirst.height / 2016));
});
