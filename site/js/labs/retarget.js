// Chapter 5, the heartbeat. A simulated chain under Bitcoin's real retarget rule. The reader
// changes one thing, the mining power, and watches the pace leave ten minutes and come back.

import { hexToBytes } from "../lib/bytes.js";
import { createChain, hashrateForPace, stackMarks } from "../lib/chain-sim.js";
import { formatDate, formatInt } from "../lib/format.js";
import { parseHeader } from "../lib/header.js";
import { INTERVAL, TARGET_SPACING, TARGET_TIMESPAN, explainRetarget, formatDaysHours } from "../lib/retarget.js";
import { SNAPSHOT_RETARGET, SNAPSHOT_SOURCE } from "../lib/snapshot.js";
import { difficultyFromBits } from "../lib/target.js";
import { fitCanvas, keepDrawn, tokens } from "../ui/canvas.js";
import { el, part, reducedMotion, setParts, setText, whileVisible } from "../ui/dom.js";

const START_BITS = 0x1c05a3f4; // block 68,543
const START_DIFFICULTY = difficultyFromBits(START_BITS);
const START_HASHRATE = hashrateForPace(START_BITS);

const SPEED = TARGET_TIMESPAN / 5; // chain seconds per real second: two weeks in five seconds
const LONGEST = 9; // real seconds a very slow period may take
const BEAT_MS = 700; // the tray lights up when a period ends, then settles
const PER_ROW = 24; // blocks to a row of a column: six rows a day at ten minutes each
const ACROSS = [1, 2, 3]; // marks to a row. A tall column is drawn in smaller marks, so they stay marks.
const FRESH = 10; // how many of the newest rows still glow while blocks arrive
const DAY = 86_400;
const COLUMNS = 30; // room for twice two weeks, and a little luck
const DAYS_PER_COLUMN = [1, 2, 7]; // a very slow period needs wider columns. Day 14 ends one in each.
const FIGURES_MS = 160; // digits that change on every frame cannot be read
const LABEL_MS = 1000;

/** What the reader sees first: 2,016 blocks at exactly ten minutes each. Nothing is drawn at random yet. */
const EXACT = {
  span: TARGET_TIMESPAN,
  actualSeconds: TARGET_TIMESPAN,
  averageInterval: TARGET_SPACING,
  landings: Array.from({ length: INTERVAL }, (_, i) => (i + 1) * TARGET_SPACING),
};

/** Keeps a number and its unit on one line: "28 days 2 hours". */
const together = (text) => text.replace(/(\d) /g, "$1\u00a0");

const minutes = (seconds) => (seconds / 60).toFixed(seconds < 6000 ? 1 : 0);

/** What an adjustment did, in words: a percentage, unless a plain word says the same. */
export function ruleWords({ ratio, limited }) {
  const percent = Math.abs(ratio - 1) * 100;
  if (percent < 0.05) return "the rule left difficulty alone";
  if (limited && ratio > 1) return "the rule raised difficulty fourfold, its limit";
  const size = percent.toFixed(percent < 10 ? 1 : 0);
  if (ratio > 1 && size === "100") return "the rule doubled difficulty";
  if (ratio < 1 && size === "50") return "the rule halved difficulty";
  const did = `the rule ${ratio > 1 ? "raised" : "cut"} difficulty by ${size}%`;
  return limited ? `${did}, its limit` : did;
}

/** Why the pace is not ten minutes over the power, from difficulty since the start as printed. */
export function whyWords(size) {
  if (size === "1.00×") return "";
  const change = { "2.00×": "has doubled", "0.50×": "has halved" }[size] ?? `is ${size}`;
  return `, now that difficulty ${change}`;
}

/** How a finished period compares with two weeks. */
function paceWords(seconds) {
  const days = Math.round(Math.abs(seconds - TARGET_TIMESPAN) / DAY);
  if (days === 0) return "on pace";
  return `${days} day${days === 1 ? "" : "s"} ${seconds > TARGET_TIMESPAN ? "late" : "early"}`;
}

/** The last real adjustment, worked out again from two saved headers. */
function showRealChain(root) {
  const chapter = root.closest(".chapter");
  const line = chapter?.querySelector("[data-real]");
  if (!line) return;
  const read = ({ headerHex }) => parseHeader(hexToBytes(headerHex));
  const first = read(SNAPSHOT_RETARGET.periodFirst);
  const last = read(SNAPSHOT_RETARGET.periodLast);
  const real = explainRetarget(last.bits, first.time, last.time);
  setParts(line, [
    `A real one: the ${formatInt(INTERVAL)} blocks that ended on ${formatDate(last.time)} took ` +
      `${formatDaysHours(real.actualSeconds)}, so ${ruleWords(real)}.`,
  ]);
  const source = chapter.querySelector("[data-real-source]");
  if (source) {
    source.textContent =
      `The real adjustment is worked out in your browser from the headers of blocks ` +
      `${formatInt(SNAPSHOT_RETARGET.periodFirst.height)} and ${formatInt(SNAPSHOT_RETARGET.periodLast.height)}, ` +
      `saved with this page. Source: ${SNAPSHOT_SOURCE}.`;
  }
}

export function init(root) {
  const tray = part(root, "tray");
  const choices = [...part(root, "power").querySelectorAll("input")];
  const note = part(root, "note");
  const paceText = part(root, "pace");
  const paceLabel = part(root, "pace-label");
  const difficultyText = part(root, "difficulty");
  const say = part(root, "say");
  const run = part(root, "run");
  const restart = part(root, "reset");

  let chain;
  let power;
  /** @type {"rest" | "running" | "paused" | "done"} */
  let state;
  let shown; // the finished period on the tray, or null while one is filling it
  let changed = false; // the power was changed since that period ended, or since this one began
  let daysPerColumn = 1;
  let tallest = 0; // rows the tallest column needs room for
  let beat = 0; // 1 as a period ends, falling to 0
  let stop = null; // stops the animation; null when nothing moves
  let figuresAt = 0;
  let labelAt = 0;

  /** A fixed seed in data-seed makes every run the same, for tests. Readers get a new one each time. */
  const newSeed = () => {
    const fixed = Number.parseInt(root.dataset.seed ?? "", 10);
    return Number.isNaN(fixed) ? crypto.getRandomValues(new Uint32Array(1))[0] : fixed;
  };

  /** How far apart blocks come on average, at the power and the target of the moment. */
  const gap = () => (TARGET_SPACING * difficultyFromBits(chain.state.bits)) / START_DIFFICULTY / power;

  /** Difficulty since the start, as the figure prints it. */
  const sinceStart = () => `${(difficultyFromBits(chain.state.bits) / START_DIFFICULTY).toFixed(2)}×`;

  /** Rounded as the figure rounds it, so the two always give one time. */
  const sayPace = () => {
    const time = Number(minutes(gap()));
    setParts(say, [
      `At ${power === 0.5 ? "\u00bd" : power}× power, a block comes about every `,
      el("strong", { text: together(`${time} minute${time === 1 ? "" : "s"}`) }),
      `${whyWords(sinceStart())}.`,
    ]);
  };

  const sayPeriod = (period) =>
    setParts(say, [
      `${formatInt(INTERVAL)} blocks took `,
      el("strong", { text: together(formatDaysHours(period.actualSeconds)) }),
      `, so ${ruleWords(period)}.`,
    ]);

  function rest() {
    halt();
    chain = createChain({ bits: START_BITS, seed: newSeed() });
    power = 1;
    for (const choice of choices) choice.checked = choice.value === "1";
    state = "rest";
    shown = EXACT;
    changed = false;
    beat = 0;
    makeRoom(true);
    setParts(say, [
      `At ten minutes each, ${formatInt(INTERVAL)} blocks take `,
      el("strong", { text: together("14 days") }),
      ". That is one\u00a0period.",
    ]);
    paint();
  }

  function finish(period) {
    shown = period;
    changed = false;
    state = "done";
    makeRoom();
    sayPeriod(period);
  }

  function start() {
    if (state !== "paused") {
      shown = null;
      changed = false;
      makeRoom(true);
      if (reducedMotion()) {
        finish(chain.finishPeriod(START_HASHRATE * power));
        paint();
        return;
      }
      sayPace();
    }
    state = "running";
    beat = 0;
    let last = 0;
    halt();
    stop = whileVisible(root, (time) => {
      const delta = last ? Math.min(50, time - last) : 0;
      last = time;
      frame(delta);
    });
    paint();
  }

  function halt() {
    stop?.();
    stop = null;
  }

  function frame(delta) {
    if (state === "running") {
      const speed = Math.max(SPEED, (gap() * INTERVAL) / LONGEST);
      const period = chain.advance((delta / 1000) * speed, START_HASHRATE * power);
      if (period) {
        finish(period);
        beat = 1;
      } else makeRoom();
    } else {
      beat = Math.max(0, beat - delta / BEAT_MS);
      if (beat === 0) halt();
    }
    paint();
  }

  // Drawing

  /**
   * Fits the columns to the period on show, or to what a running one should need. Within a period
   * the scale only ever grows, so the picture does not breathe.
   */
  function makeRoom(fresh = false) {
    if (fresh) {
      daysPerColumn = 1;
      tallest = 0;
    }
    const { found, elapsed, landings } = shown ?? chain.state;
    const span = shown ? shown.span : elapsed + (INTERVAL - found) * gap();
    const fits = DAYS_PER_COLUMN.find((days) => span <= days * COLUMNS * DAY) ?? DAYS_PER_COLUMN.at(-1);
    daysPerColumn = Math.max(daysPerColumn, fits);
    const column = daysPerColumn * DAY;
    const expected = shown ? 0 : (1.15 * column) / gap() / PER_ROW;
    tallest = Math.max(tallest, expected, ...stackMarks(landings, PER_ROW, column));
  }

  function paintTray() {
    const { ctx, width, height } = fitCanvas(tray);
    const color = tokens(root, ["ink", "ink-2", "muted", "accent", "bit-off", "hair-strong", "font-sans", "fs-chart"]);
    const font = Number.parseFloat(color["fs-chart"]);
    const { landings, span } = shown ?? { ...chain.state, span: chain.state.elapsed };
    const ground = Math.round(height - font * 1.7);
    const pitchX = width / COLUMNS;
    const pitchY = Math.min(pitchX, ground / Math.max(12, tallest));
    const across = ACROSS.find((n) => pitchX / n <= pitchY * 1.6) ?? ACROSS.at(-1);
    const perMark = PER_ROW / across;
    const space = Math.max(1, Math.min(2.5, pitchY * 0.2));
    const markWidth = (pitchX - space) / across;
    const inner = across === 1 ? 0 : 1;
    /** One mark, counted from the left and from the ground up. */
    const mark = (column, n) => {
      const x = column * pitchX + space / 2 + (n % across) * markWidth;
      const y = ground - (Math.floor(n / across) + 1) * pitchY;
      ctx.beginPath();
      ctx.roundRect(x, y, markWidth - inner, pitchY - space, Math.min(2.5, pitchY * 0.2));
      ctx.fill();
    };
    setText(note, `Faint squares: ten-minute pace. ${perMark}\u00a0blocks each.`);

    // Where every mark would stand at exactly ten minutes a block.
    ctx.fillStyle = color["bit-off"];
    stackMarks(EXACT.landings, perMark, daysPerColumn * DAY).forEach((count, column) => {
      for (let n = 0; n < count; n++) mark(column, n);
    });

    const total = Math.floor(landings.length / perMark);
    let i = 0;
    stackMarks(landings, perMark, daysPerColumn * DAY).forEach((count, column) => {
      for (let n = 0; n < count; n++, i++) {
        ctx.fillStyle = color["ink-2"];
        mark(column, n);
        // The newest marks glow while they arrive, and all of them for a moment at the end.
        const glow = shown ? beat : Math.max(0, 1 - (total - 1 - i) / (FRESH * across));
        if (glow === 0) continue;
        ctx.fillStyle = color.accent;
        ctx.globalAlpha = glow;
        mark(column, n);
        ctx.globalAlpha = 1;
      }
    });

    // The ground, the end of two weeks, and the day the last block landed.
    ctx.fillStyle = color["hair-strong"];
    ctx.fillRect(0, ground, width, 1);
    const xOf = (days) => (days / daysPerColumn) * pitchX;
    const due = Math.round(xOf(14));
    ctx.fillStyle = color.ink;
    ctx.fillRect(due - 1, 0, 2, ground + font * 0.4);
    ctx.textBaseline = "alphabetic";
    const name = (days, x, weight, fill) => {
      ctx.font = `${weight} ${color["fs-chart"]} ${color["font-sans"]}`;
      const text = `Day ${days}`;
      const wide = ctx.measureText(text).width;
      const left = Math.min(width - wide, Math.max(0, x - wide / 2));
      ctx.fillStyle = fill;
      ctx.fillText(text, left, height - font * 0.2);
      return wide;
    };
    const wide = name(14, due, 550, color.muted);
    const end = xOf(span / DAY);
    if (shown && Math.abs(end - due) > wide * 1.2) name(Math.round(shown.actualSeconds / DAY), end, 700, color.ink);
  }

  function paint() {
    paintTray();
    setText(run, { rest: "Run one period", running: "Pause", paused: "Continue", done: "Run again" }[state]);
    run.classList.toggle("btn--primary", state !== "running"); // what is moving is the event, not the way to stop it
    restart.setAttribute("aria-disabled", String(state === "rest" && power === 1));

    const now = performance.now();
    const moving = state === "running";
    if (!moving || now - figuresAt >= FIGURES_MS) {
      figuresAt = now;
      setText(difficultyText, sinceStart());
      showPace();
    }
    if (!moving || now - labelAt >= LABEL_MS) {
      labelAt = now;
      describe();
    }
  }

  /**
   * The figure says which time it is: what to expect, this period so far, or the period on the tray.
   * A new power sets a new pace, which the sentence gives, so the figure gives that and not the old.
   */
  function showPace() {
    const { found, averageInterval } = chain.state;
    const [label, pace] =
      shown && shown !== EXACT && !changed
        ? ["Average block time", shown.averageInterval]
        : !shown && !changed && found > 40
          ? ["Block time so far", averageInterval]
          : ["Expected block time", gap()];
    setText(paceLabel, label);
    setText(paceText, minutes(pace));
  }

  function describe() {
    const all = formatInt(INTERVAL);
    const { found, elapsed } = chain.state;
    const words = shown
      ? `Blocks stacked by the day they were found. All ${all} took ${formatDaysHours(shown.actualSeconds)}, ${paceWords(shown.actualSeconds)}.`
      : `${formatInt(found)} of ${all} blocks found in ${formatDaysHours(elapsed)}.`;
    if (tray.getAttribute("aria-label") !== words) tray.setAttribute("aria-label", words);
  }

  for (const choice of choices) {
    choice.addEventListener("change", () => {
      power = Number(choice.value);
      changed = true;
      sayPace();
      figuresAt = -Infinity; // the figure follows at once, with the sentence
      paint();
    });
  }
  run.addEventListener("click", () => {
    if (state !== "running") return start();
    halt();
    state = "paused";
    paint();
  });
  restart.addEventListener("click", () => {
    if (restart.getAttribute("aria-disabled") !== "true") rest();
  });

  for (const control of [run, restart, ...choices]) control.disabled = false;
  rest();
  keepDrawn(tray, paint);
  document.fonts?.ready.then(paint);
  showRealChain(root);
}
