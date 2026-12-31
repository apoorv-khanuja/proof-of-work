// Canvas helpers for charts: sharp on any screen, and in step with light and dark.

/**
 * Sizes a canvas to its CSS box at the device's pixel density.
 *
 * The canvas must get its width and height from CSS, as `.chart canvas` does in css/ui.css.
 * Without that its box follows its own width and height attributes, which this function sets,
 * so on a dense screen it would grow on every redraw.
 *
 * A canvas with no box (hidden, or not on the page) is left at the size it has.
 * @param {HTMLCanvasElement} canvas
 * @returns {{ ctx: CanvasRenderingContext2D, width: number, height: number }}
 *   Width and height are in CSS pixels; draw in those units.
 */
export function fitCanvas(canvas) {
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  const box = canvas.getBoundingClientRect();
  const width = Math.max(1, Math.round(box.width));
  const height = Math.max(1, Math.round(box.height));
  const empty = box.width === 0 || box.height === 0;
  if (!empty && (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio))) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}

/**
 * Reads design tokens as values a canvas can use. A size in rem, such as "fs-chart", comes back
 * in pixels, so it follows the reader's text size: `500 ${color["fs-chart"]} ${color["font-sans"]}`.
 * @param {Element} element Any element inside the page.
 * @param {string[]} names Token names without the leading dashes, for example ["ink", "accent"].
 * @returns {Record<string, string>}
 */
export function tokens(element, names) {
  const style = getComputedStyle(element);
  const root = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const read = (name) => {
    const value = style.getPropertyValue(`--${name}`).trim();
    return /^[\d.]+rem$/.test(value) ? `${parseFloat(value) * root}px` : value;
  };
  return Object.fromEntries(names.map((name) => [name, read(name)]));
}

/**
 * Calls `draw` now, and again whenever the canvas changes size or the colour scheme changes, which
 * includes the light colours used on paper.
 * While the canvas has no size a redraw waits: it runs when the canvas gets one.
 * @param {HTMLCanvasElement} canvas
 * @param {() => void} draw
 * @returns {() => void} Stops watching.
 */
export function keepDrawn(canvas, draw) {
  let queued = false;
  const redraw = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (canvas.clientWidth > 0 && canvas.clientHeight > 0) draw();
    });
  };
  const resize = new ResizeObserver(redraw);
  resize.observe(canvas);
  const scheme = window.matchMedia("(prefers-color-scheme: dark)");
  scheme.addEventListener("change", redraw);
  // Printing does not wait for a frame, so this one draws at once.
  const print = window.matchMedia("print");
  const drawNow = () => {
    if (canvas.clientWidth > 0 && canvas.clientHeight > 0) draw();
  };
  print.addEventListener("change", drawNow);
  const theme = new MutationObserver(redraw);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  draw();
  return () => {
    resize.disconnect();
    scheme.removeEventListener("change", redraw);
    print.removeEventListener("change", drawNow);
    theme.disconnect();
  };
}
