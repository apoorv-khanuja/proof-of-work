// Chapter 6, what the work buys. The whitepaper's odds for an attacker who has to redo some
// blocks and catch up, with the same race played out block by block.

import { formatInt, formatPercent, formatSig } from "../lib/format.js";
import { attackerSuccess, attackerSuccessExact, countClosest, runRace } from "../lib/race.js";
import { createRng } from "../lib/rng.js";
import { fitCanvas, keepDrawn, tokens } from "../ui/canvas.js";
import { debounce, el, part, reducedMotion, setParts, setText, whileVisible } from "../ui/dom.js";

const MANY = 1000;
const TABLE_ROWS = 6;
const PER_BLOCK_MS = 260;
const LONGEST_MS = 5200;

const blocks = (n) => `${formatInt(n)}\u00a0block${n === 1 ? "" : "s"}`;

function chanceWords(chance) {
  if (chance >= 1) return "100%";
  if (chance >= 0.1) return formatPercent(Math.min(chance, 0.999), 1);
  if (chance >= 0.01) return formatPercent(chance, 1);
  if (chance >= 1e-6) return `${formatSig(chance * 100, 2)}%`;
  return "<0.0001%";
}

/** A chance as a count a person can picture: "28 times in 100", "1 time in 4,100". */
function timesWords(chance) {
  if (chance >= 0.1) return `${Math.min(99, Math.round(chance * 100))} times in 100`;
  if (chance < 1e-6) return "less than 1 time in a million";
  return `1 time in ${formatInt(Number((1 / chance).toPrecision(2)))}`;
}

export function init(root) {
  const share = part(root, "share");
  const depth = part(root, "depth");
  const track = part(root, "track");
  const say = part(root, "say");
  const run = part(root, "run");
  const chapter = root.closest(".chapter");
  // One generator plays the races. The other settles what a race called off had still to come.
  const [rng, later] = Array.from(crypto.getRandomValues(new Uint32Array(2)), createRng);

  /** Single races run since a slider moved. */
  let races = 0;
  /** The last thousand races, counted by the closest gap, [0] caught up. Null when one race is on show. */
  let batch = null;
  /** The race on show: its blocks in order (1 attacker, 0 everyone else) and how many have landed. */
  let race = null;
  let stop = null; // stops the animation; null when nothing moves

  const q = () => Number(share.value) / 100;
  const z = () => Number(depth.value);

  // Setting the odds

  function showOdds() {
    setText(part(root, "share-label"), `${share.value}%`);
    setText(part(root, "depth-label"), depth.value);
    share.setAttribute("aria-valuetext", `${share.value}%`);
  }

  /** The table in the sources: both estimates for the share on the slider. */
  function showTable() {
    const table = chapter?.querySelector("[data-table]");
    if (!table) return;
    setText(part(chapter, "table-share"), `${share.value}%`);
    table.replaceChildren(
      ...Array.from({ length: TABLE_ROWS }, (_, i) =>
        el("tr", {}, [
          el("th", { scope: "row", text: String(i + 1) }),
          el("td", { text: chanceWords(attackerSuccess(q(), i + 1)) }),
          el("td", { text: chanceWords(attackerSuccessExact(q(), i + 1)) }),
        ]),
      ),
    );
  }

  function sayOdds() {
    const chance = attackerSuccess(q(), z());
    if (chance >= 1) {
      setText(say, "With half the power or more, the attacker always catches up in the end.");
      return;
    }
    setParts(say, [
      `By the whitepaper's estimate, an attacker with ${share.value}% of the power catches up ${blocks(z())} ${chance < 1e-6 ? "" : "about "}`,
      el("strong", { text: timesWords(chance) }),
      ".",
    ]);
  }

  /** Once the slider has settled, so a screen reader hears one sentence and not forty. */
  const settled = debounce(() => {
    if (!race && !batch) sayOdds();
    showTable();
  }, 350);

  function changed() {
    halt();
    race = null;
    races = 0;
    batch = null;
    showOdds();
    settled();
    paintTrack();
  }

  // Racing

  function startRace() {
    batch = null;
    const after = [];
    const { won, headStart } = runRace(rng, q(), z(), after);
    // During the wait the attacker's blocks fall at random moments between the honest ones.
    const wait = [
      ...Array.from({ length: z() }, (_, i) => ({ at: (i + 1) / z(), who: 0 })),
      ...Array.from({ length: headStart }, () => ({ at: rng(), who: 1 })),
    ].sort((a, b) => a.at - b.at);
    const order = [...wait.map((b) => b.who), ...after];
    race = { order, won, landed: 0, honest: 0, attacker: 0, time: 0 };
    race.length = Math.min(LONGEST_MS, order.length * PER_BLOCK_MS);
    races++;
    if (reducedMotion()) {
      land(order.length);
      sayRace();
    } else {
      setText(say, "Racing\u2026");
      halt();
      let last = 0;
      stop = whileVisible(root, (time) => {
        const delta = last ? Math.min(50, time - last) : 0;
        last = time;
        frame(delta);
      });
    }
    paintTrack();
  }

  function frame(delta) {
    race.time += delta;
    const count = Math.max(1, Math.floor(Math.min(1, race.time / race.length) * race.order.length));
    if (count === race.landed) return;
    land(count);
    paintTrack();
    if (race.landed < race.order.length) return;
    halt();
    sayRace();
  }

  function halt() {
    stop?.();
    stop = null;
  }

  /** Lands blocks up to the given count. */
  function land(count) {
    while (race.landed < count) {
      if (race.order[race.landed++]) race.attacker++;
      else race.honest++;
    }
  }

  function sayRace() {
    const start = `Race ${formatInt(races)}: the attacker `;
    setParts(
      say,
      race.won
        ? [`${start}mined `, el("strong", { text: blocks(race.attacker) }), " and caught up. The payment can be undone."]
        : [`${start}fell `, el("strong", { text: blocks(race.honest - race.attacker) }), " behind and gave up. The payment stands."],
    );
  }

  function runMany() {
    halt();
    race = null;
    batch = countClosest(rng, later, q(), z(), MANY);
    const chance = attackerSuccess(q(), z());
    const estimate =
      chance >= 1
        ? "At half the power or more, that is certain."
        : `The estimate is ${chance < 1e-6 ? "" : "about "}${timesWords(chance)}.`;
    setParts(say, [
      "The attacker won ",
      el("strong", { text: `${formatInt(batch[0])}\u00a0of\u00a0${formatInt(MANY)}` }),
      ` races. ${estimate}`,
    ]);
    paintTrack();
  }

  // Drawing

  /** How close the attacker got: a bar for each closest gap, from the start to caught up. */
  function paintBatch(ctx, width, height, color, font) {
    const type = (weight) => `${weight} ${color["fs-chart"]} ${color["font-sans"]}`;
    const wide = (words) => ctx.measureText(words).width;
    const gaps = Array.from(batch, (_, i) => batch.length - 1 - i); // z behind on the left, 0 on the right
    const most = Math.max(...batch);

    ctx.font = type(550);
    ctx.fillStyle = color.muted;
    const titles = ["How close the attacker got, in blocks behind", "Closest, in blocks behind", "Blocks behind"];
    ctx.fillText(titles.find((words) => wide(words) <= width) ?? titles.at(-1), 0, font);

    // Every bar has one width. The last stands apart, over its longer name.
    ctx.font = type(700);
    const goal = "Caught up";
    const last = Math.ceil(wide(goal));
    const pitch = (width - last - font) / (gaps.length - 1);
    const bar = Math.min(pitch - 2, last, font * 4);
    const middle = (gap) => (gap === 0 ? width - last / 2 : (batch.length - 1 - gap) * pitch + pitch / 2);
    const ground = Math.round(height - font * 1.7);
    const top = font * 3.4; // under the title and the count of the tallest bar

    // A count over every bar where they fit, or over the tallest and the last where they do not.
    const all = pitch >= wide("000") + 2;
    for (const gap of gaps) {
      const count = batch[gap];
      const x = middle(gap);
      const tall = count === 0 ? 0 : Math.max(2, Math.round(((ground - top) * count) / most));
      ctx.fillStyle = color[gap === 0 ? "accent" : "edge"];
      ctx.beginPath();
      ctx.roundRect(x - bar / 2, ground - tall, bar, tall, [Math.min(4, tall), Math.min(4, tall), 0, 0]);
      ctx.fill();
      ctx.textAlign = "center";
      ctx.font = type(gap === 0 ? 700 : 500);
      ctx.fillStyle = color[gap === 0 ? "ink" : "muted"];
      if (all || gap === 0 || count === most) ctx.fillText(formatInt(count), x, ground - tall - font * 0.4);
      ctx.fillText(gap === 0 ? goal : String(gap), x, height - font * 0.2);
    }
    ctx.textAlign = "start";
    ctx.fillStyle = color["hair-strong"];
    ctx.fillRect(0, ground, width, 1);

    const list = gaps.slice(0, -1).map((gap) => `${formatInt(batch[gap])} got to ${formatInt(gap)} behind`);
    const words = `${formatInt(MANY)} races by how close the attacker got: ${list.join(", ")}, ${formatInt(batch[0])} caught up.`;
    if (track.getAttribute("aria-label") !== words) track.setAttribute("aria-label", words);
  }

  function paintTrack() {
    const { ctx, width, height } = fitCanvas(track);
    const color = tokens(root, ["ink-2", "muted", "ink", "edge", "accent", "hair-strong", "font-sans", "fs-chart"]);
    const font = Number.parseFloat(color["fs-chart"]);
    const racing = race && race.landed < race.order.length;
    setText(run, racing ? "Start over" : race ? "Run again" : "Run the race");
    if (batch) {
      paintBatch(ctx, width, height, color, font);
      return;
    }
    const honest = race ? race.honest : z();
    const attacker = race ? race.attacker : 0;
    // Room for the longest start: the shared block and twelve to redo.
    const pitch = Math.min(50, width / 13.2);
    const size = Math.round(pitch * 0.74);
    const room = Math.floor((width - size) / pitch) + 1;
    const tip = Math.max(honest, attacker);
    const skip = Math.max(0, tip + 1 - room); // columns that have moved off to the left
    const x = (column) => (column - skip) * pitch;
    const rowTop = [font * 1.7, height - size - 1];

    ctx.font = `550 ${color["fs-chart"]} ${color["font-sans"]}`;
    ctx.fillStyle = color.muted;
    ctx.fillText("Everyone else", 0, font);
    const behind = honest - attacker;
    const state = behind > 0 ? `${formatInt(behind)} behind` : behind < 0 ? `${formatInt(-behind)} ahead` : "level";
    ctx.fillText(`Attacker, ${state}`, 0, rowTop[1] - font * 0.75);
    if (skip === 0) {
      ctx.font = `500 ${color["fs-chart"]} ${color["font-sans"]}`;
      ctx.fillText("payment", x(1), rowTop[0] + size + font * 1.2);
    }

    const box = (column, y, style) => {
      if (column < skip) return;
      if (column > skip && style !== "gap") {
        ctx.fillStyle = color["hair-strong"];
        ctx.fillRect(x(column) - (pitch - size), y + size / 2 - 1, pitch - size, 2);
      }
      ctx.beginPath();
      ctx.roundRect(x(column) + 0.75, y + 0.75, size - 1.5, size - 1.5, size * 0.24);
      if (style === "gap") {
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = color.edge;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.fillStyle = color[style];
        ctx.fill();
      }
    };
    // Column 0 is the last block both sides agree on. The payment is in column 1.
    box(0, rowTop[0], "edge");
    box(0, rowTop[1], "edge");
    for (let i = Math.max(1, skip); i <= honest; i++) box(i, rowTop[0], "ink-2");
    for (let i = Math.max(1, skip); i <= attacker; i++) box(i, rowTop[1], "accent");
    for (let i = Math.max(attacker + 1, skip); i <= honest; i++) box(i, rowTop[1], "gap");

    const words = race
      ? `Two chains since the payment. Everyone else has ${blocks(honest)}. The attacker has ${formatInt(attacker)}, ${state}.`
      : `Two chains. The attacker is ${blocks(z())} behind.`;
    // While blocks are landing the words wait for the last one.
    if ((!race || race.landed === race.order.length) && track.getAttribute("aria-label") !== words) track.setAttribute("aria-label", words);
  }

  share.addEventListener("input", changed);
  depth.addEventListener("input", changed);
  run.addEventListener("click", startRace);
  part(root, "many").addEventListener("click", runMany);

  for (const control of root.querySelectorAll("button, input")) control.disabled = false;
  showOdds();
  sayOdds();
  showTable();
  keepDrawn(track, paintTrack);
  document.fonts?.ready.then(paintTrack);
}
