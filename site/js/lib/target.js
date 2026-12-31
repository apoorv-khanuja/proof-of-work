// Targets, compact "bits" and difficulty. Pure functions, no DOM.
// Follows Bitcoin Core: arith_uint256::SetCompact and GetCompact (src/arith_uint256.cpp) and
// GetDifficulty (src/rpc/blockchain.cpp). Tested in tests/unit/target.test.js.

/** 2^256, the number of possible hashes. */
export const HASH_SPACE = 1n << 256n;

/** The compact form of the easiest target Bitcoin allows, and the target of block 0. */
export const GENESIS_BITS = 0x1d00ffff;

/** The easiest target Bitcoin allows on mainnet (consensus powLimit). */
export const POW_LIMIT = (1n << 224n) - 1n;

/**
 * Expands compact bits to the full 256-bit target.
 * @param {number} bits
 * @returns {{ target: bigint, negative: boolean, overflow: boolean }}
 */
export function bitsToTargetChecked(bits) {
  const size = bits >>> 24;
  let word = BigInt(bits & 0x007fffff);
  let target;
  if (size <= 3) {
    word >>= BigInt(8 * (3 - size));
    target = word;
  } else {
    target = word << BigInt(8 * (size - 3));
  }
  const negative = word !== 0n && (bits & 0x00800000) !== 0;
  const overflow =
    word !== 0n && (size > 34 || (word > 0xffn && size > 33) || (word > 0xffffn && size > 32));
  return { target, negative, overflow };
}

/**
 * The target for compact bits. Throws when it is negative, zero or too big for 256 bits. It does
 * not check the pow limit, which a real block must also meet: the practice miner uses easier
 * targets on purpose.
 */
export function bitsToTarget(bits) {
  const { target, negative, overflow } = bitsToTargetChecked(bits);
  if (negative || overflow || target === 0n) throw new Error("Not a valid compact target");
  return target;
}

/** How many bytes it takes to write a number. */
function byteLength(n) {
  let len = 0;
  while (n > 0n) {
    n >>= 8n;
    len++;
  }
  return len;
}

/**
 * Packs a target into compact bits. The compact form keeps only the top three bytes, so most
 * targets lose precision on the way: bitsToTarget(targetToBits(t)) can be smaller than t.
 * @param {bigint} target
 * @returns {number}
 */
export function targetToBits(target) {
  let size = byteLength(target);
  let compact;
  if (size <= 3) {
    compact = Number(target << BigInt(8 * (3 - size)));
  } else {
    compact = Number(target >> BigInt(8 * (size - 3)));
  }
  // The top bit of the three bytes is a sign bit. If it is set, shift one byte down.
  if (compact & 0x00800000) {
    compact >>>= 8;
    size++;
  }
  return ((size << 24) | compact) >>> 0;
}

/**
 * Difficulty: how many times harder than the easiest target. The same arithmetic as
 * Bitcoin Core's GetDifficulty, so the figure matches what a node reports.
 * @param {number} bits
 * @returns {number}
 */
export function difficultyFromBits(bits) {
  let shift = (bits >>> 24) & 0xff;
  let diff = 0x0000ffff / (bits & 0x00ffffff);
  while (shift < 29) {
    diff *= 256;
    shift++;
  }
  while (shift > 29) {
    diff /= 256;
    shift--;
  }
  return diff;
}

/** A 32-byte digest as the number Bitcoin compares with the target. */
export function digestToNumber(digest) {
  let n = 0n;
  for (let i = digest.length - 1; i >= 0; i--) {
    n = (n << 8n) | BigInt(digest[i]);
  }
  return n;
}

/** True when the digest, read as a number, is at or below the target. */
export function meetsTarget(digest, target) {
  return digestToNumber(digest) <= target;
}

/** A target as 64 hex characters, the way it is usually printed. */
export function targetToHex(target) {
  return target.toString(16).padStart(64, "0");
}

/** The chance that one hash meets the target. */
export function chancePerHash(target) {
  return Number(target + 1n) / Number(HASH_SPACE);
}

/**
 * The average number of hashes needed to meet the target. Bitcoin Core calls this the work
 * in a block and computes it the same way: 2^256 / (target + 1).
 * @param {bigint} target
 * @returns {bigint}
 */
export function expectedHashes(target) {
  return HASH_SPACE / (target + 1n);
}

/** Zero bits at the front of a hash as explorers show it. */
export function leadingZeroBits(digest) {
  let zeros = 0;
  for (let i = digest.length - 1; i >= 0; i--) {
    if (digest[i] === 0) {
      zeros += 8;
      continue;
    }
    zeros += Math.clz32(digest[i]) - 24;
    break;
  }
  return zeros;
}
