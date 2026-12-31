// SHA-256, written out step by step. Pure functions, no DOM.
// The standard is FIPS 180-4. Tested in tests/unit/sha256.test.js against the standard's own
// examples and against Node's built-in SHA-256 on inputs of every length up to 300 bytes.

/**
 * The 64 round constants: the first 32 bits of the fractional parts of the cube roots of the
 * first 64 primes. The test recomputes them from the primes, so nothing here is taken on trust.
 */
export const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * The starting state: the first 32 bits of the fractional parts of the square roots of the
 * first 8 primes. Also recomputed by the test.
 */
export const H0 = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

const rotr = (x, n) => ((x >>> n) | (x << (32 - n))) >>> 0;

/** The six small functions of the standard, exported for the tests. */
export const fn = {
  ch: (x, y, z) => ((x & y) ^ (~x & z)) >>> 0,
  maj: (x, y, z) => ((x & y) ^ (x & z) ^ (y & z)) >>> 0,
  bigSigma0: (x) => (rotr(x, 2) ^ rotr(x, 13) ^ rotr(x, 22)) >>> 0,
  bigSigma1: (x) => (rotr(x, 6) ^ rotr(x, 11) ^ rotr(x, 25)) >>> 0,
  smallSigma0: (x) => (rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)) >>> 0,
  smallSigma1: (x) => (rotr(x, 17) ^ rotr(x, 19) ^ (x >>> 10)) >>> 0,
};

/**
 * Padding: a 1 bit, then zeros, then the message length in bits as a 64-bit number, so the
 * total is a whole number of 64-byte blocks.
 * @param {Uint8Array} message
 * @returns {Uint8Array}
 */
export function pad(message) {
  const bitLength = BigInt(message.length) * 8n;
  const total = Math.ceil((message.length + 9) / 64) * 64;
  const out = new Uint8Array(total);
  out.set(message);
  out[message.length] = 0x80;
  const view = new DataView(out.buffer);
  view.setBigUint64(total - 8, bitLength, false);
  return out;
}

/**
 * The message schedule: 16 words from the block, stretched to 64.
 * @param {Uint8Array} padded
 * @param {number} offset Start of the 64-byte block.
 * @returns {Uint32Array} 64 words.
 */
export function schedule(padded, offset = 0) {
  const w = new Uint32Array(64);
  for (let t = 0; t < 16; t++) {
    const i = offset + t * 4;
    w[t] = ((padded[i] << 24) | (padded[i + 1] << 16) | (padded[i + 2] << 8) | padded[i + 3]) >>> 0;
  }
  for (let t = 16; t < 64; t++) {
    w[t] = (fn.smallSigma1(w[t - 2]) + w[t - 7] + fn.smallSigma0(w[t - 15]) + w[t - 16]) >>> 0;
  }
  return w;
}

/** Compresses one block into the state. */
function compress(state, w) {
  let [a, b, c, d, e, f, g, h] = state;
  for (let t = 0; t < 64; t++) {
    const t1 = (h + fn.bigSigma1(e) + fn.ch(e, f, g) + K[t] + w[t]) >>> 0;
    const t2 = (fn.bigSigma0(a) + fn.maj(a, b, c)) >>> 0;
    h = g;
    g = f;
    f = e;
    e = (d + t1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) >>> 0;
  }
  state[0] = (state[0] + a) >>> 0;
  state[1] = (state[1] + b) >>> 0;
  state[2] = (state[2] + c) >>> 0;
  state[3] = (state[3] + d) >>> 0;
  state[4] = (state[4] + e) >>> 0;
  state[5] = (state[5] + f) >>> 0;
  state[6] = (state[6] + g) >>> 0;
  state[7] = (state[7] + h) >>> 0;
}

/** Eight 32-bit words as 32 bytes, most significant byte first. */
export function wordsToBytes(words) {
  const out = new Uint8Array(words.length * 4);
  for (let i = 0; i < words.length; i++) {
    out[i * 4] = words[i] >>> 24;
    out[i * 4 + 1] = (words[i] >>> 16) & 0xff;
    out[i * 4 + 2] = (words[i] >>> 8) & 0xff;
    out[i * 4 + 3] = words[i] & 0xff;
  }
  return out;
}

/**
 * @param {Uint8Array} message
 * @returns {Uint8Array} The 32-byte digest.
 */
export function sha256(message) {
  const padded = pad(message);
  const state = Uint32Array.from(H0);
  for (let offset = 0; offset < padded.length; offset += 64) {
    compress(state, schedule(padded, offset));
  }
  return wordsToBytes(state);
}

/** SHA-256 twice. This is the hash Bitcoin uses for block headers. */
export function sha256d(message) {
  return sha256(sha256(message));
}
