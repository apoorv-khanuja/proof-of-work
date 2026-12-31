// Chapter 2: the 80 bytes of a block header, field by field, and the hash they give.

import { hexToBytes, reversed } from "../lib/bytes.js";
import { formatDate, formatInt, formatStamp, hex32 } from "../lib/format.js";
import {
  GENESIS_HEADER_HEX,
  HEADER_FIELDS,
  headerDigest,
  parseHeader,
  serializeHeader,
} from "../lib/header.js";
import { getTipOrSnapshot } from "../lib/mempool.js";
import { bitsToTarget, leadingZeroBits, meetsTarget } from "../lib/target.js";
import { createBits } from "../ui/bits.js";
import { el, part, setParts, setText } from "../ui/dom.js";

const genesisHeader = parseHeader(hexToBytes(GENESIS_HEADER_HEX));
const GENESIS = { height: 0, header: genesisHeader, time: genesisHeader.time };

/** A number that belongs to the words before it never starts a line. */
const blockName = (height) => `block\u00a0${formatInt(height)}`;

/** What a field says, in one sentence. The nonce has none: its sentence is the hash. */
const DESCRIBE = {
  version: ({ version }) =>
    version >= 0 && version < 1000
      ? `Version ${formatInt(version)}: which set of block rules the miner was using.`
      : `Version 0x${hex32(version)}: switches that can signal support for new rules.`,
  prevHash: (_, height) =>
    height === 0
      ? "Previous block hash: all zeros, because block\u00a00 has no block before it."
      : "Previous block hash: the link that makes the blocks a chain.",
  merkleRoot: () => "Merkle root: one fingerprint for all the payments in the block.",
  time: ({ time }) => `Time, ${formatDate(time).replace(/ /g, "\u00a0")}: when the miner says the block was made.`,
  bits: ({ bits }) => `Bits 0x${hex32(bits)}: how small the hash has to be, written short.`,
};

export function init(root) {
  const map = part(root, "map");
  const say = part(root, "say");
  const stamp = part(root, "stamp");
  const chip = part(root, "chip");
  const hint = part(root, "hint");
  const up = part(root, "up");
  const reset = part(root, "reset");
  const bitsBox = part(root, "bits");
  const grid = createBits(bitsBox);
  bitsBox.setAttribute("role", "img");
  const fieldInputs = new Map(
    [...map.querySelectorAll("[data-field]")].map((input) => [input.value, input]),
  );
  const blockInputs = [...root.querySelectorAll("[data-block]")];

  let block = GENESIS;
  let nonce = block.header.nonce;
  /** Counts block choices, so a slow answer cannot replace a newer choice. */
  let choice = 0;

  // One cell per byte, in order. The runs in the page already sit in header order.
  const cells = [];
  for (const run of map.querySelectorAll(".header__bytes")) {
    const count = run.textContent.trim().split(/\s+/).length;
    const spans = Array.from({ length: count }, () => el("span"));
    run.replaceChildren(...spans);
    cells.push(...spans);
  }

  // The bytes of each field, for a screen reader. The cells themselves are too many to read out.
  const raws = new Map();
  for (const { key } of HEADER_FIELDS) {
    const id = `header-bytes-${key}`;
    const raw = el("span", { class: "vh", id });
    map.append(raw);
    raws.set(key, raw);
    fieldInputs.get(key).setAttribute("aria-describedby", id);
  }

  const chosenField = () => HEADER_FIELDS.find(({ key }) => fieldInputs.get(key).checked)?.key ?? "nonce";

  /** Paints everything that follows from the block and the nonce. */
  function show(lead = "") {
    const header = { ...block.header, nonce };
    const bytes = serializeHeader(header);
    const digest = headerDigest(bytes);
    const zeros = leadingZeroBits(digest);
    const original = nonce === block.header.nonce;

    const pairs = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
    pairs.forEach((pair, i) => setText(cells[i], pair));
    for (const { key, offset, length } of HEADER_FIELDS) {
      setText(raws.get(key), `The bytes: ${pairs.slice(offset, offset + length).join(" ")}.`);
    }

    const shown = reversed(digest);
    const won = meetsTarget(digest, bitsToTarget(header.bits));
    grid.paint(shown, { band: won ? zeros : 0 });
    const zeroText = `${zeros || "no"}\u00a0zero\u00a0bit${zeros === 1 ? "" : "s"}`;
    bitsBox.setAttribute("aria-label", `The 256 bits of the hash. It starts with ${zeroText}.`);

    let verdict = "Not a block.";
    if (original) verdict = `This is ${blockName(block.height)}.`;
    else if (won) verdict = "Small enough to be a block.";
    const zerosNow = el("strong", { text: zeroText });
    const about = DESCRIBE[chosenField()]?.(header, block.height);
    if (lead || about) setParts(say, [lead || about]);
    else setParts(say, [`Nonce ${formatInt(nonce)}: the hash starts with `, zerosNow, `. ${verdict}`]);
    reset.setAttribute("aria-disabled", String(original));
  }

  function setNonce(next) {
    nonce = next >>> 0;
    fieldInputs.get("nonce").checked = true;
    show();
  }

  function useBlock(next, chipText, live, lead) {
    hint.hidden ||= next !== GENESIS;
    block = next;
    nonce = block.header.nonce;
    setText(stamp, formatStamp(block.height, block.time));
    chip.hidden = !chipText;
    chip.classList.toggle("chip--live", live);
    setText(chip, chipText);
    show(lead);
  }

  async function chooseBlock(which) {
    const mine = ++choice;
    if (which === "genesis") {
      useBlock(GENESIS, "", false);
      return;
    }
    // Block 0 stays in place until the answer is here, so nothing jumps.
    chip.hidden = true;
    setText(stamp, "Fetching the latest block");
    const tip = await getTipOrSnapshot();
    if (mine !== choice) return;
    if (tip.live) useBlock(tip, "Live", true);
    else {
      useBlock(
        tip,
        "Snapshot",
        false,
        "The latest block is unavailable right now. Here is a saved one.",
      );
    }
  }

  map.addEventListener("change", () => {
    hint.hidden = true; // the reader has found out
    show();
  });
  for (const input of blockInputs) {
    input.addEventListener("change", () => chooseBlock(input.value));
  }
  up.addEventListener("click", () => setNonce(nonce + 1));
  reset.addEventListener("click", () => {
    if (nonce !== block.header.nonce) setNonce(block.header.nonce);
  });

  for (const control of [part(root, "blocks"), map, up]) control.disabled = false;

  // A browser may bring back an earlier choice on reload.
  show();
  const chosen = blockInputs.find((input) => input.checked);
  if (chosen && chosen.value !== "genesis") chooseBlock(chosen.value);
}
