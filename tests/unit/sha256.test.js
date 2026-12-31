import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { bytesToHex, utf8 } from "../../site/js/lib/bytes.js";
import { H0, K, fn, pad, schedule, sha256, sha256d } from "../../site/js/lib/sha256.js";

const hex = (bytes) => bytesToHex(bytes);
const nodeSha = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Integer n-th root by Newton's method. */
function iroot(n, k) {
  if (n < 2n) return n;
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / Number(k)));
  for (;;) {
    const y = ((k - 1n) * x + n / x ** (k - 1n)) / k;
    if (y >= x) return x;
    x = y;
  }
}

function firstPrimes(count) {
  const primes = [];
  for (let n = 2; primes.length < count; n++) {
    if (primes.every((p) => n % p !== 0)) primes.push(n);
  }
  return primes;
}

/** The first 32 bits of the fractional part of the k-th root of p. */
function fractionalRootBits(p, k) {
  // root(p * 2^(32k)) = root(p) * 2^32, so the low 32 bits are the fraction.
  return Number(iroot(BigInt(p) << (32n * k), k) & 0xffffffffn);
}

test("round constants are the cube roots of the first 64 primes", () => {
  const primes = firstPrimes(64);
  assert.equal(primes[63], 311);
  primes.forEach((p, i) => assert.equal(K[i], fractionalRootBits(p, 3n), `K[${i}]`));
});

test("starting state is the square roots of the first 8 primes", () => {
  firstPrimes(8).forEach((p, i) => assert.equal(H0[i], fractionalRootBits(p, 2n), `H0[${i}]`));
});

test("FIPS 180-4 examples", () => {
  assert.equal(hex(sha256(utf8(""))), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.equal(hex(sha256(utf8("abc"))), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(
    hex(sha256(utf8("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"))),
    "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
  );
});

test("matches Node's SHA-256 for every length from 0 to 300 bytes", () => {
  let seed = 12345;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24;
  for (let len = 0; len <= 300; len++) {
    const msg = Uint8Array.from({ length: len }, next);
    assert.equal(hex(sha256(msg)), nodeSha(msg), `length ${len}`);
  }
});

test("a million 'a' characters (FIPS long message)", () => {
  const msg = new Uint8Array(1_000_000).fill(0x61);
  assert.equal(hex(sha256(msg)), "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");
});

test("sha256d is SHA-256 twice", () => {
  const msg = utf8("hello");
  assert.equal(hex(sha256d(msg)), nodeSha(Buffer.from(nodeSha(msg), "hex")));
});

test("pad: length is a multiple of 64 and ends with the bit length", () => {
  for (const len of [0, 1, 55, 56, 63, 64, 119, 120]) {
    const p = pad(new Uint8Array(len));
    assert.equal(p.length % 64, 0);
    assert.equal(p[len], 0x80);
    assert.equal(new DataView(p.buffer).getBigUint64(p.length - 8), BigInt(len * 8));
  }
  assert.equal(pad(new Uint8Array(55)).length, 64);
  assert.equal(pad(new Uint8Array(56)).length, 128);
});

test("schedule: first 16 words are the block, big endian", () => {
  const w = schedule(pad(utf8("abc")));
  assert.equal(w[0], 0x61626380);
  assert.equal(w[15], 24);
  assert.equal(w.length, 64);
});

test("the six small functions return unsigned 32-bit values", () => {
  for (const f of Object.values(fn)) {
    const v = f(0xffffffff, 0x80000000, 0x12345678);
    assert.ok(Number.isInteger(v) && v >= 0 && v <= 0xffffffff);
  }
  assert.equal(fn.ch(0xffffffff, 0x12345678, 0), 0x12345678);
  assert.equal(fn.maj(0xff00ff00, 0xff00ff00, 0), 0xff00ff00);
});
