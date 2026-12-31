// Hero: the reader's browser hashes the 80 bytes of block 0 and compares the result with the
// hash every node knows. The words claim a check only after the check has happened.

import { hexToBytes, reversed } from "../lib/bytes.js";
import {
  GENESIS_HASH_DISPLAY,
  GENESIS_HEADER_HEX,
  digestToDisplay,
  headerDigest,
} from "../lib/header.js";
import { leadingZeroBits } from "../lib/target.js";
import { createBits, lightOnArrival, showHex } from "../ui/bits.js";
import { part, setText } from "../ui/dom.js";

export function init(root) {
  const container = part(root, "bits");
  const digest = headerDigest(hexToBytes(GENESIS_HEADER_HEX));
  const hash = digestToDisplay(digest);
  const matches = hash === GENESIS_HASH_DISPLAY;
  const zeros = leadingZeroBits(digest);

  const { paint } = createBits(container);
  paint(reversed(digest), { band: matches ? zeros : 0 });
  showHex(part(root, "hash"), hash, matches ? Math.floor(zeros / 4) : 0);

  if (!matches) {
    part(root, "run").hidden = true;
    container.setAttribute("aria-label", "The 256 bits your browser computed.");
    part(root, "say").textContent =
      "Your browser got a different hash from the one every Bitcoin node knows. Something here is broken, so do not trust the hashes on this page.";
    root.dataset.state = "failed";
    return;
  }

  setText(part(root, "run"), `${zeros} zero bits, the clear tiles`);
  setText(part(root, "say"), "Your browser just computed this. It matches Bitcoin's own.");
  root.dataset.state = "checked";
  lightOnArrival(container);
}
