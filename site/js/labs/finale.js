// The ending: block 0's tiles, already in the page, or the reader's own winning hash if they
// mined a block in chapter 4. When it arrives the tiles light from the last row up, and the band
// is drawn round the clear run at the top. Once.

import { reversed } from "../lib/bytes.js";
import { formatInt } from "../lib/format.js";
import { leadingZeroBits } from "../lib/target.js";
import { createBits, lightOnArrival } from "../ui/bits.js";
import { part, setText } from "../ui/dom.js";
import { onFound } from "../ui/found.js";

const COLUMNS = 32;
const ROWS = 8;

export function init(root) {
  const box = part(root, "bits");
  const label = part(root, "label");
  let grid = null; // until there is a find, the tiles in the page are the right ones

  onFound(({ digest, tries }) => {
    grid ??= createBits(box);
    const zeros = leadingZeroBits(digest);
    grid.paint(reversed(digest), { band: zeros });
    box.setAttribute("aria-label", `The 256 bits of the hash you mined. The first ${zeros} are zero.`);
    setText(label, `Your block. ${formatInt(tries)} ${tries === 1 ? "try" : "tries"}.`);
    root.dataset.shows = "yours";
  });

  lightOnArrival(box, (i) => (ROWS - 1 - Math.floor(i / COLUMNS)) * COLUMNS + (i % COLUMNS));
}
