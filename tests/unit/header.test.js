import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { bytesToHex, hexToBytes } from "../../site/js/lib/bytes.js";
import {
  GENESIS_HASH_DISPLAY,
  GENESIS_HEADER_HEX,
  HEADER_FIELDS,
  digestToDisplay,
  digestsOf,
  headerDigest,
  headerHashDisplay,
  parseHeader,
  serializeHeader,
} from "../../site/js/lib/header.js";
import { bitsToTarget, meetsTarget } from "../../site/js/lib/target.js";

const genesis = hexToBytes(GENESIS_HEADER_HEX);

test("genesis header hashes to the genesis block hash", () => {
  // Bitcoin Core asserts this same value in src/kernel/chainparams.cpp.
  assert.equal(headerHashDisplay(genesis), GENESIS_HASH_DISPLAY);
  assert.equal(digestToDisplay(headerDigest(genesis)), GENESIS_HASH_DISPLAY);
});

test("genesis fields match Bitcoin Core's CreateGenesisBlock arguments", () => {
  const h = parseHeader(genesis);
  assert.equal(h.version, 1);
  assert.equal(h.prevHash, "0".repeat(64));
  assert.equal(h.merkleRoot, "4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b");
  assert.equal(h.time, 1231006505);
  assert.equal(h.bits, 0x1d00ffff);
  assert.equal(h.nonce, 2083236893);
});

test("genesis meets its own target, and a different nonce does not", () => {
  const target = bitsToTarget(parseHeader(genesis).bits);
  assert.ok(meetsTarget(headerDigest(genesis), target));
  const h = parseHeader(genesis);
  const other = serializeHeader({ ...h, nonce: h.nonce + 1 });
  assert.ok(!meetsTarget(headerDigest(other), target));
});

test("block 1 chains to genesis and proves its own work", () => {
  // Block 1's header. If any digit were wrong the hash below would not come out under the
  // target, so the bytes check themselves.
  const block1 = serializeHeader({
    version: 1,
    prevHash: GENESIS_HASH_DISPLAY,
    merkleRoot: "0e3e2357e806b6cdb1f70b54c3a3a17b6714ee1f0e68bebb44a74b1efd512098",
    time: 1231469665,
    bits: 0x1d00ffff,
    nonce: 2573394689,
  });
  assert.equal(headerHashDisplay(block1), "00000000839a8e6886ab5951d76f411475428afc90947ee320161bbf18eb6048");
  assert.ok(meetsTarget(headerDigest(block1), bitsToTarget(0x1d00ffff)));
});

test("parse and serialize are inverses", () => {
  assert.equal(bytesToHex(serializeHeader(parseHeader(genesis))), GENESIS_HEADER_HEX);
  const h = { version: 0x20000000, prevHash: "ab".repeat(32), merkleRoot: "cd".repeat(32), time: 4294967295, bits: 0x17030ecd, nonce: 0xffffffff };
  assert.deepEqual(parseHeader(serializeHeader(h)), h);
});

test("negative version survives the round trip", () => {
  const h = { ...parseHeader(genesis), version: -1 };
  assert.equal(parseHeader(serializeHeader(h)).version, -1);
});

test("wrong sizes are rejected", () => {
  assert.throws(() => parseHeader(new Uint8Array(79)));
  assert.throws(() => headerDigest(new Uint8Array(81)));
  assert.throws(() => serializeHeader({ ...parseHeader(genesis), prevHash: "00" }));
});

test("field layout covers the 80 bytes with no gap or overlap", () => {
  let at = 0;
  for (const f of HEADER_FIELDS) {
    assert.equal(f.offset, at);
    at += f.length;
  }
  assert.equal(at, 80);
});

test("digestsOf is Node's SHA-256, twice, of each 80 bytes in turn", () => {
  const inputs = Uint8Array.from({ length: 80 * 5 }, (_, i) => (i * 73 + 11) & 0xff);
  const twice = (bytes) => createHash("sha256").update(createHash("sha256").update(bytes).digest()).digest("hex");
  const digests = digestsOf(inputs);
  assert.equal(digests.length, 5);
  digests.forEach((digest, i) => assert.equal(bytesToHex(digest), twice(inputs.subarray(i * 80, i * 80 + 80))));
  assert.equal(digestToDisplay(digestsOf(genesis)[0]), GENESIS_HASH_DISPLAY);
  assert.throws(() => digestsOf(new Uint8Array(81)), /80 bytes/);
});
