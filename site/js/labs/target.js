// Chapter 3: what "small enough" means. The reader sets how small a hash has to be and tries for
// one. Every try is the double SHA-256 of 80 fresh random bytes.

import { hexToBytes, reversed } from "../lib/bytes.js";
import { formatInt, formatOneIn, formatStamp } from "../lib/format.js";
import { GENESIS_HASH_DISPLAY, HEADER_LENGTH, digestsOf } from "../lib/header.js";
import { getTipOrSnapshot } from "../lib/mempool.js";
import {
  GENESIS_BITS,
  HASH_SPACE,
  bitsToTarget,
  chancePerHash,
  expectedHashes,
  leadingZeroBits,
  meetsTarget,
} from "../lib/target.js";
import { createBits } from "../ui/bits.js";
import { debounce, el, part, setParts, setText } from "../ui/dom.js";

const BATCH = 1000;
const MOST_RANDOM_BYTES = 65_536; // what a browser gives in one call

/** How many zeros at the front every winning hash has. */
const zerosRequired = (target) => 256 - (target === 0n ? 0 : target.toString(2).length);
/** The same as a position on the slider, with the part between two steps. */
const zerosExact = (target) => Math.log2(Number(expectedHashes(target)));
/** A clear tile is a zero bit. This stage uses the one name, the one on its slider. */
const clearTiles = (n) => `${n || "no"}\u00a0clear\u00a0tile${n === 1 ? "" : "s"}`;

/** Hashes `count` inputs of 80 random bytes. */
function tryHashes(count) {
  const inputs = new Uint8Array(HEADER_LENGTH * count);
  for (let at = 0; at < inputs.length; at += MOST_RANDOM_BYTES) {
    crypto.getRandomValues(inputs.subarray(at, at + MOST_RANDOM_BYTES));
  }
  return digestsOf(inputs);
}

/** True when a is the smaller number. Both least significant byte first. */
function isLower(a, b) {
  for (let i = 31; i >= 0; i--) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

export function init(root) {
  const slider = part(root, "zeros");
  const level = part(root, "level");
  const odds = part(root, "odds");
  const say = part(root, "say");
  const bitsBox = part(root, "bits");
  const network = part(root, "network");
  const genesis = part(root, "genesis");
  const tryOne = part(root, "try");
  const tryMany = part(root, "many");
  const stamp = part(root, "stamp");
  const chip = part(root, "chip");
  const grid = createBits(bitsBox);
  bitsBox.setAttribute("role", "img");

  let target = 0n;
  let wins = 0;
  let tries = 0;
  let digest = reversed(hexToBytes(GENESIS_HASH_DISPLAY));
  let isBlock0 = true;
  /** The result line still talks about the target before this one. */
  let behind = false;

  function showHash() {
    const required = zerosRequired(target);
    // The zone is what the target asks for. A win gets the band, around all of its clear run.
    const band = meetsTarget(digest, target) ? leadingZeroBits(digest) : 0;
    grid.paint(reversed(digest), { zone: required, band });
    bitsBox.setAttribute(
      "aria-label",
      `The 256 bits of ${isBlock0 ? "the hash of block\u00a00" : "your hash"}. It starts with ` +
        `${clearTiles(leadingZeroBits(digest))}. The first ${required} must be clear.`,
    );
  }

  /** How the tries at this target have gone. Before the first win, "a miss" has said it. */
  const tally = () => (wins === 0 ? "" : ` ${formatInt(wins)} of ${formatInt(tries)} won.`);

  /** Judges the hash on show, as parts of a sentence. `drawn` is true right after "Try a hash". */
  function verdict(drawn = false) {
    const required = zerosRequired(target);
    const zeros = leadingZeroBits(digest);
    const won = meetsTarget(digest, target);
    if (required === 0) return ["Nothing has to be clear, so every hash wins."];
    const count = el("strong", { text: clearTiles(zeros) });
    const close = !won && zeros >= required;
    if (drawn) {
      if (close) return ["A miss: ", count, ", but still above the target."];
      return [`A ${won ? "win" : "miss"}. It starts with `, count, `.${tally()}`];
    }
    const whose = isBlock0 ? "Block\u00a00's hash" : "This hash";
    const start = `${whose} starts with ${clearTiles(zeros)}`;
    if (close) return [`${start}, but is still above the target.`];
    return [`${start}, so it ${won ? "wins" : "misses"} here.`];
  }

  function tell(parts) {
    behind = false;
    setParts(say, parts);
  }

  // A drag passes many targets. The result line, which is read aloud, waits for the last one.
  const catchUp = debounce(() => {
    if (behind) tell(verdict());
  }, 300);

  /** Sets a new target and judges the hash on show against it. */
  function setTarget(next, mark = null) {
    target = next;
    const required = zerosRequired(target);
    const chance = formatOneIn(chancePerHash(target));
    const share = chance.startsWith("1 in") ? `${chance} hashes wins` : "every hash wins";
    let name = "";
    if (mark) name = mark === genesis ? "Block\u00a00's target, " : "The network's target, ";
    genesis.setAttribute("aria-pressed", String(mark === genesis));
    network.setAttribute("aria-pressed", String(mark === network));
    wins = 0;
    tries = 0;
    setText(level, String(required));
    setText(odds, share[0].toUpperCase() + share.slice(1));
    slider.setAttribute("aria-valuetext", `${name}${required}, ${share}`);
    showHash();
    behind = true;
    catchUp();
  }

  function fromSlider() {
    setTarget(HASH_SPACE / (1n << BigInt(slider.value)) - 1n);
  }

  /** Puts the slider at a real target, which can sit between two of its steps. */
  function fromBits(bits, mark) {
    const real = bitsToTarget(bits);
    slider.value = String(Math.floor(zerosExact(real)));
    setTarget(real, mark);
  }

  const placeMark = (mark, bits) => {
    const share = Math.min(1, zerosExact(bitsToTarget(bits)) / Number(slider.max));
    mark.style.setProperty("--at", share.toFixed(4));
  };

  slider.addEventListener("input", fromSlider);
  genesis.addEventListener("click", () => fromBits(GENESIS_BITS, genesis));

  tryOne.addEventListener("click", () => {
    [digest] = tryHashes(1);
    isBlock0 = false;
    tries += 1;
    if (meetsTarget(digest, target)) wins += 1;
    showHash();
    tell(verdict(true));
  });

  tryMany.addEventListener("click", () => {
    const drawn = tryHashes(BATCH);
    const won = drawn.filter((d) => meetsTarget(d, target)).length;
    digest = drawn.reduce((low, d) => (isLower(d, low) ? d : low));
    isBlock0 = false;
    tries += BATCH;
    wins += won;
    showHash();
    tell([
      el("strong", { text: won === 0 ? "None" : formatInt(won) }),
      ` of ${formatInt(BATCH)} tries won. The best starts with ${clearTiles(leadingZeroBits(digest))}.`,
    ]);
  });

  placeMark(genesis, GENESIS_BITS);
  fromSlider();
  tell(verdict());
  for (const control of [slider, genesis, tryOne, tryMany]) control.disabled = false;

  // Not awaited: the lab is ready without it.
  getTipOrSnapshot().then((tip) => {
    placeMark(network, tip.bits);
    network.hidden = false;
    network.addEventListener("click", () => fromBits(tip.bits, network));
    setText(stamp, `Network: ${formatStamp(tip.height, tip.time)}`);
    setText(chip, tip.live ? "Live" : "Snapshot");
    chip.classList.toggle("chip--live", tip.live);
    chip.hidden = false;
  });
}
