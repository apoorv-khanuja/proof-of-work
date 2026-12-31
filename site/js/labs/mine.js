// Chapter 4: a real miner. A worker changes the nonce and hashes until a practice block's hash
// is at or below the target. The mining itself is in lib/miner.js.

import { bytesToHex, reversed, utf8 } from "../lib/bytes.js";
import { formatDuration, formatInt, formatSig, formatStamp, formatWords } from "../lib/format.js";
import { GENESIS_HASH_DISPLAY, digestToDisplay, headerDigest, serializeHeader } from "../lib/header.js";
import { getTipOrSnapshot } from "../lib/mempool.js";
import { createMiningLoop } from "../lib/miner.js";
import { sha256d } from "../lib/sha256.js";
import { bitsToTarget, expectedHashes, leadingZeroBits, meetsTarget, targetToBits } from "../lib/target.js";
import { createBits } from "../ui/bits.js";
import { el, part, reducedMotion, setParts, setText } from "../ui/dom.js";
import { keepFound } from "../ui/found.js";
import { startMinerWorker } from "../ui/miner-worker.js";

/** Under reduced motion the live numbers change this often at most, in milliseconds. */
const CALM_MS = 1000;

/**
 * Somewhere to mine: a worker, or this thread in small slices if a worker cannot run here.
 * @param {(message: any) => void} onMessage
 * @returns {(message: object) => void} Sends a message to the miner.
 */
function createHost(onMessage) {
  const onThisThread = () =>
    createMiningLoop({
      send: onMessage,
      defer: (fn) => setTimeout(fn, 0),
      now: () => performance.now(),
      sliceMs: 8,
    });

  let worker;
  try {
    worker = startMinerWorker();
  } catch {
    return onThisThread();
  }
  let deliver = (message) => worker.postMessage(message);
  let sent = [];
  worker.onmessage = (event) => {
    sent = null; // it works, so there is nothing to replay
    onMessage(event.data);
  };
  worker.onerror = (event) => {
    if (!sent) return;
    event.preventDefault();
    worker.terminate();
    deliver = onThisThread();
    for (const message of sent) deliver(message);
    sent = null;
  };
  return (message) => {
    sent?.push(message);
    deliver(message);
  };
}

export function init(root) {
  const message = /** @type {HTMLInputElement} */ (part(root, "message"));
  const level = part(root, "level");
  const go = part(root, "go");
  const say = part(root, "say");
  const grid = part(root, "bits");
  const status = part(root, "status");
  const after = part(root, "after");
  const chapter = root.closest(".chapter") ?? document;
  const { paint } = createBits(grid);

  /** @type {"ready" | "mining" | "paused" | "done"} */
  let state = "ready";
  let runId = 0;
  let zeros = 20;
  let target = 0n;
  let average = 0;
  let lastTime = 0;
  let shownAt = -Infinity;
  let shownBest = "";
  let pauseReason = "";
  let halting = false;

  /** The practice block's 80 bytes, nonce 0. The bits field is the target in compact form. */
  const buildHeader = (time) =>
    serializeHeader({
      version: 1,
      prevHash: GENESIS_HASH_DISPLAY,
      merkleRoot: digestToDisplay(sha256d(utf8(message.value))),
      time,
      bits: targetToBits(target),
      nonce: 0,
    });
  const now = () => Math.floor(Date.now() / 1000);

  const showHash = (digest, label, won = false) => {
    const run = leadingZeroBits(digest);
    setText(part(root, "label"), label);
    part(root, "label").classList.toggle("bits__run", won);
    setText(part(root, "run"), won ? "" : `${run} clear, needs ${zeros}`);
    const text = `${won} ${digestToDisplay(digest)}`;
    if (text === shownBest) return;
    shownBest = text;
    // Before a win the zone shows what the target asks for. A win gets the band instead.
    paint(reversed(digest), { zone: won ? 0 : zeros, band: won ? run : 0 });
    grid.setAttribute("aria-label", `The 256 bits of this hash. The first ${run} are zero. It needs ${zeros}.`);
  };

  /**
   * Writes the result line. A screen reader hears it from a hidden region instead, because the
   * line counts up many times a second while mining.
   */
  const tell = (...parts) => {
    setParts(say, parts);
    setText(status, say.textContent);
  };

  /** The average to two figures: "66,000", "1 million". The exact one is in the sources. */
  const averageWords = () => `about ${formatWords(Number(average.toPrecision(2))).replace(/(\.0)? /, "\u00a0")}`;

  const bold = (text) => el("strong", { text });
  const triesWords = (n) => `${formatInt(n)} ${n === 1 ? "try" : "tries"}`;
  const showCount = (tries) => setParts(say, ["Mining. ", bold(triesWords(tries)), " so far."]);

  const setState = (next) => {
    state = next;
    root.dataset.mine = next;
    const mining = next === "mining";
    go.classList.toggle("btn--primary", !mining);
    setText(go, { ready: "Start mining", mining: "Stop", paused: "Continue", done: "Mine again" }[next]);
  };

  /** Drops any run and shows the block as it is before mining: one try, with nonce 0. */
  const reset = (quiet = false) => {
    const before = state;
    if (state === "mining") host({ type: "pause" });
    halting = false;
    runId++;
    zeros = Number(level.querySelector("input:checked").value);
    target = bitsToTarget(targetToBits((1n << BigInt(256 - zeros)) - 1n));
    average = Number(expectedHashes(target));
    shownBest = "";
    const digest = headerDigest(buildHeader(now()));
    showHash(digest, "Your block, nonce 0");
    showProof(null);
    const words = meetsTarget(digest, target)
      ? "Nonce 0 already wins, which is rare. Start mining to try a fresh block."
      : `A hash with ${zeros} clear tiles takes ${averageWords()} tries on average.`;
    setText(say, words);
    // Typing changes the block, not the sentence, so there is nothing to say again.
    if (before !== "ready" || !quiet) setText(status, words);
    setState("ready");
  };

  const showReal = async (rate) => {
    if (!(rate > 0)) return;
    const tip = await getTipOrSnapshot();
    const seconds = Number(expectedHashes(bitsToTarget(tip.bits))) / rate;
    const time = formatDuration(seconds).replace(/\.0 /, " ");
    const real = part(root, "real");
    const first = real.classList.contains("is-empty");
    setText(real, time);
    real.classList.remove("is-empty");
    setText(part(chapter, "rate"), rate >= 1e6 ? formatWords(rate, 3) : formatSig(rate, 3));
    // Broken only at a dot, so a small screen never splits the date.
    const stamp = formatStamp(tip.height, tip.time).split(" · ");
    const [block, date] = stamp.map((words) => words.replaceAll(" ", "\u00a0"));
    setText(part(root, "stamp"), `${tip.live ? "Live" : "Snapshot"} · ${block} · ${date}`);
    if (first) setText(status, `${say.textContent} Mining a real block at this speed would take about ${time}.`);
  };

  /** The winning 80 bytes and their hash, in the sources. Hidden unless the block shown won. */
  const showProof = (best) => {
    const item = chapter.querySelector("[data-proof-item]");
    if (!item) return;
    item.hidden = !best;
    if (!best) return;
    const text = bytesToHex(best.header);
    setText(part(item, "nonce"), formatInt(best.nonce));
    part(item, "proof").replaceChildren(text.slice(0, 152), el("span", { class: "hex__hot", text: text.slice(152) }));
    setText(part(item, "hex"), digestToDisplay(best.digest));
  };

  const showFound = (m) => {
    halting = false;
    showHash(m.best.digest, "Winning hash", true);
    tell("Found a practice block after ", bold(triesWords(m.tries).replace(" ", "\u00a0")), `. The average is ${averageWords()}.`);
    showProof(m.best);
    after.hidden = false; // from the first win on
    keepFound({ digest: m.best.digest, tries: m.tries });
    showReal(m.rate);
    setState("done");
  };

  const showPaused = (m) => {
    halting = false;
    if (m.best) showHash(m.best.digest, "Best hash so far"); // null when stopped before one try
    if (pauseReason) tell("Paused after ", bold(triesWords(m.tries)), `, because ${pauseReason}.`);
    else tell("Stopped after ", bold(triesWords(m.tries)), ". Nothing is lost: every try has the same chance.");
    if (!after.hidden) showReal(m.rate);
    setState(pauseReason ? "paused" : "ready");
  };

  const onMessage = (m) => {
    if (m.id !== runId) return;
    if (m.type === "progress") {
      const time = performance.now();
      if (reducedMotion() && time - shownAt < CALM_MS) return;
      shownAt = time;
      showHash(m.best.digest, "Best hash so far");
      if (!halting) showCount(m.tries);
    }
    if (m.type === "found") showFound(m);
    else if (m.type === "paused") showPaused(m);
    else if (m.type === "speed") showReal(m.rate);
  };
  const host = createHost(onMessage);

  const start = () => {
    runId++;
    shownAt = -Infinity;
    // A block of its own every time, even when two runs start within one second.
    lastTime = Math.max(now(), lastTime + 1);
    showProof(null);
    setState("mining");
    tell("Mining. Same block, next nonce, hash again.");
    host({ type: "start", id: runId, header: buildHeader(lastTime), target });
  };

  /**
   * Asks the miner to stop. With a reason it is a pause the reader can pick up from. The button
   * changes when the miner answers, because the answer may be a win that came first.
   */
  const halt = (reason) => {
    if (state !== "mining" || halting) return;
    halting = true;
    pauseReason = reason;
    host({ type: "pause" });
  };

  go.addEventListener("click", () => {
    if (state === "mining") halt("");
    else if (state === "paused") {
      setState("mining");
      tell("Mining. Same block, next nonce, hash again.");
      host({ type: "resume" });
    } else start();
  });
  message.addEventListener("input", () => reset(true));
  message.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && state !== "mining") go.click();
  });
  level.addEventListener("change", () => reset());

  // Never spend a battery the reader is not watching.
  if ("IntersectionObserver" in window) {
    new IntersectionObserver((entries) => {
      if (!entries[entries.length - 1].isIntersecting) halt("you scrolled away");
    }).observe(root);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) halt("you left the page");
  });

  for (const control of [message, go, ...level.querySelectorAll("input")]) control.disabled = false;
  reset(true);
}
