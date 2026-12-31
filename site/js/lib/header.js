// The 80-byte block header. Pure functions, no DOM. Tested in tests/unit/header.test.js.
//
// Byte order, the one thing that trips everyone up: the numbers in a header are stored least
// significant byte first, and block explorers show the two hashes with their bytes reversed.
// "Display" below always means the reversed form people read and paste.

import { bytesToHex, hexToBytes, readU32LE, reversed, writeU32LE } from "./bytes.js";
import { sha256d } from "./sha256.js";

export const HEADER_LENGTH = 80;

/** The six fields, in order, with where each sits in the 80 bytes. */
export const HEADER_FIELDS = Object.freeze([
  { key: "version", offset: 0, length: 4, label: "Version" },
  { key: "prevHash", offset: 4, length: 32, label: "Previous block hash" },
  { key: "merkleRoot", offset: 36, length: 32, label: "Merkle root" },
  { key: "time", offset: 68, length: 4, label: "Time" },
  { key: "bits", offset: 72, length: 4, label: "Bits" },
  { key: "nonce", offset: 76, length: 4, label: "Nonce" },
]);

/**
 * Block 0, the genesis block, exactly as it sits on every node. The test hashes these 80 bytes
 * and checks the result against the well known genesis hash, so a wrong digit cannot hide.
 */
export const GENESIS_HEADER_HEX =
  "01000000" +
  "0000000000000000000000000000000000000000000000000000000000000000" +
  "3ba3edfd7a7b12b27ac72c3e67768f617fc81bc3888a51323a9fb8aa4b1e5e4a" +
  "29ab5f49" +
  "ffff001d" +
  "1dac2b7c";

export const GENESIS_HASH_DISPLAY =
  "000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f";

/**
 * @typedef {object} Header
 * @property {number} version
 * @property {string} prevHash    Display hex, 64 characters.
 * @property {string} merkleRoot  Display hex, 64 characters.
 * @property {number} time        Seconds since 1970-01-01 UTC.
 * @property {number} bits        The compact target.
 * @property {number} nonce
 */

/** @param {Uint8Array} bytes 80 bytes. @returns {Header} */
export function parseHeader(bytes) {
  if (bytes.length !== HEADER_LENGTH) throw new Error("A block header is exactly 80 bytes");
  return {
    version: readU32LE(bytes, 0) | 0,
    prevHash: bytesToHex(reversed(bytes.subarray(4, 36))),
    merkleRoot: bytesToHex(reversed(bytes.subarray(36, 68))),
    time: readU32LE(bytes, 68),
    bits: readU32LE(bytes, 72),
    nonce: readU32LE(bytes, 76),
  };
}

/** @param {Header} header @returns {Uint8Array} 80 bytes. */
export function serializeHeader(header) {
  const out = new Uint8Array(HEADER_LENGTH);
  writeU32LE(out, 0, header.version >>> 0);
  out.set(reversed(hexToBytes(header.prevHash)), 4);
  out.set(reversed(hexToBytes(header.merkleRoot)), 36);
  writeU32LE(out, 68, header.time >>> 0);
  writeU32LE(out, 72, header.bits >>> 0);
  writeU32LE(out, 76, header.nonce >>> 0);
  if (hexToBytes(header.prevHash).length !== 32 || hexToBytes(header.merkleRoot).length !== 32) {
    throw new Error("A hash in a header is exactly 32 bytes");
  }
  return out;
}

/** The block hash as raw digest bytes: SHA-256 of SHA-256 of the 80 bytes. */
export function headerDigest(bytes) {
  if (bytes.length !== HEADER_LENGTH) throw new Error("A block header is exactly 80 bytes");
  return sha256d(bytes);
}

/**
 * Hashes many inputs of 80 bytes that sit one after another, the way a miner's tries would.
 * @param {Uint8Array} inputs A whole number of 80-byte inputs.
 * @returns {Uint8Array[]} One digest for each, in order.
 */
export function digestsOf(inputs) {
  if (inputs.length % HEADER_LENGTH !== 0) throw new Error("Each input is exactly 80 bytes");
  return Array.from({ length: inputs.length / HEADER_LENGTH }, (_, i) =>
    headerDigest(inputs.subarray(i * HEADER_LENGTH, (i + 1) * HEADER_LENGTH)),
  );
}

/** A digest in the reversed hex form explorers show. */
export function digestToDisplay(digest) {
  return bytesToHex(reversed(digest));
}

/** The block hash as explorers show it. */
export function headerHashDisplay(bytes) {
  return digestToDisplay(headerDigest(bytes));
}
