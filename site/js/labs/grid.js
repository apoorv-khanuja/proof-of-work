// Chapter 8, in three steps. The reader runs a small grid by hand for three days, sees those days
// beside a simple rule, tries rules on the rest of the period, then knocks out a wind farm. The model is lib/grid.js, the
// pictures are grid-draw.js and every changing word is in grid-words.js.

import { satsPerKwh, subsidySats } from "../lib/energy.js";
import { formatInt, formatSig, formatStamp } from "../lib/format.js";
import {
  SHIFT_SEEDS,
  compareRuns,
  createScenario,
  initialState,
  preview,
  runEvent,
  runPeriod,
  stepDispatch,
  strategies,
  tippingDelayS,
} from "../lib/grid.js";
import { getTipOrSnapshot, snapshotBlock } from "../lib/mempool.js";
import { keepDrawn } from "../ui/canvas.js";
import { el, part, reducedMotion, setText, whileVisible } from "../ui/dom.js";
import { drawFault, drawGrid, planLabels, secondAt, windowOn } from "./grid-draw.js";
import * as words from "./grid-words.js";

/** The machine used for the miners' income: Antminer S21 XP, from chapter 7's list. */
const JOULES_PER_TERAHASH = 13.5;
/** Days the reader runs by hand, and how long each takes. */
const SHIFT_DAYS = 3;
const DAY_S = 12;
/** Time runs this much slower while the town is short, so nobody misses it. */
const SHORT_PACE = 0.5;
/** A line is shown once its state has lasted this long, so the words do not flicker. */
const HOLD_MS = 1000;
/** The least time between two spoken lines about a shortage. */
const ANNOUNCE_MS = 5000;
/** How long the fault takes to draw. The words and the button land with it. */
const FAULT_S = 2.4;
/** Less of the picture than this on screen, and the game waits. */
const SEEN = 0.6;

/**
 * Writes a sentence only when its words change, so it is not read out twice. Where it names what the
 * miners run on, the word carries the picture's colour for it.
 */
function sentence(node, pieces) {
  if (node.textContent === words.plainText(pieces)) return;
  node.replaceChildren(
    ...words.markSources(pieces).flatMap((p) => {
      if (typeof p === "string") return p;
      if (p.strong) {
        // "7 million" stays in one piece, and "sats a day" may take the next line.
        const [, number, unit] = p.strong.match(/^(.+?)( sats a\u00a0day)?$/);
        return el("strong", {}, [el("span", { class: "nowrap", text: number }), ...(unit ? [unit] : [])]);
      }
      // The colour holds on to the first word, and the rest may take the next line.
      const [first, ...rest] = p.text.split(/(?= )/);
      return [el("span", { class: `grid__source grid__source--${p.source}`, text: first }), ...rest];
    }),
  );
}

/** "3.2 hours" with the number large and the unit small. */
function figure(node, text) {
  if (node.textContent === text) return;
  const [value, ...rest] = text.split(" ");
  const unit = rest.join(" ");
  node.replaceChildren(value, ...(unit ? [" ", el("span", { class: "stat__unit", text: unit })] : []));
}

/** What a run added between two points in time. */
const between = (later, earlier) =>
  Object.fromEntries(Object.keys(later).map((key) => [key, later[key] - earlier[key]]));

/** @param {HTMLElement} root */
export function init(root) {
  const get = (name) => part(root, name);
  const chapter = root.closest(".chapter") ?? document;
  const outside = (name) => chapter.querySelector(`[data-${name}]`);
  const canvas = get("canvas");
  const traceCanvas = get("trace");
  const say = get("say");
  const toggle = get("switch");
  const delay = get("delay");
  const stops = [...root.querySelectorAll('[name="grid-rule"]')];
  const still = reducedMotion();

  let tip = { ...snapshotBlock(), live: false };
  let act = "shift";
  let dirty = true;
  let last = 0; // when the last frame was drawn
  let rest = null; // stops the animation; null while nothing moves
  /** Something changed: draw it, and keep drawing for as long as anything moves. */
  function touch() {
    dirty = true;
    if (rest) return;
    last = performance.now();
    rest = whileVisible(root, frame);
  }

  // The scenario, and the runs the reader's is compared with.
  let scenario;
  let baseline; // no miners
  let nonstop; // miners always on
  let plan;
  let shiftSteps;
  let without; // for each block of the shift, the totals so far with no miners
  let sameDays; // the reader's three days, run by "spare power only"
  let fullDay; // sats a day of the rule that earns most: a full bar, for every bar on the stage
  let rules; // for each rule, what it does in the days after the shift

  // Step 1. `phase` is ready, running, paused, evening or done, and then step 2 takes over.
  let phase = "ready";
  let state;
  let flips; // the reader's switching, which also replays the run
  let on = false;
  let ahead; // every block as played, or as it will be if the switch stays where it is
  let before = null; // the forecast before the last flip, for a short blend
  let blend = 1;
  let position = 0; // in blocks, with a fraction while time runs
  let prompted = false; // the one pause before the first evening
  let chartSeen = false;

  // Step 2.
  let rule = null; // the one chosen
  let played = false; // a shift has been finished before, so new weather is worth offering

  // Step 3.
  let fault = null; // { stay, drop }
  let faultTop = 0;
  let faultMark = null;
  let faultClock = -1; // seconds of the trace on show; negative before the fault
  let faultRun = 0; // how far the drawing is, from 0 to 1

  const minerRate = () =>
    satsPerKwh({
      difficulty: tip.difficulty,
      joulesPerTerahash: JOULES_PER_TERAHASH,
      blockRewardSats: subsidySats(tip.height),
    });

  const ruleStrategy = (name) =>
    name === "always" ? strategies.always : strategies.strike(words.ruleLimit(name, scenario.params));

  /** Brings the stage back if a part of it is off the screen, where the screen can hold all of it. */
  function keepInView() {
    const box = root.getBoundingClientRect();
    const bar = document.querySelector(".bar")?.getBoundingClientRect().bottom ?? 0;
    if (box.height > window.innerHeight - bar) return;
    if (box.top < bar || box.bottom > window.innerHeight) bringBack();
  }

  const aDay = (sats, blocks) => words.perDay(sats, blocks, scenario.params);

  // ----- The run

  /** Works out the shift from the current block on, as it will be with the switch as it is. */
  function look() {
    let next = state;
    while (next.t < shiftSteps) {
      const { state: after, result } = stepDispatch(scenario, next, { minersOn: on });
      ahead[next.t] = result;
      next = after;
    }
  }

  function playTo(t) {
    while (state.t < Math.min(t, shiftSteps)) {
      state = stepDispatch(scenario, state, { minersOn: on }).state;
    }
  }

  /** Plays from the start to block `t` with a strategy. */
  function replay(strategy, t) {
    let next = initialState(scenario);
    while (next.t < t) {
      const minersOn = strategy({ t: next.t, scenario, state: next, preview: preview(scenario, next) });
      next = stepDispatch(scenario, next, { minersOn }).state;
    }
    return next;
  }

  function buildScenario() {
    const seed = Number(root.dataset.seed);
    scenario = createScenario({ seed: Number.isFinite(seed) ? seed : 1, minerSatsPerKwh: minerRate() });
    baseline = runPeriod(scenario, strategies.never);
    nonstop = runPeriod(scenario, strategies.always);
    plan = planLabels(scenario, baseline.steps);
    shiftSteps = Math.min(scenario.params.steps, SHIFT_DAYS * plan.day);
    without = [initialState(scenario)];
    while (without.length <= shiftSteps) without.push(stepDispatch(scenario, without.at(-1), { minersOn: false }).state);
    without = without.map((s) => s.totals);
    const never = without[shiftSteps];
    sameDays = replay(ruleStrategy("spare"), shiftSteps).totals;
    // A rule's days start from a grid whose miners have been off, so nothing of the reader's is in them.
    const rest = between(baseline.totals, never);
    rules = Object.fromEntries(
      words.RULES.map((name) => {
        const play = ruleStrategy(name);
        const run = runPeriod(scenario, (block) => block.t >= shiftSteps && play(block));
        const totals = between(run.totals, never);
        return [name, { totals, base: rest, split: compareRuns(rest, totals) }];
      }),
    );
    fullDay = Math.max(...words.RULES.map((name) => aDay(rules[name].totals.minerSats, scenario.params.steps - shiftSteps)));
    const half = outside("half");
    if (half) setText(half, `${words.number(scenario.params.minerMw / 2)} MW`);
    const neverStop = outside("never-stop");
    if (neverStop) setText(neverStop, words.neverStopWords(rules, scenario.params));
    // The page's own words stand alone for a reader without scripts. These name the rules in the game.
    const spare = outside("spare-lesson");
    if (spare) setText(spare, words.SPARE_LESSON);
    const gas = outside("gas-lesson");
    if (gas) setText(gas, words.gasLesson(rules, scenario.params, scenario.params.steps - shiftSteps));
    const lesson = outside("never-stopped");
    if (lesson) setText(lesson, words.neverStopLesson(rules));
    outside("facts")?.replaceChildren(...words.facts(scenario, minerRate()).map((text) => el("li", { text })));
  }

  /** Shortly before the evening of a day, and whether miners left on would leave the town short. */
  function eveningOf(day) {
    const start = day * plan.day;
    const at = (hour) => start + Math.round((hour / 24) * plan.day);
    for (let t = at(15); t < start + plan.day; t++) {
      if (nonstop.steps[t].unservedMw > words.DUST) return { t: Math.max(at(15), t - Math.round(plan.day / 12)), risk: true };
    }
    return { t: at(17), risk: false };
  }

  function newPeriod() {
    buildScenario();
    // What a shift showed is not told before it is played.
    outside("takeaway")?.classList.remove("is-told");
    state = initialState(scenario);
    flips = [];
    on = false;
    ahead = new Array(shiftSteps);
    before = null;
    blend = 1;
    position = 0;
    prompted = false;
    look();
    rule = null;
    for (const stop of stops) stop.checked = false;
    faultClock = -1;
    faultRun = 0;
    delay.value = String(scenario.params.minerTripDelayS);
    measureFault();
    solveFault();
    get("announce").textContent = "";
    showSwitch();
    speak({ text: words.GOAL });
    showAct("shift");
    setPhase("ready");
    showFigures();
    showRule();
    showTable();
  }

  /** Back to the first step. The reader's place on the keyboard goes with them. */
  function playAgain() {
    newPeriod();
    get("play").focus({ preventScroll: true });
  }

  /** Same weather, same switching, a new income per kWh. */
  function reprice() {
    const t = state.t;
    buildScenario();
    state = replay(strategies.manual(flips), t);
    showFigures();
    showRule();
    showTable();
  }

  const blockAt = (i) => {
    const b = ahead[i];
    const a = blend < 1 && before && i >= state.t ? before[i] : b;
    const share = 1 - (1 - blend) ** 3;
    const mix = (key) => a[key] + (b[key] - a[key]) * share;
    return { gas: mix("gasMw"), miner: mix("minerMw"), curtailed: mix("curtailedMw"), unserved: mix("unservedMw"), short: b.unservedMw > words.DUST };
  };

  // ----- Step 1: your shift

  let shownKey = "";
  let waiting = { key: "", since: 0 };
  function speak({ text, short = false, key = "" }) {
    shownKey = key;
    waiting = { key: "", since: 0 };
    sentence(say, [text]);
    say.classList.toggle("is-short", short);
  }

  /** The line for the current block. A shortage goes straight in; the rest must last a while. */
  function speakBlock() {
    const line = words.blockWords(ahead[state.t], preview(scenario, state).off);
    if (line.key === shownKey) {
      waiting.key = "";
      return;
    }
    const time = performance.now();
    if (line.short) speak(line);
    else if (shownKey === "short") speak({ key: "again", text: "The town has power again." });
    else if (waiting.key !== line.key) waiting = { key: line.key, since: time };
    else if (time - waiting.since >= HOLD_MS) speak(line);
  }

  // Spoken for screen readers while time runs: shortages, at a calm pace, and each day's end.
  let toldShort = false;
  let toldAt = -Infinity;
  function announce(text) {
    setText(get("announce"), text);
  }
  function announceShort() {
    const isShort = phase === "running" && ahead[Math.min(state.t, shiftSteps - 1)].unservedMw > words.DUST;
    const time = performance.now();
    if (isShort === toldShort || time - toldAt < ANNOUNCE_MS) return;
    toldShort = isShort;
    toldAt = time;
    announce(isShort ? "The town is short of power." : "The town has power again.");
  }

  const daySummary = (day) => {
    const cut = (list) => list.slice(day * plan.day, (day + 1) * plan.day);
    return words.dayWords(day + 1, cut(ahead), cut(baseline.steps), scenario.params);
  };

  let describedAt = -Infinity;
  function showFigures() {
    const { totals } = state;
    figure(get("sats"), words.earned(totals.minerSats));
    // The block under way counts as soon as it is short, as the picture and the sentence do.
    const underWay = position > state.t && ahead[state.t]?.unservedMw > words.DUST;
    const shortBlocks = totals.unservedBlocks + (underWay ? 1 : 0);
    figure(get("short"), words.duration(shortBlocks, scenario.params));
    get("short-stat").classList.toggle("is-short", shortBlocks > 0);
    const where = words.clock(state.t, shiftSteps, scenario.params);
    showStamp();
    // The picture's own words keep a calm pace while time runs.
    const time = performance.now();
    if (phase === "running" && time - describedAt < 3000) return;
    describedAt = time;
    const b = ahead[Math.min(state.t, shiftSteps - 1)];
    const w = formatInt;
    canvas.setAttribute(
      "aria-label",
      `${where}. Supply: wind ${w(b.windMw)}, sun ${w(b.solarMw)} and gas ${w(b.gasMw)} megawatts. ` +
        `The town needs ${w(b.demandMw)} and the miners use ${w(b.minerMw)}. ` +
        `Wasted: ${w(b.curtailedMw)}. Missing: ${w(b.unservedMw)}.`,
    );
  }

  /**
   * The stage's top line: the step, or the time of day once the days run. While the stage shows sats
   * it also says at which block their rate was read.
   */
  function showStamp() {
    const days = act === "shift" && phase !== "ready";
    const sats = days || act === "rule";
    setText(get("sats-stamp"), sats ? words.satsStamp(tip) : "");
    setText(get("where"), days ? words.clock(state.t, shiftSteps, scenario.params) : words.STEPS[act]);
  }

  function showSwitch() {
    toggle.setAttribute("aria-checked", String(on));
    setText(get("switch-label"), on ? "Miners on" : "Miners off");
  }

  /**
   * Time standing still with the miners on is when the switch matters, so nothing beside it is
   * filled. With them off, or before the start, the way on is the one main action.
   */
  function rankButtons() {
    const main = phase === "ready" || (phase !== "running" && !on);
    for (const key of ["play", "ahead"]) get(key).classList.toggle("btn--primary", main);
  }

  /** Every phase shows only the controls that work in it, and one of them stands out. */
  function setPhase(next) {
    phase = next;
    const running = phase === "running";
    const ready = phase === "ready";
    const play = get("play");
    // One thing to press at the start. Then the switch comes, and stays.
    toggle.hidden = ready;
    get("head").classList.toggle("is-goal", ready);
    play.hidden = still && !ready;
    setText(play, running ? "Pause" : ready ? "Start" : "Continue");
    get("ahead").hidden = !still || ready;
    get("skip").hidden = ready || running;
    get("weather").hidden = !ready || !played;
    rankButtons();
    showStamp();
    say.setAttribute("aria-live", running ? "off" : "polite");
    touch();
  }

  /** While time stands still: what the picture on show holds, with the switch as it is. */
  function speakAhead() {
    const { start, span } = windowOn(canvas.clientWidth, position, shiftSteps);
    speak(words.aheadWords(ahead.slice(state.t, Math.ceil(start + span)), on, preview(scenario, state).off));
  }

  function flip() {
    if (act !== "shift" || phase === "ready" || phase === "done") return;
    // The block under way ends as it began: what has happened, a shortage too, is not taken back.
    if (position > state.t) playTo(state.t + 1);
    if (state.t >= shiftSteps) {
      finishShift();
      return;
    }
    before = ahead.slice();
    on = !on;
    flips.push({ t: state.t, on });
    look();
    blend = still ? 1 : 0;
    showSwitch();
    rankButtons();
    if (phase === "running") {
      // At once: what the switch has just done must not wait.
      const line = words.blockWords(ahead[state.t], preview(scenario, state).off);
      speak(line);
      announce(line.text);
    } else if (phase === "evening") speak(words.eveningWords(on, eveningOf(0).risk));
    else speakAhead();
    showFigures();
    touch();
  }

  function bringBack() {
    root.scrollIntoView({ block: "start", behavior: "instant" });
  }

  function run() {
    // Without motion time waits, and the reader moves it on.
    setPhase(still ? "paused" : "running");
    keepInView();
    // At once: the figures now stand where the goal's last lines were, so the goal cannot stay.
    if (still) speakAhead();
    else speak(words.blockWords(ahead[state.t], preview(scenario, state).off));
    // The switch is what matters now, so Space should reach it.
    toggle.focus({ preventScroll: true });
  }

  function pause() {
    if (phase === "running") setPhase("paused");
  }

  function pauseForEvening(evening) {
    prompted = true;
    playTo(evening.t);
    position = state.t;
    speak(words.eveningWords(on, evening.risk));
    setPhase("evening");
    showFigures();
  }

  /** Without motion, time moves in half days: to each evening, then to midnight. */
  function stepAhead() {
    const day = Math.floor(state.t / plan.day);
    const evening = eveningOf(day);
    if (state.t < evening.t) {
      if (day === 0) {
        pauseForEvening(evening);
        return;
      }
      playTo(evening.t);
      speak(words.eveningWords(on, evening.risk));
    } else {
      playTo((day + 1) * plan.day);
      if (state.t >= shiftSteps) {
        finishShift();
        return;
      }
      speak(daySummary(day));
    }
    position = state.t;
    setPhase("paused");
    showFigures();
  }

  function finishShift() {
    // Read before anything is hidden: a hidden control has already lost its focus.
    const hadFocus = root.contains(document.activeElement);
    playTo(shiftSteps);
    played = true;
    position = state.t;
    setPhase("done");
    showFigures();
    showRule();
    showTable();
    showAct("rule");
    if (hadFocus) get("outcome").focus({ preventScroll: true });
  }

  function advanceShift(seconds) {
    if (blend < 1) {
      blend = Math.min(1, blend + seconds / 0.3);
      dirty = true;
    }
    announceShort();
    if (phase !== "running") return;
    const isShort = ahead[state.t].unservedMw > words.DUST;
    const day = Math.floor(state.t / plan.day);
    position = Math.min(shiftSteps, position + seconds * (plan.day / DAY_S) * (isShort ? SHORT_PACE : 1));
    const evening = prompted ? null : eveningOf(0);
    if (evening && position >= evening.t) {
      pauseForEvening(evening);
      return;
    }
    playTo(Math.floor(position));
    dirty = true;
    showFigures();
    if (Math.floor(state.t / plan.day) > day) announce(daySummary(day).text);
    if (state.t >= shiftSteps) finishShift();
    else speakBlock();
  }

  // ----- Step 2: the rule

  /** A bar as long as the sats earned in a day, split by where the miners' power came from. */
  function paintBar(bar, sources, length) {
    bar.querySelector("[data-fill]").style.setProperty("--length", String(length));
    for (const piece of bar.querySelectorAll("[data-part]")) {
      const sats = sources[piece.dataset.part];
      piece.style.setProperty("--part", String(sats / 1e6));
      piece.classList.toggle("is-none", !(sats > 0));
    }
  }

  /**
   * One line of the comparison: the sats a day over a number of blocks, the split bar and, if it
   * happened, that the town was short.
   */
  function showRun(key, totals, split, blocks) {
    const line = root.querySelector(`[data-run="${key}"]`);
    const known = totals !== null;
    const figureNode = line.querySelector("[data-earned]");
    const daily = known ? aDay(totals.minerSats, blocks) : 0;
    figure(figureNode, words.daily(daily)); // out of sight before a choice, where it keeps the row's height
    const none = { spare: 0, gas: 0, town: 0 };
    paintBar(line.querySelector(".grid__bar"), known ? words.satsBySource(split, scenario.params) : none, daily / fullDay);
    const town = line.querySelector("[data-town]");
    if (town) town.hidden = !(known && totals.unservedBlocks > 0);
  }

  function pick(name) {
    rule = name;
    showRule();
  }

  /** The reader's days beside the same days on spare power, and below them the rule on show. */
  function showRule() {
    const { params } = scenario;
    const never = without[shiftSteps];
    const over = state.t >= shiftSteps;
    const yours = compareRuns(never, over ? state.totals : never);
    showRun("you", over ? state.totals : never, yours, shiftSteps);
    showRun("same", sameDays, compareRuns(never, sameDays), shiftSteps);
    const chosen = rules[rule];
    root.querySelector('[data-run="rule"]').classList.toggle("is-off", !chosen);
    setText(get("rest"), words.restOfDays(shiftSteps, params));
    if (chosen) setText(get("rule-name"), words.RULE_NAMES[rule]);
    showRun("rule", chosen?.totals ?? null, chosen?.split, params.steps - shiftSteps);
    get("next").setAttribute("aria-disabled", String(!rule));
    sentence(
      get("outcome"),
      rule
        ? words.ruleWords(rule, rules[rule].totals, rules[rule].base, params, shiftSteps)
        : words.yourWords(over ? state.totals : never, yours, params, shiftSteps),
    );
  }

  /** Every bar in full, for "Numbers and sources". */
  function showTable() {
    const body = outside("table")?.querySelector("tbody");
    if (!body) return;
    const never = without[shiftSteps];
    const list = [["same", "Days 1 to 3, spare power only", sameDays, compareRuns(never, sameDays)]];
    if (state.t >= shiftSteps) list.unshift(["you", "Days 1 to 3, you", state.totals, compareRuns(never, state.totals)]);
    const names = { spare: "spare power only", gas: "also on gas", always: "never stop" };
    for (const name of words.RULES) {
      const { totals, split } = rules[name];
      list.push([name, `${words.restOfDays(shiftSteps, scenario.params)}, ${names[name]}`, totals, split]);
    }
    body.replaceChildren(
      ...list.map(([key, name, totals, split]) => {
        const cells = [
          words.mwh(split.fromCurtailmentMwh),
          words.mwh(split.fromGasMwh),
          words.mwh(totals.unservedMwh),
          words.millions(totals.minerSats).replace(" million", ""),
        ];
        return el("tr", { "data-total": key }, [
          el("th", { scope: "row", text: name }),
          ...cells.map((text) => el("td", { text })),
        ]);
      }),
    );
    outside("detail").hidden = false; // the page ships it hidden, because it has no rows yet
  }

  // ----- Step 3: the fault

  const drop = (seconds) => runEvent(scenario, { minersRespond: true, minerTripDelayS: seconds });

  /** What stays the same at every setting of the slider: the scale, and the edge of "too late". */
  function measureFault() {
    const [low, high] = [Number(delay.min), Number(delay.max)];
    faultMark = null;
    faultTop = scenario.params.nominalHz;
    if (!scenario.event) return;
    for (let i = 0; i <= 10; i++) faultTop = Math.max(faultTop, drop(low + ((high - low) * i) / 10).peakHz);
    const edge = tippingDelayS(scenario, { maxDelayS: high });
    if (edge !== null && edge >= low && edge < high) {
      faultMark = { at: (edge - low) / (high - low), text: words.tippingWords(edge) };
    }
  }

  function solveFault() {
    const seconds = Number(delay.value);
    fault = scenario.event && { stay: runEvent(scenario, { minersRespond: false }), drop: drop(seconds) };
    const text = `${seconds.toFixed(2)} seconds`;
    setText(get("delay-label"), text);
    delay.setAttribute("aria-valuetext", text);
    // Moving the slider during a run goes straight to the end of the new one.
    if (faultClock >= 0) faultClock = scenario.params.eventSeconds;
    showFault();
    touch();
  }

  function showFault() {
    const { params } = scenario;
    const line = get("fault-say");
    const over = faultClock >= params.eventSeconds;
    const before = faultClock < 0;
    get("trip").hidden = !before;
    get("trip").disabled = !fault;
    get("back").hidden = !before;
    get("finish").hidden = before;
    get("finish").setAttribute("aria-disabled", String(!over));
    get("restart").hidden = before;
    const mark = get("tipping");
    mark.classList.toggle("is-off", !over || !faultMark);
    if (faultMark) {
      mark.style.setProperty("--at", String(faultMark.at));
      setText(mark, faultMark.text);
    }
    if (!fault) {
      setText(line, "This weather has no windy hour that suits the test. Go back and try new weather.");
      return;
    }
    if (over) {
      sentence(line, words.faultWords(fault.stay, fault.drop, params));
      traceCanvas.setAttribute("aria-label", words.faultPicture(fault.stay, fault.drop, params, faultMark?.text));
    } else {
      setText(line, before ? words.faultAsk(params) : words.FAULT_RUNNING);
      traceCanvas.setAttribute("aria-label", `The grid's frequency before the fault, steady at ${params.nominalHz} Hz.`);
    }
  }

  function trip() {
    const hadFocus = get("trip") === document.activeElement;
    faultClock = still ? scenario.params.eventSeconds : 0;
    showFault();
    if (hadFocus) get("finish").focus({ preventScroll: true });
    keepInView();
    touch();
  }

  function advanceFault(seconds) {
    const end = scenario.params.eventSeconds;
    if (faultClock < 0 || faultClock >= end) return;
    // The pen moves at a steady pace along the squeezed axis, so the first seconds get the most time.
    faultRun = Math.min(1, faultRun + seconds / FAULT_S);
    faultClock = faultRun < 1 ? secondAt(faultRun, end) : end;
    if (faultClock >= end) showFault();
    dirty = true;
  }

  // ----- The stage

  function showAct(name) {
    const hadFocus = root.querySelector(`[data-act="${act}"]`).contains(document.activeElement);
    const moved = name !== act;
    act = name;
    if (name !== "shift") pause();
    for (const panel of root.querySelectorAll("[data-act]")) {
      const current = panel.dataset.act === name;
      panel.classList.toggle("is-on", current);
      panel.inert = !current;
      // Focus must not be left on a button that has gone.
      if (current && moved && hadFocus) panel.querySelector(".grid__say").focus({ preventScroll: true });
    }
    showStamp();
    if (moved && root.getBoundingClientRect().top < 0) bringBack();
    else if (moved) keepInView();
    touch();
  }

  function draw() {
    dirty = false;
    if (act === "shift") {
      drawGrid(canvas, { scenario, plan, at: blockAt, now: position, end: shiftSteps, begun: phase !== "ready" });
    } else if (act === "fault" && fault) {
      drawFault(traceCanvas, { ...fault, params: scenario.params, until: faultClock, topHz: faultTop });
    }
  }

  function frame(time) {
    const seconds = Math.min(0.1, Math.max(0, (time - last) / 1000));
    last = time;
    if (act === "shift") advanceShift(seconds);
    else if (act === "fault") advanceFault(seconds);
    if (dirty) draw();
    const moving = phase === "running" || blend < 1 || (faultClock >= 0 && faultClock < scenario.params.eventSeconds);
    if (moving) return;
    rest?.();
    rest = null;
  }

  function showRate() {
    const rate = outside("rate");
    const chip = outside("chip");
    if (rate) {
      setText(rate, `${formatStamp(tip.height, tip.time)}. At this block's difficulty the miners earn ${formatSig(minerRate())} sats per kWh.`);
    }
    showStamp();
    if (chip) {
      chip.classList.toggle("chip--live", tip.live);
      setText(chip, tip.live ? "Live" : "Snapshot");
    }
  }

  /** The next weather whose three days each have power to spare and an evening that can go wrong. */
  const newSeed = () => SHIFT_SEEDS[(SHIFT_SEEDS.indexOf(scenario.seed) + 1) % SHIFT_SEEDS.length];

  toggle.addEventListener("click", flip);
  get("play").addEventListener("click", () => (phase === "running" ? pause() : run()));
  get("ahead").addEventListener("click", stepAhead);
  get("skip").addEventListener("click", finishShift);
  for (const stop of stops) stop.addEventListener("change", () => pick(stop.value));
  get("next").addEventListener("click", () => {
    if (rule) showAct("fault");
  });
  get("again").addEventListener("click", playAgain);
  get("restart").addEventListener("click", playAgain);
  get("back").addEventListener("click", () => showAct("rule"));
  get("weather").addEventListener("click", () => {
    root.dataset.seed = String(newSeed());
    newPeriod();
    announce("New weather. The picture shows the first days of it.");
  });
  delay.addEventListener("input", solveFault);
  get("trip").addEventListener("click", trip);
  get("finish").addEventListener("click", () => {
    // The words after the stage say what it showed and where it stops. The ending follows them.
    const takeaway = outside("takeaway");
    if (!takeaway || faultClock < scenario.params.eventSeconds) return;
    // The first time in a shift, they take the place of the invitation to play.
    if (!takeaway.classList.contains("is-told")) {
      takeaway.classList.add("is-told");
      announce(words.TAKEAWAY_OPEN);
    }
    takeaway.scrollIntoView({ block: "start" });
    takeaway.focus({ preventScroll: true });
  });
  root.addEventListener("keydown", (event) => {
    // Buttons, sliders and links keep their own Space.
    if (event.key !== " " || act !== "shift" || event.target.closest("button, input, a")) return;
    event.preventDefault();
    if (!event.repeat) flip();
  });

  newPeriod();
  showRate();
  for (const picture of [canvas, traceCanvas]) {
    keepDrawn(picture, () => {
      draw();
    });
  }
  document.fonts?.ready.then(touch);

  // The game waits when the reader looks away.
  new IntersectionObserver(
    (entries) => {
      const seen = entries.at(-1).intersectionRatio >= SEEN;
      if (chartSeen && !seen) pause();
      chartSeen = seen;
    },
    { threshold: [0, SEEN, 1] },
  ).observe(canvas);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pause();
  });
  // Turning a phone moves the page under the reader, so a stage in use is brought back.
  const turned = window.matchMedia("(orientation: landscape)");
  turned.addEventListener("change", () => {
    const box = root.getBoundingClientRect();
    if (chartSeen || (box.top < window.innerHeight && box.bottom > 0 && phase !== "ready")) requestAnimationFrame(bringBack);
  });

  getTipOrSnapshot().then((block) => {
    tip = block;
    showRate();
    reprice();
  });
}
