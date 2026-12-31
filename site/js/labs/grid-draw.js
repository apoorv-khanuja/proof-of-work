// The two pictures of chapter 8: the grid over time, and the seconds after a fault.

import { fitCanvas, tokens } from "../ui/canvas.js";
import { overshoots, shortSign } from "./grid-words.js";

const NAMES = [
  "ink", "ink-2", "muted", "edge", "hair-strong", "accent-text", "danger", "cool", "sun", "sun-edge",
  "stage-bg", "font-sans", "fs-chart",
];
/** How much of the forecast's strength is washed out, so the past reads as the solid part. */
const FADE = 0.42;

const channels = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const luminance = (rgb) => {
  const [r, g, b] = rgb.map((v) => (v <= 10.31475 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** A token as #rrggbb, whatever way it is written: one mixed from two others is painted and read back. */
const asHex = (() => {
  const known = new Map();
  return (color, fallback) => {
    if (/^#[\da-f]{6}$/i.test(color)) return color;
    if (!known.has(color)) {
      const dot = document.createElement("canvas");
      dot.width = dot.height = 1;
      const ctx = dot.getContext("2d");
      ctx.fillStyle = fallback; // stays if the browser cannot read the colour
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const rgb = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
      known.set(color, `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`);
    }
    return known.get(color);
  };
})();

/** Colours, fills and fonts for one drawing, read fresh so a change of scheme is never missed. */
function kit(canvas) {
  const c = tokens(canvas, NAMES);
  c.sun = asHex(c.sun, c.muted);
  const back = channels(c["stage-bg"]);
  const dark = luminance(back) < 0.2;
  // Wind and gas sit side by side, so one is kept light and the other heavy, in both schemes.
  const fills = {
    gas: { color: c.edge, alpha: dark ? 0.6 : 0.85 },
    wind: { color: c.cool, alpha: dark ? 0.78 : 0.36 },
    sun: { color: c.sun, alpha: dark ? 0.9 : 1 },
  };
  /** Ink or the surface colour, whichever reads better on this fill. */
  const on = (fill, faded) => {
    const alpha = fill.alpha * (faded ? 1 - FADE : 1);
    const mixed = luminance(channels(fill.color).map((v, i) => v * alpha + back[i] * (1 - alpha)));
    const ink = luminance(channels(c.ink));
    return contrast(ink, mixed) >= contrast(luminance(back), mixed) ? c.ink : c["stage-bg"];
  };
  const size = parseFloat(c["fs-chart"]);
  return { c, fills, on, size, font: (weight) => `${weight} ${size}px ${c["font-sans"]}` };
}

/** Text with a soft edge of the surface colour, so it reads on top of anything. */
function label(ctx, k, text, x, y, { color = k.c.ink, align = "center", weight = 600, halo = true } = {}) {
  ctx.font = k.font(weight);
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  if (halo) {
    ctx.save();
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = k.c["stage-bg"];
    ctx.lineWidth = 4;
    ctx.lineJoin = "round";
    ctx.strokeText(text, x, y);
    ctx.restore();
  }
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

/** A warning triangle: the shape says "short" to a reader who cannot see the red. */
function warning(ctx, k, x, y) {
  const r = k.size * 0.62;
  ctx.fillStyle = k.c.danger;
  ctx.strokeStyle = k.c["stage-bg"];
  ctx.lineWidth = 3;
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y + r * 0.8);
  ctx.lineTo(x - r, y + r * 0.8);
  ctx.closePath();
  ctx.stroke();
  ctx.fill();
  ctx.fillStyle = k.c["stage-bg"];
  ctx.fillRect(x - 0.8, y - r * 0.35, 1.6, r * 0.6);
  ctx.fillRect(x - 0.8, y + r * 0.4, 1.6, 1.6);
}

/**
 * Where on each day a layer is thick enough to carry its name. Worked out once per scenario on
 * the run without miners, then checked against what is on screen.
 */
export function planLabels(scenario, baseline) {
  const { steps, stepHours, gasMinMw, minerMw } = scenario.params;
  const { windMw, solarMw, demandMw } = scenario;
  const day = Math.round(24 / stepHours);
  const roomiest = (value) => {
    const spots = [];
    for (let start = 0; start < steps; start += day) {
      let best = { t: -1, mw: 0 };
      for (let t = start + 14; t < Math.min(start + day, steps) - 14; t += 2) {
        let least = Infinity;
        for (let i = t - 12; i <= t + 12; i += 3) least = Math.min(least, value(i));
        if (least > best.mw) best = { t, mw: least };
      }
      if (best.t >= 0) spots.push(best.t);
    }
    return spots;
  };
  /** Where the word "Sun" fits on each day: in the part the town uses, clear of its sloping edges. */
  const sunny = () => {
    const low = (i) => gasMinMw + windMw[i];
    const high = (i) => Math.min(low(i) + solarMw[i], demandMw[i]);
    const reach = 7;
    const spots = [];
    for (let start = 0; start < steps; start += day) {
      let best = { t: -1, mw: 0 };
      for (let t = start + reach; t < Math.min(start + day, steps) - reach; t++) {
        const at = [t - reach, t, t + reach];
        const mw = Math.min(...at.map(high)) - Math.max(...at.map(low));
        if (mw > best.mw) best = { t, mw };
      }
      if (best.t >= 0) spots.push(best.t);
    }
    return spots;
  };
  const daily = (...hours) => {
    const spots = [];
    for (let start = 0; start < steps; start += day) {
      for (const hour of hours) spots.push(start + Math.round((hour / 24) * day));
    }
    return spots;
  };
  return {
    day,
    peak: windMw.reduce((most, wind, i) => Math.max(most, wind + solarMw[i] + gasMinMw, demandMw[i] + minerMw), 0),
    wind: roomiest((i) => windMw[i]),
    sun: sunny(),
    gas: roomiest((i) => baseline[i].gasMw - gasMinMw),
    town: daily(21.5),
    miners: daily(3.5, 9, 14, 21),
  };
}

/** The stretch of blocks on screen: all of them when they fit, otherwise a window on "now". */
export function windowOn(width, now, end) {
  const span = Math.min(end, Math.max(180, width / 1.75));
  const start = Math.max(0, Math.min(end - span, now - span * 0.3));
  return { start, span };
}

/**
 * The grid over time. Everything left of "now" has happened; the rest is the forecast.
 * @param {HTMLCanvasElement} canvas
 * @param {object} view
 * @param {object} view.scenario
 * @param {ReturnType<typeof planLabels>} view.plan
 * @param {(i: number) => { gas: number, miner: number, curtailed: number, unserved: number, short: boolean }} view.at
 * @param {number} view.now   position in blocks, may be a fraction
 * @param {number} view.end   blocks in the picture, counted from the first
 * @param {boolean} view.begun   false before the start, when nothing is "now" yet
 */
export function drawGrid(canvas, { scenario, plan, at, now, end, begun }) {
  const { ctx, width, height } = fitCanvas(canvas);
  const k = kit(canvas);
  const { c, fills } = k;
  const { windMw, solarMw, demandMw, params } = scenario;

  const { start, span } = windowOn(width, now, end);
  const px = width / span;
  const top = k.size * 2; // room for the one name over the picture
  const floor = height - 1; // the ground's own line
  const tall = (mw) => (mw / plan.peak) * (floor - top);
  const y = (mw) => floor - tall(mw);
  const x = (i) => (i - start) * px;
  const first = Math.max(0, Math.floor(start) - 1);
  const last = Math.min(end - 1, Math.ceil(start + span) + 1);

  const blocks = [];
  for (let i = first; i <= last; i++) {
    const b = at(i);
    blocks.push({ x: x(i + 0.5), demand: demandMw[i], load: demandMw[i] + b.miner, wind: windMw[i], sun: solarMw[i], ...b });
  }

  /** The stretches of neighbouring blocks for which `only` holds. */
  const runs = (only) => {
    if (!only) return [blocks];
    const found = [];
    let run = null;
    for (const b of blocks) {
      if (!only(b)) run = null;
      else if (run) run.push(b);
      else found.push((run = [b]));
    }
    return found;
  };
  // A stretch reaches half a block past its ends, so a single block still shows.
  const along = (run, value) => {
    ctx.moveTo(run[0].x - px / 2, y(value(run[0])));
    for (const b of run) ctx.lineTo(b.x, y(value(b)));
    ctx.lineTo(run.at(-1).x + px / 2, y(value(run.at(-1))));
  };
  const shape = (low, high, only) => {
    ctx.beginPath();
    for (const run of runs(only)) {
      along(run, high);
      ctx.lineTo(run.at(-1).x + px / 2, y(low(run.at(-1))));
      for (let n = run.length - 1; n >= 0; n--) ctx.lineTo(run[n].x, y(low(run[n])));
      ctx.lineTo(run[0].x - px / 2, y(low(run[0])));
      ctx.closePath();
    }
  };
  const area = (low, high, { color, alpha }, only = null) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    shape(low, high, only);
    ctx.fill();
    ctx.restore();
  };
  const outline = (value, only, color, weight, dash = []) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.lineJoin = "round";
    ctx.setLineDash(dash);
    ctx.beginPath();
    for (const run of runs(only)) along(run, value);
    ctx.stroke();
    ctx.restore();
  };
  /** Diagonal lines inside a shape. `lean` is 1 for / and -1 for \. */
  const hatch = (low, high, only, { color, alpha, weight, gap, lean }) => {
    ctx.save();
    shape(low, high, only);
    ctx.clip();
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = weight;
    ctx.beginPath();
    for (let h = -height - ((start * px) % gap); h < width + height + gap; h += gap) {
      ctx.moveTo(h, lean > 0 ? floor : 0);
      ctx.lineTo(h + floor, lean > 0 ? 0 : floor);
    }
    ctx.stroke();
    ctx.restore();
  };

  // From the ground up: what must run (the gas plant's minimum), what the weather gives, and on
  // top the gas that makes up the rest, so extra load is seen to be met by extra gas.
  // In a shortage the stack still reaches the load, and the missing part is painted red.
  const base = (b) => Math.min(b.gas, params.gasMinMw);
  const windTop = (b) => base(b) + b.wind;
  const sunTop = (b) => windTop(b) + b.sun;
  const supply = (b) => sunTop(b) + (b.gas - base(b)) + b.unserved;
  const demand = (b) => b.demand;
  const load = (b) => b.load;
  const spare = (b) => b.curtailed > 0.3;
  const mining = (b) => b.miner > 0.3;
  const missing = (b) => b.short;
  const sunny = (b) => b.sun > 0.3;
  const surface = c["stage-bg"];

  area(() => 0, base, fills.gas);
  area(base, windTop, fills.wind);
  area(windTop, sunTop, fills.sun);
  area(sunTop, supply, fills.gas);
  for (const edge of [base, windTop, sunTop]) outline(edge, null, surface, 1);
  // The sun's fill is pale, so it has an edge of its own that can be seen on the stage.
  for (const edge of [windTop, sunTop]) outline(edge, sunny, c["sun-edge"], 1.25);

  // The miners' load on top of the town's. The wash is thin, so the fuel under it shows.
  area(demand, load, { color: surface, alpha: 0.35 }, mining);
  hatch(demand, load, mining, { color: c["accent-text"], alpha: 0.8, weight: 1.5, gap: 8, lean: 1 });

  // The forecast is paler than the past.
  const nowX = x(now);
  ctx.save();
  ctx.globalAlpha = FADE;
  ctx.fillStyle = surface;
  ctx.fillRect(nowX, 0, width - nowX, floor);
  ctx.restore();

  // Wasted: nobody uses this part, so it has no fuel's colour, only stripes. The word "waste" has the
  // same stripes beside it in the sentence, so they keep one strength in the past and the forecast.
  area(load, supply, { color: surface, alpha: 1 }, spare);
  hatch(load, supply, spare, { color: c.cool, alpha: 1, weight: 1.5, gap: 7, lean: -1 });
  outline(supply, spare, c.cool, 1.5);
  outline(load, mining, c["accent-text"], 1.75);

  // Missing: a red gap under the town's line, and a red column nobody can miss.
  area(() => 0, () => plan.peak, { color: c.danger, alpha: 0.16 }, missing);
  area((b) => b.demand - b.unserved, demand, { color: c.danger, alpha: 1 }, missing);
  outline(demand, null, c.ink, 2.5);

  // The ground.
  ctx.strokeStyle = c["hair-strong"];
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, floor + 0.5);
  ctx.lineTo(width, floor + 0.5);
  ctx.stroke();
  const current = blocks[Math.min(end - 1, Math.floor(now)) - first];
  const isShort = Boolean(current && missing(current));
  const nowColor = isShort ? c.danger : c.ink;
  const lineX = Math.max(1, Math.min(width - 1, nowX));
  // Before the start there is no "now", and a line at the left edge would look like an axis.
  if (begun) {
    ctx.strokeStyle = nowColor;
    ctx.lineWidth = isShort ? 3 : 1.5;
    ctx.beginPath();
    ctx.moveTo(lineX, top); // under the sign, which may stand at the same place
    ctx.lineTo(lineX, floor);
    ctx.stroke();
  }

  // Names sit on the picture and travel with it. Each is written once: at the first place on show
  // where its layer has room for all of it, from its left end to its right.
  const near = (t) => (t >= first && t <= last ? blocks[t - first] : null);
  const name = (spots, text, half, low, high, fill, look = {}) => {
    const reach = Math.ceil(half / px);
    for (const t of spots) {
      const [from, b, to] = [near(t - reach), near(t), near(t + reach)];
      if (!from || !b || !to || from.x < 2 || to.x > width - 2) continue;
      const bottom = Math.max(low(from), low(b), low(to));
      const ceiling = Math.min(high(from), high(b), high(to));
      if (tall(ceiling - bottom) < k.size * 1.25) continue;
      const middle = y((bottom + ceiling) / 2);
      label(ctx, k, text, b.x, middle, { color: fill ? k.on(fill, b.x > nowX) : c.ink, halo: !fill, ...look });
      return;
    }
  };
  name(plan.wind, "Wind", 17, base, (b) => Math.min(b.demand, windTop(b)), fills.wind);
  name(plan.sun, "Sun", 11, windTop, (b) => Math.min(b.demand, sunTop(b)), null);
  name(plan.gas, "Gas", 14, sunTop, (b) => Math.min(b.demand, supply(b)), fills.gas);
  name(plan.miners, "Miners", 21, demand, load, null, { color: c["accent-text"] });
  // The town's line falls here, so there is room above it to the right, or under it to the left.
  for (const t of plan.town) {
    const b = near(t);
    if (!b || b.x < 46 || b.x > width - 46) continue;
    const free = blocks.slice(t - first, t - first + Math.ceil(46 / px)).every((o) => !mining(o) && !spare(o));
    if (free) label(ctx, k, "Town", b.x + 6, y(b.demand) - k.size * 0.7, { align: "left" });
    else label(ctx, k, "Town", b.x - 6, y(b.demand) + k.size, { align: "right" });
    break;
  }
  // One sign for the shortage: the one time is at or comes to next, or else the last one on show.
  // It speaks of the future until the shortage has begun.
  const red = runs(missing);
  const next = red.find((run) => run.at(-1).x >= nowX - px) ?? red.at(-1);
  if (next) {
    const words = shortSign(next[0].x - px / 2 < nowX);
    ctx.font = k.font(600);
    const wide = ctx.measureText(words).width;
    const sign = k.size * 1.6; // the triangle and the gap after it
    const half = (wide + sign) / 2 + 2;
    const centre = Math.max(half, Math.min(width - half, (next[0].x + next.at(-1).x) / 2));
    label(ctx, k, words, centre + sign / 2, k.size * 0.85, { color: c.danger });
    warning(ctx, k, centre - wide / 2 - k.size * 0.1, k.size * 0.85);
  }
}

/** Seconds squeeze together towards the right, because the first few decide the outcome. */
const squeeze = (s) => Math.log1p(s / 1.5);
/** The second that stands a given share of the way along the axis. */
export const secondAt = (share, end) => 1.5 * Math.expm1(share * squeeze(end));

/**
 * Frequency after a fault, with the miners staying on and with them dropping out.
 * @param {HTMLCanvasElement} canvas
 * @param {{ stay: object, drop: object, params: object, until: number, topHz: number }} view
 *   `until` is how many seconds to show; a negative number shows the calm before the fault.
 *   `topHz` is the highest frequency at any setting of the slider, so the scale never moves.
 */
export function drawFault(canvas, { stay, drop, params, until, topHz: highest }) {
  const { ctx, width, height } = fitCanvas(canvas);
  const k = kit(canvas);
  const { c } = k;
  const nominal = params.nominalHz;
  const cutHz = params.uflsHz[0];
  const low = Math.min(stay.nadirHz, cutHz);
  const floor = height - k.size * 1.9;
  const above = 8 / floor;
  const under = (k.size * 1.9) / floor; // room under the lowest point for a line of words
  const perShare = (highest - low) / (1 - above - under);
  const topHz = highest + above * perShare;
  const left = 1;
  const right = width - 2;
  const end = params.eventSeconds;
  const y = (f) => ((topHz - f) / perShare) * floor;
  const x = (s) => left + ((right - left) * squeeze(s)) / squeeze(end);

  const rule = (f, color, dash, weight) => {
    ctx.save();
    ctx.setLineDash(dash);
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.beginPath();
    ctx.moveTo(left, y(f));
    ctx.lineTo(right, y(f));
    ctx.stroke();
    ctx.restore();
  };

  // Ground and seconds.
  ctx.strokeStyle = c["hair-strong"];
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(left, floor + 0.5);
  ctx.lineTo(right, floor + 0.5);
  const marks = [2, 10, end];
  for (const s of marks) {
    ctx.moveTo(x(s), floor);
    ctx.lineTo(x(s), floor + 5);
  }
  ctx.stroke();
  const quiet = { color: c.muted, weight: 500, halo: false };
  for (const s of marks) {
    label(ctx, k, `${s} s`, x(s), floor + k.size * 1.1, { ...quiet, align: s === end ? "right" : "center" });
  }

  // Below the red line, part of the town is cut off.
  ctx.save();
  ctx.fillStyle = c.danger;
  ctx.globalAlpha = 0.07;
  ctx.fillRect(left, y(cutHz), right - left, floor - y(cutHz));
  ctx.restore();
  rule(cutHz, c.danger, [5, 4], 1.5);
  rule(nominal, c["hair-strong"], [2, 4], 1);
  label(ctx, k, `Normal, ${nominal} Hz`, right, y(nominal) - k.size * 0.9, { ...quiet, align: "right" });
  const cutWords = `Below ${cutHz.toFixed(1)} Hz, part of the town is cut off`;
  const cutLook = { color: c.danger, align: "right", weight: 500, halo: false };
  ctx.font = k.font(500);
  if (ctx.measureText(cutWords).width < right - left - 8) {
    label(ctx, k, cutWords, right - 4, floor - k.size * 0.9, cutLook);
  } else {
    // A small picture: a few short lines beside the traces, clear of where they come back up, and
    // smaller words if very large ones still do not fit.
    const under = stay.trace.timeS.filter((_, i) => stay.trace.hz[i] < cutHz);
    const room = right - 4 - (x(under.at(-1) ?? 0) + 6);
    const lines = [`Below ${cutHz.toFixed(1)} Hz,`, "part of the", "town is cut off"];
    const widest = Math.max(...lines.map((text) => ctx.measureText(text).width));
    const size = k.size * Math.min(1, room / widest, (floor - y(cutHz)) / (lines.length * 1.25 * k.size));
    const small = { ...k, size, font: (weight) => `${weight} ${size}px ${c["font-sans"]}` };
    lines.forEach((text, n) => label(ctx, small, text, right - 4, floor - size * (0.75 + 1.2 * (lines.length - 1 - n)), cutLook));
  }

  if (until < 0) {
    rule(nominal, c.ink, [], 2.5);
    return;
  }

  const line = (event, color, weight) => {
    const { timeS, hz: values } = event.trace;
    const tip = { x: left, y: y(nominal) };
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    for (let i = 0; i < timeS.length && timeS[i] <= until + 1e-9; i++) {
      tip.x = x(timeS[i]);
      tip.y = y(values[i]);
      ctx.lineTo(tip.x, tip.y);
    }
    ctx.stroke();
    return tip;
  };
  const dot = (at, color) => {
    for (const [radius, fill] of [[6.5, c["stage-bg"]], [4.5, color]]) {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(at.x, at.y, radius, 0, 2 * Math.PI);
      ctx.fill();
    }
  };
  const stayTip = line(stay, c.ink, 2.5);
  const dropTip = line(drop, c["accent-text"], 3);
  if (until < end) {
    dot(stayTip, c.ink);
    dot(dropTip, c["accent-text"]);
  }

  // The lowest points, and the peak of miners who switch off too late.
  if (until >= stay.nadirS) dot({ x: x(stay.nadirS), y: y(stay.nadirHz) }, c.ink);
  if (until >= drop.nadirS) dot({ x: x(drop.nadirS), y: y(drop.nadirHz) }, c["accent-text"]);
  if (overshoots(drop, params) && until >= drop.peakS) dot({ x: x(drop.peakS), y: y(drop.peakHz) }, c["accent-text"]);

  if (until >= end) {
    label(ctx, k, "Miners switch off", right, y(drop.endHz) + k.size, { color: c["accent-text"], align: "right" });
    label(ctx, k, "Miners stay on", right, y(stay.endHz) + k.size, { align: "right" });
  }
}
