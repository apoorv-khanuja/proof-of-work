// Small DOM helpers shared by the labs. No lab should need a framework.

/**
 * Creates an element.
 * @param {string} tag
 * @param {Record<string, string | number | boolean | null | undefined>} [attrs]
 *   "class" and "text" are shortcuts; false, null and undefined are skipped.
 * @param {(Node | string)[]} [children]
 */
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value === null || value === undefined) continue;
    if (key === "class") node.className = String(value);
    else if (key === "text") node.textContent = String(value);
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  node.append(...children);
  return node;
}

/** The first element inside root with the given data attribute, for example part(root, "say"). */
export function part(root, name) {
  const node = root.querySelector(`[data-${name}]`);
  if (!node) throw new Error(`Missing [data-${name}]`);
  return node;
}

/** True when the reader has asked for less motion. */
export function reducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Calls fn after the browser has been idle for `ms`, restarting the wait on every call. */
export function debounce(fn, ms) {
  let timer = 0;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

/**
 * Runs `frame(time)` on every animation frame while the element is on screen and the tab is
 * visible, and stops by itself when it is not. Returns a function that stops it for good.
 * @param {Element} element
 * @param {(time: number) => void} frame
 */
export function whileVisible(element, frame) {
  let onScreen = false;
  let handle = 0;
  let stopped = false;
  const tick = (time) => {
    handle = 0;
    if (stopped || !onScreen || document.hidden) return;
    frame(time);
    handle = requestAnimationFrame(tick);
  };
  const kick = () => {
    if (!handle && onScreen && !document.hidden && !stopped) handle = requestAnimationFrame(tick);
  };
  const seen = new IntersectionObserver((entries) => {
    onScreen = entries[entries.length - 1].isIntersecting;
    kick();
  });
  seen.observe(element);
  document.addEventListener("visibilitychange", kick);
  return () => {
    stopped = true;
    seen.disconnect();
    document.removeEventListener("visibilitychange", kick);
    if (handle) cancelAnimationFrame(handle);
  };
}

/**
 * Writes a line made of text and elements, only when its words changed. For a result line whose
 * number is set in <strong>: setParts(say, ["Found after ", el("strong", { text: "12 tries" }), "."]).
 * @param {HTMLElement} node
 * @param {(string | Node)[]} parts
 */
export function setParts(node, parts) {
  const plain = (words) => words.replace(/\s+/g, " ").trim();
  const words = parts.map((p) => (typeof p === "string" ? p : p.textContent)).join("");
  if (plain(node.textContent) !== plain(words)) node.replaceChildren(...parts);
}

/** Sets text only when it changed, so screen readers are not told the same thing twice. */
export function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}
