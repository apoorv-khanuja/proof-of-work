// The only file on the page that talks to the network. It asks the public mempool.space API for
// a block header and trusts nothing it gets back: every header is hashed again here, and it must
// give the hash we asked for and meet the target in its own bits. A header does not say how high
// it is or whether a newer one exists, so those two are mempool.space's word. The newest block
// must also be no older, no lower and not much easier than the one saved with the page, no higher
// than the time since then allows, and close to the reader's own clock, so an old block, a cheap
// fake or a made-up height cannot pass for it.
// Tested in tests/unit/mempool.test.js without a network.

import { hexToBytes } from "./bytes.js";
import {
  HEADER_LENGTH,
  digestToDisplay,
  headerDigest,
  headerHashDisplay,
  parseHeader,
} from "./header.js";
import { SNAPSHOT_TIP } from "./snapshot.js";
import { POW_LIMIT, bitsToTarget, difficultyFromBits, meetsTarget } from "./target.js";

const BASE = "https://mempool.space/api";
const TIMEOUT_MS = 8000;
/** After a failure, calls within this time get the same answer instead of a new request. */
const RETRY_AFTER_MS = 5000;
/** At one block every ten minutes this is about 190 years of blocks: plenty, and still a check. */
const MAX_HEIGHT = 10_000_000;

/**
 * @typedef {object} ChainBlock
 * @property {number} height
 * @property {string} hash        Display hex.
 * @property {string} headerHex   160 hex characters.
 * @property {import("./header.js").Header} header
 * @property {number} time        header.time
 * @property {number} bits        header.bits
 * @property {number} difficulty  difficultyFromBits(bits)
 */

/** The longest answer read, in bytes. A hash, a header or one block's details is far shorter. */
export const MAX_ANSWER_BYTES = 65_536;

/** The text of an answer, or an error as soon as it is longer than any honest one. */
export async function readSmall(response, most = MAX_ANSWER_BYTES) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.length;
    if (size > most) {
      reader.cancel().catch(() => {});
      throw new Error("The answer is too long");
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** A block hash as sent by the API, checked and in lower case. */
export function checkHash(text) {
  const hash = typeof text === "string" ? text.trim().toLowerCase() : "";
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("Not a block hash");
  return hash;
}

/** A block height: a whole number in a sane range. */
export function checkHeight(value) {
  if (!Number.isInteger(value) || value < 0 || value > MAX_HEIGHT) {
    throw new Error("Not a block height");
  }
  return value;
}

/**
 * Turns an API answer into a block, or throws. Pure.
 * @param {string} hash       The hash we asked for, display hex.
 * @param {string} headerText The header as hex text.
 * @param {any} info          The parsed JSON of GET /block/:hash.
 * @returns {ChainBlock}
 */
export function verifyBlock(hash, headerText, info) {
  const wanted = checkHash(hash);
  const headerHex = typeof headerText === "string" ? headerText.trim().toLowerCase() : "";
  if (headerHex.length !== HEADER_LENGTH * 2 || !/^[0-9a-f]+$/.test(headerHex)) {
    throw new Error("Not an 80-byte header");
  }
  const bytes = hexToBytes(headerHex);
  const digest = headerDigest(bytes);
  if (digestToDisplay(digest) !== wanted) throw new Error("The header does not give this hash");
  const header = parseHeader(bytes);
  const target = bitsToTarget(header.bits);
  if (target > POW_LIMIT) throw new Error("The target is easier than Bitcoin allows");
  if (!meetsTarget(digest, target)) throw new Error("The hash does not meet its target");
  if (info === null || typeof info !== "object" || info.id !== wanted) {
    throw new Error("The block details are for another block");
  }
  return {
    height: checkHeight(info.height),
    hash: wanted,
    headerHex,
    header,
    time: header.time,
    bits: header.bits,
    difficulty: difficultyFromBits(header.bits),
  };
}

/** A target may be this many times easier than the saved one and still pass for the network's. */
const TIP_EASIER_BY = 16n;

/**
 * Blocks come about ten minutes apart. This allows one a minute since the saved block, plus a
 * day's worth, because the times miners write can be a few hours off.
 */
const TIP_SECONDS_PER_BLOCK = 60;
const TIP_SPARE_BLOCKS = 144;

/**
 * How far the newest block's time may be from the reader's clock, in seconds. A day without a block
 * does not happen, and Bitcoin itself refuses a block dated more than two hours ahead. A reader whose
 * clock is wrong gets the snapshot.
 */
const TIP_MAX_BEHIND = 24 * 3600;
const TIP_MAX_AHEAD = 2 * 3600;

/**
 * Checks that a verified block can be the newest one, or throws. Pure.
 * @param {ChainBlock} block
 * @param {number} now  The reader's clock in milliseconds, as Date.now() gives it.
 * @returns {ChainBlock} The same block.
 */
export function checkTip(block, now) {
  const saved = snapshotBlock();
  if (block.height < saved.height) throw new Error("The newest block is lower than the saved one");
  if (block.time < saved.time) throw new Error("The newest block is older than the saved one");
  const most = saved.height + (block.time - saved.time) / TIP_SECONDS_PER_BLOCK + TIP_SPARE_BLOCKS;
  if (block.height > most) throw new Error("The newest block is higher than the time allows");
  if (bitsToTarget(block.bits) > bitsToTarget(saved.bits) * TIP_EASIER_BY) {
    throw new Error("The newest block is far easier than the saved one");
  }
  // Written so that a clock that is not a number fails too.
  const behind = now / 1000 - block.time;
  if (!(behind <= TIP_MAX_BEHIND)) throw new Error("The newest block is far behind the clock");
  if (!(behind >= -TIP_MAX_AHEAD)) throw new Error("The newest block is far ahead of the clock");
  return block;
}

/** The newest block saved with the page, through the same checks as a fetched one. */
export function snapshotBlock() {
  const { height, headerHex } = SNAPSHOT_TIP;
  const hash = headerHashDisplay(hexToBytes(headerHex));
  return verifyBlock(hash, headerHex, { id: hash, height });
}

/**
 * A client with its own cache. The page uses the one below; tests make their own.
 * @param {{ fetchImpl?: typeof fetch, now?: () => number, timeoutMs?: number }} [options]
 */
export function createClient({
  fetchImpl = (...args) => fetch(...args),
  now = () => Date.now(),
  timeoutMs = TIMEOUT_MS,
} = {}) {
  // Any failure cancels the request, so an answer that never ends is not left arriving. Two requests
  // that share one `abort` are cancelled together.
  async function getText(path, abort = new AbortController()) {
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    try {
      const response = await fetchImpl(BASE + path, {
        signal: abort.signal,
        referrerPolicy: "no-referrer",
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`mempool.space answered ${response.status}`);
      return await readSmall(response);
    } catch (error) {
      abort.abort();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function getBlock(hash) {
    const both = new AbortController();
    const [headerText, infoText] = await Promise.all([
      getText(`/block/${hash}/header`, both),
      getText(`/block/${hash}`, both),
    ]);
    return verifyBlock(hash, headerText, JSON.parse(infoText));
  }

  /** @type {Map<string, { promise: Promise<ChainBlock>, failedAt: number | null }>} */
  const cache = new Map();
  function once(key, load) {
    const known = cache.get(key);
    if (known && (known.failedAt === null || now() - known.failedAt < RETRY_AFTER_MS)) {
      return known.promise;
    }
    const entry = { promise: load(), failedAt: null };
    entry.promise.catch(() => {
      entry.failedAt = now();
    });
    cache.set(key, entry);
    return entry.promise;
  }

  const getTip = () =>
    once("tip", async () =>
      checkTip(await getBlock(checkHash(await getText("/blocks/tip/hash"))), now()),
    );

  return {
    /** @type {() => Promise<ChainBlock>} */
    getTip,
    /** @type {() => Promise<ChainBlock & { live: boolean }>} */
    getTipOrSnapshot: () =>
      getTip().then(
        (block) => ({ ...block, live: true }),
        () => ({ ...snapshotBlock(), live: false }),
      ),
    /** @type {(height: number) => Promise<ChainBlock>} */
    getBlockAtHeight: (height) =>
      once(`height ${height}`, async () => {
        checkHeight(height);
        const block = await getBlock(checkHash(await getText(`/block-height/${height}`)));
        if (block.height !== height) throw new Error("The block is at another height");
        return block;
      }),
  };
}

const client = createClient();

/**
 * The newest block. One request chain per page load (cached promise). Rejects if unreachable or
 * if the data fails its checks; a call more than a few seconds after a failure tries again.
 * @returns {Promise<ChainBlock>}
 */
export function getTip() {
  return client.getTip();
}

/**
 * The newest block when it can be reached and passes its checks (`live: true`), otherwise the
 * block saved with the page (`live: false`). Never rejects. Label the saved one "Snapshot".
 * @returns {Promise<ChainBlock & { live: boolean }>}
 */
export function getTipOrSnapshot() {
  return client.getTipOrSnapshot();
}

/**
 * The block at a height, same shape and checks. Cached per height.
 * @param {number} height
 * @returns {Promise<ChainBlock>}
 */
export function getBlockAtHeight(height) {
  return client.getBlockAtHeight(height);
}
