// Bytes, hex and bits. Pure functions, no DOM. Tested in tests/unit/bytes.test.js.

const HEX = "0123456789abcdef";

/** @param {string} hex Even length, upper or lower case. @returns {Uint8Array} */
export function hexToBytes(hex) {
  const clean = hex.trim();
  if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) {
    throw new Error("Not a hex string of whole bytes");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** @param {Uint8Array} bytes @returns {string} Lower case hex. */
export function bytesToHex(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i++) {
    s += HEX[bytes[i] >> 4] + HEX[bytes[i] & 15];
  }
  return s;
}

/** A reversed copy. Bitcoin shows hashes with their bytes in reverse order. */
export function reversed(bytes) {
  return Uint8Array.from(bytes).reverse();
}

/** @param {Uint8Array[]} parts */
export function concatBytes(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * What a person can read, and any device can draw. A letter or digit first, then any mark in ASCII
 * or any accented letter or sign of Latin-1 and Latin Extended-A. A flip in an emoji or in Korean
 * can give a character no font here has, or one that is invisible, so those are never named.
 */
const READABLE = [/^[A-Za-z0-9]$/, /^[!-~\u00a1-\u00ac\u00ae-\u017f]$/];

/** A text as the characters a person sees: a letter and its accent, or a family emoji, is one. */
const characters = (text) =>
  Intl.Segmenter
    ? Array.from(new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text), (s) => s.segment)
    : [...text];

/**
 * The bits of a text whose flip a person can read, as one character turned into another. The first
 * of these that has any: a letter or digit that becomes a letter or digit, one Latin character or
 * sign that becomes another, or every bit there is, with "to" empty because nothing readable
 * comes out.
 * @param {string} text
 * @returns {{ bit: number, place: number, from: string, to: string }[]} `bit` counts as flipBit
 *   does, over utf8(text). `place` counts the characters a person sees, from 1.
 */
export function readableFlips(text) {
  const flips = [];
  let start = 0;
  characters(text).forEach((from, i) => {
    const bytes = utf8(from);
    for (let b = 0; b < bytes.length * 8; b++) {
      let to = "";
      try {
        to = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(flipBit(bytes, b));
      } catch {
        // Not a character any more.
      }
      flips.push({ bit: start + b, place: i + 1, from, to });
    }
    start += bytes.length * 8;
  });
  for (const readable of READABLE) {
    const found = flips.filter(({ from, to }) => readable.test(from) && readable.test(to));
    if (found.length > 0) return found;
  }
  return flips.map((flip) => ({ ...flip, to: "" }));
}

/** Text as UTF-8 bytes. */
export function utf8(text) {
  return new TextEncoder().encode(text);
}

/** Reads a 32-bit unsigned integer stored least significant byte first. */
export function readU32LE(bytes, at = 0) {
  return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
}

/** Writes a 32-bit unsigned integer least significant byte first. */
export function writeU32LE(bytes, at, value) {
  bytes[at] = value & 0xff;
  bytes[at + 1] = (value >>> 8) & 0xff;
  bytes[at + 2] = (value >>> 16) & 0xff;
  bytes[at + 3] = (value >>> 24) & 0xff;
}

/** Reads a 32-bit unsigned integer stored most significant byte first. */
export function readU32BE(bytes, at = 0) {
  return ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
}

/**
 * The bits of a byte string, most significant bit of the first byte first.
 * @param {Uint8Array} bytes
 * @returns {Uint8Array} One entry per bit, 0 or 1.
 */
export function bytesToBits(bytes) {
  const out = new Uint8Array(bytes.length * 8);
  for (let i = 0; i < bytes.length; i++) {
    for (let b = 0; b < 8; b++) {
      out[i * 8 + b] = (bytes[i] >> (7 - b)) & 1;
    }
  }
  return out;
}

/** How many bit positions differ between two byte strings of the same length. */
export function countBitDifferences(a, b) {
  if (a.length !== b.length) throw new Error("Lengths differ");
  let n = 0;
  for (let i = 0; i < a.length; i++) {
    let x = a[i] ^ b[i];
    while (x) {
      n += x & 1;
      x >>= 1;
    }
  }
  return n;
}

/** A copy with one bit flipped. Bit 0 is the most significant bit of the first byte. */
export function flipBit(bytes, bitIndex) {
  const out = Uint8Array.from(bytes);
  out[bitIndex >> 3] ^= 0x80 >> (bitIndex & 7);
  return out;
}
