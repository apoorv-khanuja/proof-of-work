import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { hexToBytes, readU32LE } from "../../site/js/lib/bytes.js";
import { GENESIS_HASH_DISPLAY, GENESIS_HEADER_HEX, digestToDisplay, headerDigest, parseHeader } from "../../site/js/lib/header.js";
import { sha256d } from "../../site/js/lib/sha256.js";
import { HASH_SPACE, bitsToTarget, digestToNumber, meetsTarget } from "../../site/js/lib/target.js";
import { NONCE_COUNT, createMiner, createMiningLoop, isLower, mineRange, withNonce } from "../../site/js/lib/miner.js";

const genesis = hexToBytes(GENESIS_HEADER_HEX);
const ANY = HASH_SPACE - 1n;
const SATOSHIS_NONCE = 2083236893;

test("the fast path equals sha256d for random headers and nonces", () => {
  for (let i = 0; i < 500; i++) {
    const header = new Uint8Array(randomBytes(80));
    const nonce = i < 4 ? [0, 1, 0x80000000, 0xffffffff][i] : readU32LE(randomBytes(4));
    const r = mineRange({ header, target: ANY, startNonce: nonce, count: 1 });
    assert.deepEqual(r.best.digest, sha256d(withNonce(header, nonce)));
    assert.equal(r.best.nonce, nonce);
  }
});

test("block 0: finds Satoshi's nonce at block 0's real target", () => {
  const target = bitsToTarget(parseHeader(genesis).bits);
  const blank = withNonce(genesis, 0);
  const r = mineRange({ header: blank, target, startNonce: SATOSHIS_NONCE - 5000, count: 10_000 });
  assert.equal(r.found, true);
  assert.equal(r.nonce, SATOSHIS_NONCE);
  assert.equal(r.tried, 5001);
  assert.equal(digestToDisplay(r.best.digest), GENESIS_HASH_DISPLAY);
  assert.deepEqual(blank, withNonce(genesis, 0), "the caller's header is left alone");
});

test("a target of all ones wins on the first try", () => {
  const r = mineRange({ header: genesis, target: ANY, startNonce: 7, count: 100 });
  assert.deepEqual([r.found, r.nonce, r.tried], [true, 7, 1]);
});

test("a digest exactly at the target wins and one above it does not", () => {
  const nudges = [0n];
  for (let word = 0n; word < 8n; word++) nudges.push(1n << (32n * word), -(1n << (32n * word)));
  for (let i = 0; i < 50; i++) {
    const header = withNonce(new Uint8Array(randomBytes(80)), i);
    const n = digestToNumber(headerDigest(header));
    // A step up and a step down in each of the eight 32-bit words, so every word is compared.
    for (const nudge of nudges) {
      const target = n + nudge;
      if (target < 0n || target >= HASH_SPACE) continue;
      const r = mineRange({ header, target, startNonce: i, count: 1 });
      assert.equal(r.found, target >= n);
      assert.equal(r.found, meetsTarget(headerDigest(header), target));
    }
  }
});

test("a batch agrees with trying every nonce the slow way", () => {
  const header = new Uint8Array(randomBytes(80));
  const target = HASH_SPACE / 300n;
  let slow = 0;
  let lowest = null;
  for (; ; slow++) {
    const digest = headerDigest(withNonce(header, slow));
    if (!lowest || isLower(digest, lowest)) lowest = digest;
    if (meetsTarget(digest, target)) break;
  }
  const r = mineRange({ header, target, count: 1e6 });
  assert.equal(r.nonce, slow);
  assert.equal(r.tried, slow + 1);
  assert.deepEqual(r.best.digest, lowest);
});

test("an impossible target tries everything, finds nothing and still reports the best", () => {
  const r = mineRange({ header: genesis, target: 0n, startNonce: 0, count: 400 });
  assert.deepEqual([r.found, r.nonce, r.tried], [false, -1, 400]);
  const all = Array.from({ length: 400 }, (_, n) => headerDigest(withNonce(genesis, n)));
  assert.ok(all.every((d) => !isLower(d, r.best.digest)));
  assert.equal(mineRange({ header: genesis, target: 0n, count: 0 }).best, null);
});

test("mineRange stops at the last nonce", () => {
  const r = mineRange({ header: genesis, target: 0n, startNonce: NONCE_COUNT - 3, count: 10 });
  assert.equal(r.tried, 3);
  assert.equal(mineRange({ header: genesis, target: 0n, startNonce: NONCE_COUNT, count: 10 }).tried, 0);
});

test("createMiner moves the time on by a second when the nonces run out", () => {
  const time = parseHeader(genesis).time;
  const next = Uint8Array.from(genesis);
  next[68] += 1;
  assert.equal(parseHeader(next).time, time + 1);
  // Set the target to the lowest hash of the next second's first few nonces, chosen so that it
  // is also lower than the three hashes left in this one.
  const last = [3, 2, 1].map((n) => headerDigest(withNonce(genesis, NONCE_COUNT - n)));
  let winner = 0;
  const digestAt = (n) => headerDigest(withNonce(next, n));
  for (let n = 1; n < 50; n++) if (isLower(digestAt(n), digestAt(winner))) winner = n;
  assert.ok(last.every((d) => isLower(digestAt(winner), d)));

  const target = digestToNumber(digestAt(winner));
  const miner = createMiner({ header: genesis, target, startNonce: NONCE_COUNT - 3 });
  miner.step(3);
  assert.equal(miner.found, false);
  assert.equal(miner.tries, 3);
  miner.step(1000);
  assert.equal(miner.found, true);
  assert.equal(miner.tries, 3 + winner + 1);
  assert.deepEqual(miner.best.header, withNonce(next, winner));
  assert.deepEqual(miner.best.digest, digestAt(winner));
  const done = miner.tries;
  miner.step(1000);
  assert.equal(miner.tries, done, "a finished miner does no more work");
});

test("createMiner in small steps matches one big batch", () => {
  const header = new Uint8Array(randomBytes(80));
  const target = HASH_SPACE / 2000n;
  const whole = mineRange({ header, target, count: 1e6 });
  const miner = createMiner({ header, target });
  while (!miner.found) miner.step(37);
  assert.equal(miner.tries, whole.tried);
  assert.equal(miner.best.nonce, whole.nonce);
  assert.deepEqual(miner.best.digest, whole.best.digest);
});

/**
 * Runs a mining loop by hand: a queue of slices and a clock that says each slice took 40 ms, or
 * the times given for the first few. At 40 ms a slice the batch keeps its size, so the first
 * run makes 2,000 tries a slice: 50,000 a second.
 */
function bench(first = []) {
  const sent = [];
  const queue = [];
  const times = [...first];
  let clock = 0;
  let reading = 0;
  const handle = createMiningLoop({
    send: (m) => sent.push(m),
    defer: (fn) => queue.push(fn),
    now: () => (reading++ % 2 ? (clock += times.shift() ?? 40) : clock),
  });
  const run = (n) => {
    for (let i = 0; i < n && queue.length; i++) queue.shift()();
  };
  return { sent, queue, times, handle, run };
}
const types = (sent) => sent.map((m) => m.type).join(" ");

test("the loop reports, pauses, resumes and carries its count across a pause", () => {
  const { sent, queue, handle, run } = bench();
  handle({ type: "start", id: 1, header: genesis, target: 0n });
  run(10);
  assert.equal(types(sent), "progress progress progress");
  assert.deepEqual(sent.map((m) => m.tries), [6000, 12_000, 18_000]);
  handle({ type: "pause" });
  const paused = sent.at(-1);
  assert.deepEqual([paused.type, paused.id, paused.tries], ["paused", 1, 20_000]);
  run(100);
  assert.equal(queue.length, 0, "nothing runs while paused");
  handle({ type: "pause" });
  assert.equal(sent.at(-1), paused, "a second pause says nothing");
  handle({ type: "resume" });
  run(3);
  assert.deepEqual([sent.at(-1).type, sent.at(-1).tries], ["progress", 26_000]);
});

test("speed is hashes over time, with nothing claimed before a stretch is timed", () => {
  const { sent, handle, run } = bench();
  handle({ type: "start", id: 1, header: genesis, target: 0n });
  run(7); // three slices of warm-up, then 160 ms
  assert.ok(sent.every((m) => m.rate === 0));
  run(5);
  assert.equal(sent.at(-1).rate, 50_000);
});

test("a short run is reported at once, then timed without its warm-up", () => {
  // The winning slice, then one very slow one. Both belong to the warm-up. The slow slice cuts
  // the batch to 500, so the speed after it is 500 tries in 40 ms.
  const { sent, queue, handle, run } = bench([40, 400]);
  handle({ type: "start", id: 5, header: genesis, target: ANY });
  run(1);
  assert.deepEqual([sent[0].type, sent[0].id, sent[0].tries, sent[0].best.nonce, sent[0].rate], ["found", 5, 1, 0, 0]);
  run(1000);
  assert.equal(queue.length, 0);
  assert.equal(types(sent), "found speed");
  assert.equal(sent[1].rate, 12_500);
  assert.equal(sent[1].tries, 1, "the timing hashes are not counted as tries");
  handle({ type: "resume" });
  assert.equal(queue.length, 0, "a finished run cannot be resumed");
});

test("the speed kept is the fastest of the session", () => {
  const { sent, times, handle, run } = bench();
  handle({ type: "start", id: 1, header: genesis, target: 0n });
  run(12);
  handle({ type: "start", id: 2, header: genesis, target: 0n });
  times.push(...Array(12).fill(400));
  run(13);
  assert.equal(sent.at(-1).id, 2);
  assert.equal(sent.at(-1).rate, 50_000);
});

test("pause while the speed is being timed stops the work and says nothing", () => {
  const { sent, queue, handle, run } = bench();
  handle({ type: "start", id: 1, header: genesis, target: ANY });
  run(2);
  handle({ type: "pause" });
  run(100);
  assert.equal(types(sent), "found");
  assert.equal(queue.length, 0);
});

test("a new run replaces an older one, mining or timing", () => {
  for (const target of [0n, ANY]) {
    const { sent, queue, handle, run } = bench();
    handle({ type: "start", id: 1, header: genesis, target });
    run(1);
    handle({ type: "start", id: 2, header: genesis, target: 0n });
    const before = sent.length;
    run(20);
    assert.equal(queue.length, 1, "only one run is alive");
    assert.ok(sent.slice(before).every((m) => m.id === 2));
    // 20 turns, one of them the old run finding itself replaced.
    assert.equal(sent.at(-1).tries, 18 * 2000);
  }
});
