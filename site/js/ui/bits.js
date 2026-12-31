// A hash as the page shows it: 256 tiles (clear glass is 0, lit amber is 1), the band around the
// clear run of a hash that won, and the hex under it. Styles are in css/ui.css.

import { bytesToBits } from "../lib/bytes.js";
import { el, reducedMotion } from "./dom.js";

const COLUMNS = 32;

/** The band around the first n tiles, however many rows they cover. */
function placeBand(band, n) {
  const full = Math.floor(n / COLUMNS);
  const rest = n % COLUMNS;
  band.style.setProperty("--rows", String(full + (rest ? 1 : 0)));
  band.style.setProperty("--full", String(full));
  band.style.setProperty("--rest", String(rest));
  band.classList.toggle("is-whole", rest === 0);
  band.classList.toggle("is-short", full === 0);
}

/**
 * Fills a `.bits` element with tiles and returns a function that paints a new value into it.
 * @param {HTMLElement} container An element with class "bits".
 * @param {number} [count] How many tiles. 256 for a hash.
 * @returns {{
 *   tiles: HTMLElement[],
 *   paint: (bytes: Uint8Array, options?: { flips?: Uint8Array | null, zone?: number, band?: number }) => void,
 * }}
 *   paint options: `flips` marks the tiles whose bit differs from these bytes; `zone` marks the
 *   first n tiles, the ones a target needs clear; `band` draws the band around the first n
 *   tiles, the clear run of a hash that won.
 */
export function createBits(container, count = 256) {
  const tiles = Array.from({ length: count }, () => el("span", { class: "bit" }));
  container.replaceChildren(...tiles);
  const edge = el("span", { class: "bits__band", "aria-hidden": "true" });

  const paint = (bytes, { flips = null, zone = 0, band = 0 } = {}) => {
    const bits = bytesToBits(bytes);
    const before = flips ? bytesToBits(flips) : null;
    for (let i = 0; i < count; i++) {
      const { classList } = tiles[i];
      classList.toggle("is-on", bits[i] === 1);
      classList.toggle("is-flip", before !== null && before[i] !== bits[i]);
      classList.toggle("is-zone", i < zone);
      classList.toggle("is-run", i < band);
    }
    if (band > 0) {
      placeBand(edge, band);
      if (!edge.isConnected) container.append(edge);
    } else edge.remove();
  };
  return { tiles, paint };
}

/**
 * Lights the tiles one after another, the first time the grid is properly in view. Then it rests:
 * it plays once in a visit and never again. With less motion the grid is simply there.
 * @param {HTMLElement} container A painted `.bits`.
 * @param {(index: number) => number} [place] Where a tile comes in the order. By default the
 *   order they are read in.
 */
export function lightOnArrival(container, place = (i) => i) {
  if (reducedMotion() || !("IntersectionObserver" in window)) return;
  const setOrder = () =>
    container.querySelectorAll(".bit").forEach((tile, i) => tile.style.setProperty("--i", String(place(i))));
  container.classList.add("is-waiting");
  const seen = new IntersectionObserver(
    async (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      seen.disconnect();
      setOrder();
      container.classList.replace("is-waiting", "is-sweeping");
      await settled(container);
      container.classList.remove("is-sweeping");
    },
    { threshold: 0.6 },
  );
  seen.observe(container);
}

/** Resolves when nothing inside the element is moving any more. */
export function settled(element) {
  return Promise.allSettled(element.getAnimations({ subtree: true }).map((a) => a.finished));
}

/**
 * Writes a hash into a `.hex.hex--hash` element as two halves that never break inside.
 * @param {HTMLElement} node
 * @param {string} hex 64 digits.
 * @param {number} [quiet] How many digits at the front to dim: the zeros of a hash that starts
 *   with them.
 */
export function showHex(node, hex, quiet = 0) {
  if (node.textContent === hex && node.querySelectorAll(".hex__half").length === 2) return;
  const half = (digits, dim) =>
    el("span", { class: "hex__half" }, [
      ...(dim > 0 ? [el("span", { class: "hex__dim", text: digits.slice(0, dim) })] : []),
      digits.slice(dim),
    ]);
  node.replaceChildren(half(hex.slice(0, 32), Math.min(quiet, 32)), half(hex.slice(32), 0));
}
