// The mining core: change the nonce, hash again, compare with the target. Pure functions, no DOM.
// Tested in tests/unit/miner.test.js against sha256.js, target.js and Bitcoin's block 0.
//
// Two things make it fast, and real mining software and hardware do both:
//   1. SHA-256 works in 64-byte blocks. The nonce sits in the last 16 of a header's 80 bytes,
//      so the state after the first 64 (the "midstate") is worked out once and reused.
//   2. Nothing is allocated per hash. The same few arrays are written over and over.

import { readU32BE, readU32LE, writeU32LE } from "./bytes.js";
import { HEADER_LENGTH } from "./header.js";
import { H0, K, wordsToBytes } from "./sha256.js";

/** How many values the 32-bit nonce can take. */
export const NONCE_COUNT = 2 ** 32;

const TIME_OFFSET = 68;
const NONCE_OFFSET = 76;

// Signed copies: JavaScript engines are quickest with signed 32-bit integers. Same bits.
const KS = Int32Array.from(K);
const START = Int32Array.from(H0);

/** Swaps the byte order of a 32-bit word. */
const swap = (x) => (x << 24) | ((x & 0xff00) << 8) | ((x >>> 8) & 0xff00) | (x >>> 24);

/**
 * Compresses one 64-byte block. `w` holds the block in words 0 to 15 and is used as workspace
 * from 16 up. Eight rounds are written out per loop so the eight working values trade names
 * instead of being copied.
 * @param {Int32Array} from State going in, 8 words.
 * @param {Int32Array} w    64 words.
 * @param {Int32Array} to   State coming out, 8 words.
 */
function compress(from, w, to) {
  for (let t = 16; t < 64; t++) {
    const x = w[t - 15];
    const y = w[t - 2];
    const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
    const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
    w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
  }
  let a = from[0];
  let b = from[1];
  let c = from[2];
  let d = from[3];
  let e = from[4];
  let f = from[5];
  let g = from[6];
  let h = from[7];
  for (let t = 0; t < 64; t += 8) {
    h = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + (g ^ (e & (f ^ g))) + KS[t] + w[t]) | 0;
    d = (d + h) | 0;
    h = (h + (((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) | (c & (a | b)))) | 0;
    g = (g + (((d >>> 6) | (d << 26)) ^ ((d >>> 11) | (d << 21)) ^ ((d >>> 25) | (d << 7))) + (f ^ (d & (e ^ f))) + KS[t + 1] + w[t + 1]) | 0;
    c = (c + g) | 0;
    g = (g + (((h >>> 2) | (h << 30)) ^ ((h >>> 13) | (h << 19)) ^ ((h >>> 22) | (h << 10))) + ((h & a) | (b & (h | a)))) | 0;
    f = (f + (((c >>> 6) | (c << 26)) ^ ((c >>> 11) | (c << 21)) ^ ((c >>> 25) | (c << 7))) + (e ^ (c & (d ^ e))) + KS[t + 2] + w[t + 2]) | 0;
    b = (b + f) | 0;
    f = (f + (((g >>> 2) | (g << 30)) ^ ((g >>> 13) | (g << 19)) ^ ((g >>> 22) | (g << 10))) + ((g & h) | (a & (g | h)))) | 0;
    e = (e + (((b >>> 6) | (b << 26)) ^ ((b >>> 11) | (b << 21)) ^ ((b >>> 25) | (b << 7))) + (d ^ (b & (c ^ d))) + KS[t + 3] + w[t + 3]) | 0;
    a = (a + e) | 0;
    e = (e + (((f >>> 2) | (f << 30)) ^ ((f >>> 13) | (f << 19)) ^ ((f >>> 22) | (f << 10))) + ((f & g) | (h & (f | g)))) | 0;
    d = (d + (((a >>> 6) | (a << 26)) ^ ((a >>> 11) | (a << 21)) ^ ((a >>> 25) | (a << 7))) + (c ^ (a & (b ^ c))) + KS[t + 4] + w[t + 4]) | 0;
    h = (h + d) | 0;
    d = (d + (((e >>> 2) | (e << 30)) ^ ((e >>> 13) | (e << 19)) ^ ((e >>> 22) | (e << 10))) + ((e & f) | (g & (e | f)))) | 0;
    c = (c + (((h >>> 6) | (h << 26)) ^ ((h >>> 11) | (h << 21)) ^ ((h >>> 25) | (h << 7))) + (b ^ (h & (a ^ b))) + KS[t + 5] + w[t + 5]) | 0;
    g = (g + c) | 0;
    c = (c + (((d >>> 2) | (d << 30)) ^ ((d >>> 13) | (d << 19)) ^ ((d >>> 22) | (d << 10))) + ((d & e) | (f & (d | e)))) | 0;
    b = (b + (((g >>> 6) | (g << 26)) ^ ((g >>> 11) | (g << 21)) ^ ((g >>> 25) | (g << 7))) + (a ^ (g & (h ^ a))) + KS[t + 6] + w[t + 6]) | 0;
    f = (f + b) | 0;
    b = (b + (((c >>> 2) | (c << 30)) ^ ((c >>> 13) | (c << 19)) ^ ((c >>> 22) | (c << 10))) + ((c & d) | (e & (c | d)))) | 0;
    a = (a + (((f >>> 6) | (f << 26)) ^ ((f >>> 11) | (f << 21)) ^ ((f >>> 25) | (f << 7))) + (h ^ (f & (g ^ h))) + KS[t + 7] + w[t + 7]) | 0;
    e = (e + a) | 0;
    a = (a + (((b >>> 2) | (b << 30)) ^ ((b >>> 13) | (b << 19)) ^ ((b >>> 22) | (b << 10))) + ((b & c) | (d & (b | c)))) | 0;
  }
  to[0] = (from[0] + a) | 0;
  to[1] = (from[1] + b) | 0;
  to[2] = (from[2] + c) | 0;
  to[3] = (from[3] + d) | 0;
  to[4] = (from[4] + e) | 0;
  to[5] = (from[5] + f) | 0;
  to[6] = (from[6] + g) | 0;
  to[7] = (from[7] + h) | 0;
}

/** A 256-bit number as eight 32-bit words, most significant first. */
function numberToWords(n) {
  const out = new Uint32Array(8);
  for (let i = 7; i >= 0; i--) {
    out[i] = Number(n & 0xffffffffn);
    n >>= 32n;
  }
  return out;
}

/**
 * True when the digest is at or below `limit`. The digest is read the way Bitcoin reads it,
 * least significant byte first, so its last word is the most significant one.
 * @param {Int32Array} digest 8 words as SHA-256 leaves them.
 * @param {Uint32Array} limit 8 words, most significant first.
 */
function atOrBelow(digest, limit) {
  for (let i = 0; i < 8; i++) {
    const word = swap(digest[7 - i]) >>> 0;
    if (word !== limit[i]) return word < limit[i];
  }
  return true;
}

/**
 * Tries `count` nonces in a row and stops at the first one that wins. It stops early at the
 * last nonce, 4,294,967,295: what to do then is the caller's decision (see createMiner).
 *
 * @param {object} job
 * @param {Uint8Array} job.header     80 bytes. The nonce in them is ignored.
 * @param {bigint} job.target         The hash, read as a number, must be at or below this.
 * @param {number} [job.startNonce]
 * @param {number} job.count          How many nonces to try.
 * @returns {{
 *   found: boolean,
 *   nonce: number,
 *   tried: number,
 *   best: { nonce: number, digest: Uint8Array } | null,
 * }} `nonce` is the winner or -1, `tried` counts every hash made, the winner included, and
 *    `best` is the lowest hash of the batch, null when nothing was tried.
 */
export function mineRange({ header, target, startNonce = 0, count }) {
  if (header.length !== HEADER_LENGTH) throw new Error("A block header is exactly 80 bytes");
  const limit = numberToWords(target);

  // The first 64 bytes, once.
  const midstate = new Int32Array(8);
  const w = new Int32Array(64);
  for (let i = 0; i < 16; i++) w[i] = readU32BE(header, i * 4);
  compress(START, w, midstate);

  // The last 16 bytes and their padding. Only word 3, the nonce, changes from here on.
  w.fill(0);
  w[0] = readU32BE(header, 64);
  w[1] = readU32BE(header, 68);
  w[2] = readU32BE(header, 72);
  w[4] = 0x80000000;
  w[15] = HEADER_LENGTH * 8;

  // The second hash: 32 bytes and their padding, always one block.
  const w2 = new Int32Array(64);
  w2[8] = 0x80000000;
  w2[15] = 256;

  const digest = new Int32Array(8);
  const best = new Uint32Array(8).fill(0xffffffff);
  let bestTop = 0xffffffff;
  let bestNonce = -1;
  const top = limit[0];

  const end = Math.min(startNonce + count, NONCE_COUNT);
  let nonce = startNonce;
  let found = false;
  while (nonce < end && !found) {
    w[3] = swap(nonce);
    compress(midstate, w, w2); // the first hash lands in words 0 to 7 of the second block
    compress(START, w2, digest);
    const word = swap(digest[7]) >>> 0;
    if (word <= bestTop && atOrBelow(digest, best)) {
      for (let i = 0; i < 8; i++) best[i] = swap(digest[7 - i]);
      bestTop = word;
      bestNonce = nonce;
    }
    // One word settles almost every try. The full comparison runs only when it could pass.
    if (word <= top && atOrBelow(digest, limit)) found = true;
    nonce++;
  }

  return {
    found,
    nonce: found ? nonce - 1 : -1,
    tried: nonce - startNonce,
    best:
      bestNonce < 0
        ? null
        : { nonce: bestNonce, digest: wordsToBytes(Uint32Array.from(best, (_, i) => swap(best[7 - i]))) },
  };
}

/** The same header with another nonce. */
export function withNonce(header, nonce) {
  const out = Uint8Array.from(header);
  writeU32LE(out, NONCE_OFFSET, nonce);
  return out;
}

/** True when digest `a`, read as a number, is lower than digest `b`. */
export function isLower(a, b) {
  for (let i = 31; i >= 0; i--) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

/**
 * A miner that keeps its place between batches. When all 4,294,967,296 nonces are used up it
 * moves the header's time on by one second and starts the nonce again, which makes every hash
 * a new one.
 *
 * @param {{ header: Uint8Array, target: bigint, startNonce?: number }} job
 */
export function createMiner({ header, target, startNonce = 0 }) {
  const work = Uint8Array.from(header);
  let next = startNonce;
  const miner = {
    tries: 0,
    found: false,
    /** The lowest hash so far with the exact header that made it; the winner once found. */
    best: /** @type {{ header: Uint8Array, digest: Uint8Array, nonce: number } | null} */ (null),
    /** Makes up to `count` more tries. Does nothing once a winner is found. */
    step(count) {
      let left = count;
      while (left > 0 && !miner.found) {
        if (next >= NONCE_COUNT) {
          writeU32LE(work, TIME_OFFSET, (readU32LE(work, TIME_OFFSET) + 1) >>> 0);
          next = 0;
        }
        const r = mineRange({ header: work, target, startNonce: next, count: left });
        next += r.tried;
        left -= r.tried;
        miner.tries += r.tried;
        miner.found = r.found;
        if (r.best && (!miner.best || isLower(r.best.digest, miner.best.digest))) {
          miner.best = { header: withNonce(work, r.best.nonce), digest: r.best.digest, nonce: r.best.nonce };
        }
      }
      return miner;
    },
  };
  return miner;
}

/** Every run's first moments are left out of its speed, while the browser is still warming up. */
export const WARM_UP_MS = 100;
/** Speed is counted over stretches at least this long. */
export const TIMING_MS = 200;

/** Some browsers blur their clock. This keeps one slice short even if it seems to take no time. */
const MAX_BATCH = 500_000;

/**
 * Mines in short slices and reports as it goes, so whoever hosts it can still hear "pause".
 * The worker hosts it; the page hosts it itself where workers are not available.
 *
 * Messages in:  { type: "start", id, header, target }, { type: "pause" }, { type: "resume" }
 * Messages out: { type: "progress" | "paused" | "found" | "speed", id, tries, rate, best }
 *   `rate` is the fastest sustained speed since the loop was made, in hashes per second, or 0
 *   until one stretch has been timed. A win is reported at once. If the run was too short to
 *   time, the loop then hashes on, with no way to win, and sends "speed" when it has a figure.
 *   A "pause" while mining is always answered, by "paused" or by a "found" that beat it.
 *
 * @param {object} host
 * @param {(message: object) => void} host.send
 * @param {(fn: () => void) => void} host.defer  Runs fn soon, after waiting messages.
 * @param {() => number} host.now                A clock in milliseconds.
 * @param {number} [host.sliceMs]                How long one slice may take.
 * @param {number} [host.reportMs]               How often to report.
 */
export function createMiningLoop({ send, defer, now, sliceMs = 40, reportMs = 100 }) {
  let job = null;
  let running = false;
  let turn = 0; // a deferred slice from an earlier run sees a newer turn and does nothing
  let batch = 2000;
  let fastest = 0;

  const report = (type) =>
    send({ type, id: job.id, tries: job.miner.tries, rate: fastest, best: job.miner.best });

  /** Mines one batch, counts it towards the speed and sizes the next one to fill a slice. */
  const hash = (miner) => {
    const before = miner.tries;
    const start = now();
    miner.step(batch);
    const ms = now() - start;
    if (!miner.found) {
      const scale = ms > 0 ? Math.min(4, Math.max(0.25, sliceMs / ms)) : 4;
      batch = Math.max(500, Math.min(MAX_BATCH, Math.round(batch * scale)));
    }
    job.sinceReport += ms;
    if (job.warmUp > 0) {
      job.warmUp -= ms;
      return;
    }
    job.ms += ms;
    job.hashes += miner.tries - before;
    if (job.ms < TIMING_MS) return;
    fastest = Math.max(fastest, (job.hashes / job.ms) * 1000);
    job.timed = true;
    job.ms = 0;
    job.hashes = 0;
  };

  const slice = (mine) => {
    if (!running || mine !== turn) return;
    hash(job.miner);
    if (job.miner.found) {
      report("found");
      measure(mine, createMiner({ header: job.miner.best.header, target: 0n }));
      return;
    }
    if (job.sinceReport >= reportMs) {
      job.sinceReport = 0;
      report("progress");
    }
    defer(() => slice(mine));
  };

  const measure = (mine, spare) => {
    if (!running || mine !== turn) return;
    if (job.timed) {
      running = false;
      report("speed");
      return;
    }
    hash(spare);
    defer(() => measure(mine, spare));
  };

  const go = () => {
    running = true;
    Object.assign(job, { sinceReport: 0, warmUp: WARM_UP_MS, ms: 0, hashes: 0 });
    const mine = ++turn;
    defer(() => slice(mine));
  };

  return function handle(message) {
    if (message.type === "start") {
      job = { id: message.id, miner: createMiner(message), timed: false };
      go();
    } else if (message.type === "pause" && running) {
      running = false;
      if (!job.miner.found) report("paused");
    } else if (message.type === "resume" && job && !running && !job.miner.found) {
      go();
    }
  };
}
