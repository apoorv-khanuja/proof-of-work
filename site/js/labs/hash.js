// Chapter 1: type anything, see its SHA-256 as 256 tiles, and flip one bit.

import { bytesToHex, countBitDifferences, flipBit, readableFlips, utf8 } from "../lib/bytes.js";
import { sha256 } from "../lib/sha256.js";
import { createBits, settled, showHex } from "../ui/bits.js";
import { debounce, el, part, setParts, setText } from "../ui/dom.js";

const BITS = 256;
const COLUMNS = 32;

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function init(root) {
  const input = part(root, "input");
  const size = part(root, "size");
  const byteBits = part(root, "byte");
  const title = part(root, "title");
  const real = part(root, "chip");
  const wrong = part(root, "disagrees");
  const grid = part(root, "bits");
  const hexOut = part(root, "hex");
  const say = part(root, "say");
  const live = part(root, "live");
  const flipButton = part(root, "flip");
  const undoButton = part(root, "undo");

  const { tiles, paint } = createBits(grid, BITS);
  const { paint: paintByte } = createBits(byteBits, 8);
  // A flip runs over the fingerprint from corner to corner, so each tile knows its diagonal.
  tiles.forEach((tile, i) => {
    tile.style.setProperty("--step", String((i % COLUMNS) + Math.floor(i / COLUMNS)));
  });

  let message = utf8(input.value);
  let digest = sha256(message);
  let flip = null; // What the last flip did: its bit, and the character it turned into another.
  let flipped = null; // The message with one bit flipped, while a flip is active.
  let check = 0; // Counts renders, so a late answer about an old value is ignored.

  /** Asks the browser's own SHA-256 about the digest on show. Speaks up only if it differs. */
  const verify = debounce(async (bytes, ours, id) => {
    let theirs;
    try {
      theirs = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    } catch {
      return;
    }
    if (id === check) trust(bytesToHex(theirs) === bytesToHex(ours));
  }, 150);

  /** The stamp says "Real" unless the browser's own answer differs. */
  function trust(same) {
    real.hidden = !same;
    wrong.hidden = same;
  }

  let turns = 0;
  /** Turns the changed tiles over, once, and leaves them as they are. */
  async function turnTiles() {
    const mine = ++turns;
    const parts = [grid, byteBits];
    for (const { classList } of parts) classList.remove("is-turning");
    void grid.offsetWidth; // so that a second press starts the turn again
    for (const { classList } of parts) classList.add("is-turning");
    await Promise.all(parts.map(settled));
    if (mine === turns) for (const { classList } of parts) classList.remove("is-turning");
  }

  /** Tells a screen reader the result once the reader pauses, not at every key. */
  const announce = debounce((words) => setText(live, words), 500);

  function render() {
    const bytes = flipped ?? message;
    const value = flipped ? sha256(flipped) : digest;
    const changed = flipped ? countBitDifferences(digest, value) : 0;

    paint(value, { flips: flipped ? digest : null });
    grid.classList.toggle("has-flips", flipped !== null);
    grid.setAttribute(
      "aria-label",
      `The 256 bits of the fingerprint${flipped ? `, ${changed} of them changed by the flip` : ""}`,
    );
    showHex(hexOut, bytesToHex(value));
    setText(title, flipped ? "Dots stayed the same" : "Fingerprint");

    if (flipped) {
      const at = flip.bit >> 3;
      paintByte(flipped.subarray(at, at + 1), { flips: message.subarray(at, at + 1) });
      const letter = (text) => el("strong", { text });
      setParts(
        size,
        flip.to
          ? ["One bit turns ", letter(flip.from), " into ", letter(flip.to)]
          : [`Flipped in character ${flip.place}`] // as short as the other, so it stays beside the byte,
      );
      byteBits.setAttribute(
        "aria-label",
        `The bits there are now ${flipped[at].toString(2).padStart(8, "0")}. Bit ${(flip.bit & 7) + 1} of 8 changed.`,
      );
      setParts(say, [
        "One flipped bit changed ",
        el("strong", { text: `${changed} of ${BITS} bits` }),
        ".",
      ]);
    } else {
      setText(size, `${plural(message.length, "byte")} in, always ${BITS} bits out`);
      setText(
        say,
        message.length === 0
          ? "Empty text has a fingerprint too."
          : "Same text in, same fingerprint out.",
      );
    }
    byteBits.hidden = !flipped;
    undoButton.setAttribute("aria-disabled", String(!flipped));

    check++;
    trust(true);
    if (globalThis.crypto?.subtle) verify(bytes, value, check);
  }

  /** Reads the text again and drops any flip. */
  function readInput() {
    message = utf8(input.value);
    digest = sha256(message);
    flipped = null;
    flip = null;
    render();
  }

  /** The sentence may not change while the reader types, so this names the new result itself. */
  function announceFingerprint() {
    const digits = [...bytesToHex(digest).slice(0, 4)].join(" ");
    announce(`${plural(message.length, "byte")} in. The fingerprint now starts with ${digits}.`);
  }

  input.addEventListener("input", () => {
    readInput();
    announceFingerprint();
  });
  flipButton.addEventListener("click", () => {
    const flips = readableFlips(input.value);
    if (flips.length === 0) {
      setText(say, "No bit to flip yet. Type something.");
      announce(say.textContent);
      return;
    }
    // Any of them but the last one. The flip is always made to the original text.
    const fresh = flips.filter(({ bit }) => bit !== flip?.bit);
    flip = fresh[Math.floor(Math.random() * fresh.length)];
    flipped = flipBit(message, flip.bit);
    render();
    turnTiles();
    announce(`${size.textContent}. ${say.textContent}`);
  });
  undoButton.addEventListener("click", () => {
    if (!flipped) return;
    flipped = null;
    render();
    announceFingerprint();
  });

  readInput();
  for (const control of [input, flipButton]) control.disabled = false;
}
