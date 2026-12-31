import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { bytesToHex, hexToBytes } from "../../site/js/lib/bytes.js";
import {
  GENESIS_HASH_DISPLAY,
  GENESIS_HEADER_HEX,
  headerHashDisplay,
  parseHeader,
  serializeHeader,
} from "../../site/js/lib/header.js";
import {
  MAX_ANSWER_BYTES,
  checkHash,
  checkHeight,
  checkTip,
  createClient as makeClient,
  readSmall,
  snapshotBlock,
  verifyBlock,
} from "../../site/js/lib/mempool.js";
import { SNAPSHOT_TIP } from "../../site/js/lib/snapshot.js";

const HASH = GENESIS_HASH_DISPLAY;
const info = { id: HASH, height: 0 };

/** A fetch that answers from a table of path -> body and counts its calls. */
function fakeFetch(table) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const path = url.replace("https://mempool.space/api", "");
    calls.push({ path, options });
    if (!(path in table)) throw new TypeError("Failed to fetch");
    const body = table[path];
    if (typeof body === "number") return new Response("no", { status: body });
    return new Response(typeof body === "string" ? body : JSON.stringify(body));
  };
  return { fetchImpl, calls };
}

const genesisTable = () => ({
  "/blocks/tip/hash": HASH,
  "/block-height/0": HASH,
  [`/block/${HASH}/header`]: GENESIS_HEADER_HEX,
  [`/block/${HASH}`]: info,
});

test("block 0 passes and is decoded from its own bytes", () => {
  const block = verifyBlock(HASH, `${GENESIS_HEADER_HEX}\n`, info);
  assert.deepEqual(block, {
    height: 0,
    hash: HASH,
    headerHex: GENESIS_HEADER_HEX,
    header: parseHeader(hexToBytes(GENESIS_HEADER_HEX)),
    time: 1231006505,
    bits: 0x1d00ffff,
    difficulty: 1,
  });
});

test("one changed byte anywhere is rejected", () => {
  for (let i = 0; i < 80; i++) {
    const bytes = hexToBytes(GENESIS_HEADER_HEX);
    bytes[i] ^= 1;
    assert.throws(() => verifyBlock(HASH, bytesToHex(bytes), info), /does not give this hash/);
  }
});

test("wrong lengths, non-hex and non-text headers are rejected", () => {
  const bad = ["", GENESIS_HEADER_HEX.slice(2), `${GENESIS_HEADER_HEX}00`, `zz${GENESIS_HEADER_HEX.slice(2)}`, null, undefined, 7, {}];
  for (const text of bad) assert.throws(() => verifyBlock(HASH, text, info), /Not an 80-byte header/);
});

test("a hash that does not match is rejected", () => {
  assert.throws(() => verifyBlock("0".repeat(64), GENESIS_HEADER_HEX, info), /does not give this hash/);
  for (const hash of ["", HASH.slice(1), `${HASH}0`, `g${HASH.slice(1)}`, null, 5]) {
    assert.throws(() => checkHash(hash), /Not a block hash/);
  }
  assert.equal(checkHash(`${HASH.toUpperCase()}\n`), HASH);
});

test("a header that hashes correctly but proves no work is rejected", () => {
  const h = parseHeader(hexToBytes(GENESIS_HEADER_HEX));
  const noWork = serializeHeader({ ...h, nonce: h.nonce + 1 });
  const a = headerHashDisplay(noWork);
  assert.throws(() => verifyBlock(a, bytesToHex(noWork), { id: a, height: 1 }), /does not meet/);
  // Claiming an easier target than Bitcoin's limit does not help, nor does a broken one.
  const easy = serializeHeader({ ...h, bits: 0x207fffff });
  const b = headerHashDisplay(easy);
  assert.throws(() => verifyBlock(b, bytesToHex(easy), { id: b, height: 1 }), /easier than/);
  const broken = serializeHeader({ ...h, bits: 0 });
  const c = headerHashDisplay(broken);
  assert.throws(() => verifyBlock(c, bytesToHex(broken), { id: c, height: 1 }), /compact target/);
});

test("the details must be for the same block, with a sane height", () => {
  for (const wrong of [null, "x", {}, { id: "0".repeat(64), height: 0 }]) {
    assert.throws(() => verifyBlock(HASH, GENESIS_HEADER_HEX, wrong), /another block/);
  }
  for (const height of [-1, 1.5, "0", null, undefined, NaN, 1e9]) {
    assert.throws(() => checkHeight(height), /Not a block height/);
    assert.throws(() => verifyBlock(HASH, GENESIS_HEADER_HEX, { id: HASH, height }), /Not a block height/);
  }
});

const saved = snapshotBlock();
/** An hour after the saved block, on the reader's clock. */
const NOW = (saved.time + 3600) * 1000;
const createClient = (options) => makeClient({ now: () => NOW, ...options });
const tipTable = (height = saved.height) => ({
  "/blocks/tip/hash": saved.hash,
  [`/block/${saved.hash}/header`]: saved.headerHex,
  [`/block/${saved.hash}`]: { id: saved.hash, height },
});

test("the newest block may not be lower, older or far easier than the saved one", () => {
  assert.equal(checkTip(saved, NOW), saved);
  const later = { ...saved, height: saved.height + 1, time: saved.time + 1 };
  assert.equal(checkTip(later, NOW), later);
  assert.throws(() => checkTip({ ...later, height: saved.height - 1 }, NOW), /lower/);
  assert.throws(() => checkTip({ ...later, time: saved.time - 1 }, NOW), /older/);
  // Compact bits: one more length byte is 256 times easier. 16 times is one hex digit.
  const digits = saved.bits & 0xffffff;
  const sixteen = (((saved.bits >>> 24) + 1) << 24) | (digits >> 4);
  assert.equal(checkTip({ ...later, bits: sixteen }, NOW).bits, sixteen);
  assert.throws(() => checkTip({ ...later, bits: sixteen + 1 }, NOW), /far easier/);
  assert.throws(() => checkTip({ ...later, bits: 0x1d00ffff }, NOW), /far easier/);
});

test("the newest block may not be higher than the time since the saved one allows", () => {
  const after = (seconds, height) =>
    checkTip({ ...saved, time: saved.time + seconds, height: saved.height + height }, (saved.time + seconds) * 1000);
  // A day's spare blocks at once, then one a minute.
  assert.equal(after(0, 144).height, saved.height + 144);
  assert.throws(() => after(0, 145), /higher than the time allows/);
  assert.equal(after(3600, 204).height, saved.height + 204);
  assert.throws(() => after(3600, 205), /higher than the time allows/);
  // Ten years at the real pace passes. A true header with a made-up height does not.
  const decade = 10 * 365 * 86_400;
  assert.equal(after(decade, decade / 600).height, saved.height + decade / 600);
  assert.throws(() => checkTip({ ...saved, height: 9_000_000 }, NOW), /higher than the time allows/);
});

test("the newest block must be close to the reader's clock", async () => {
  const at = (seconds) => (saved.time + seconds) * 1000;
  const day = 24 * 3600;
  assert.equal(checkTip(saved, at(day)), saved);
  assert.throws(() => checkTip(saved, at(day) + 1), /far behind the clock/);
  assert.equal(checkTip(saved, at(-7200)), saved);
  assert.throws(() => checkTip(saved, at(-7200) - 1), /far ahead of the clock/);
  for (const broken of [NaN, undefined]) assert.throws(() => checkTip(saved, broken), /clock/);
  // The client uses its own clock, and falls back to the snapshot.
  const live = async (now) => (await createClient({ ...fakeFetch(tipTable()), now: () => now }).getTipOrSnapshot()).live;
  assert.deepEqual([await live(at(day)), await live(at(day) + 1)], [true, false]);
  assert.deepEqual([await live(at(-7200)), await live(at(-7200) - 1)], [true, false]);
});

test("a stale tip or an absurd height falls back to the snapshot", async () => {
  // Block 0 is a real block, but not the newest one, whatever height it claims.
  const old = { ...genesisTable(), [`/block/${HASH}`]: { id: HASH, height: 999_999 } };
  await assert.rejects(createClient(fakeFetch(old)).getTip(), /older/);
  assert.equal((await createClient(fakeFetch(old)).getTipOrSnapshot()).live, false);
  await assert.rejects(createClient(fakeFetch(tipTable(saved.height - 1))).getTip(), /lower/);
  await assert.rejects(createClient(fakeFetch(tipTable(9_000_000))).getTip(), /higher than/);
  assert.deepEqual(await createClient(fakeFetch(tipTable(9_000_000))).getTipOrSnapshot(), { ...saved, live: false });
  await assert.rejects(createClient(fakeFetch(tipTable(1e9))).getTip(), /Not a block height/);
  assert.equal((await createClient(fakeFetch(tipTable(1e9))).getTipOrSnapshot()).live, false);
});

test("getTip makes one request chain, privately, and remembers it", async () => {
  const { fetchImpl, calls } = fakeFetch(tipTable());
  const client = createClient({ fetchImpl });
  const [a, b] = await Promise.all([client.getTip(), client.getTip()]);
  assert.equal(a, b);
  assert.equal(await client.getTip(), a);
  assert.equal(a.hash, saved.hash);
  assert.equal(calls.length, 3);
  for (const { options } of calls) {
    assert.equal(options.credentials, "omit");
    assert.equal(options.referrerPolicy, "no-referrer");
  }
});

test("a failure is held briefly, then retried", async () => {
  const table = {};
  const { fetchImpl, calls } = fakeFetch(table);
  let time = NOW;
  const client = createClient({ fetchImpl, now: () => time });
  await assert.rejects(client.getTip());
  await assert.rejects(client.getTip());
  assert.equal(calls.length, 1);
  Object.assign(table, tipTable());
  time += 6000;
  assert.equal((await client.getTip()).height, saved.height);
});

test("getTipOrSnapshot is live when it can be, and says when it is not", async () => {
  const live = await createClient(fakeFetch(tipTable())).getTipOrSnapshot();
  assert.equal(live.live, true);
  assert.equal(live.hash, saved.hash);

  const fallback = { ...saved, live: false };
  assert.equal(saved.height, SNAPSHOT_TIP.height);
  assert.equal(saved.headerHex, SNAPSHOT_TIP.headerHex);
  assert.deepEqual(await createClient(fakeFetch({})).getTipOrSnapshot(), fallback);
  // A tip that fails its checks is no better than no tip.
  const forged = { ...tipTable(), [`/block/${saved.hash}/header`]: GENESIS_HEADER_HEX };
  assert.deepEqual(await createClient(fakeFetch(forged)).getTipOrSnapshot(), fallback);
});

test("getBlockAtHeight checks its input and the answer", async () => {
  const { fetchImpl, calls } = fakeFetch({ ...genesisTable(), "/block-height/5": HASH });
  const client = createClient({ fetchImpl });
  assert.equal((await client.getBlockAtHeight(0)).hash, HASH);
  await client.getBlockAtHeight(0);
  assert.equal(calls.length, 3);
  await assert.rejects(client.getBlockAtHeight(5), /another height/);
  const before = calls.length;
  await assert.rejects(client.getBlockAtHeight("../x"), /Not a block height/);
  assert.equal(calls.length, before);
});

test("error answers, broken JSON and silence all reject", async () => {
  const refused = fakeFetch({ "/blocks/tip/hash": 503 });
  await assert.rejects(createClient(refused).getTip(), /503/);
  const garbled = fakeFetch({ ...tipTable(), [`/block/${saved.hash}`]: "<html>" });
  await assert.rejects(createClient(garbled).getTip(), SyntaxError);
  const silent = (url, { signal }) =>
    new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  await assert.rejects(createClient({ fetchImpl: silent, timeoutMs: 10 }).getTip(), { name: "AbortError" });
});

test("an answer longer than any honest one is dropped while it arrives", async () => {
  let sent = 0;
  let stopped = false;
  const endless = () =>
    new Response(
      new ReadableStream({
        pull(controller) {
          sent += 4096;
          controller.enqueue(new Uint8Array(4096).fill(97));
        },
        cancel() {
          stopped = true;
        },
      }),
    );
  await assert.rejects(createClient({ fetchImpl: async () => endless() }).getTip(), /too long/);
  assert.ok(stopped);
  assert.ok(sent < 2 * MAX_ANSWER_BYTES);
  // The limit itself passes, and characters cut in two by the network come out whole.
  const longest = "é".repeat(MAX_ANSWER_BYTES / 2);
  assert.equal(await readSmall(new Response(longest)), longest);
  await assert.rejects(readSmall(new Response(`${longest}x`)), /too long/);
});

test("requests carry nothing about the reader and follow no redirect", async () => {
  const seen = [];
  const fetchImpl = async (_, options) => {
    seen.push(options);
    return new Response("no", { status: 500 });
  };
  await assert.rejects(createClient({ fetchImpl }).getTip());
  const { credentials, referrerPolicy, redirect, cache } = seen[0];
  assert.deepEqual({ credentials, referrerPolicy, redirect, cache }, { credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", cache: "no-store" });
});

test("an error answer that never ends is cancelled, not left arriving", async () => {
  // A real server and a real fetch, on this machine only.
  const closed = [];
  const server = createServer((_, response) => {
    response.writeHead(500);
    const more = setInterval(() => response.write("x".repeat(1024)), 5);
    closed.push(once(response, "close").then(() => clearInterval(more)));
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  try {
    const local = `http://127.0.0.1:${server.address().port}/`;
    const fetchImpl = (_, { signal }) => fetch(local, { signal });
    await assert.rejects(createClient({ fetchImpl }).getTip(), /answered 500/);
    const late = new Promise((_, reject) => setTimeout(reject, 2000, new Error("still open")).unref());
    await Promise.race([Promise.all(closed), late]);
    assert.equal(closed.length, 1);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("when one of two requests fails, the other is cancelled with it", async () => {
  const signals = [];
  const fetchImpl = async (url, { signal }) => {
    if (url.endsWith("/hash")) return new Response(saved.hash);
    signals.push(signal);
    if (url.endsWith("/header")) return new Response("no", { status: 404 });
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  };
  await assert.rejects(createClient({ fetchImpl }).getTip(), /answered 404/);
  assert.deepEqual(signals.map((s) => s.aborted), [true, true]);
});
