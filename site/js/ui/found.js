// The block the reader mined on this visit, kept in memory so the end of the page can show it.
// Chapter 4 puts it here. Nothing is stored: it is gone when the page is.

/** @typedef {{ digest: Uint8Array, tries: number }} Found The digest is in its raw byte order. */

/** @type {Found | null} */
let latest = null;
const listeners = new Set();

/** @param {Found} found */
export function keepFound(found) {
  latest = { digest: Uint8Array.from(found.digest), tries: found.tries };
  for (const listener of listeners) listener(latest);
}

/** Calls `listener` with the latest find, now if there is one, and again with each new one. */
export function onFound(listener) {
  listeners.add(listener);
  if (latest) listener(latest);
}
