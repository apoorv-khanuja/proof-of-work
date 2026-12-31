// Chapter 7. One watt, followed to one block. The header sets how many tries a block takes; the
// slider sets how many tries a joule buys. Everything on the stage follows from those two.

import {
  energyPerBlock,
  hashesPerBlock,
  hashrateFromDifficulty,
  joulesToKwh,
  powerFromHashrate,
  satsPerKwh,
  secondsPerBlockAt,
  subsidySats,
  triesPerJoule,
} from "../lib/energy.js";
import { formatInt, formatSI, formatSig, formatStamp, formatWords } from "../lib/format.js";
import { getTipOrSnapshot, snapshotBlock } from "../lib/mempool.js";
import { debounce, el, part, setParts, setText } from "../ui/dom.js";

const YEAR = 31_557_600; // 365.25 days in seconds

/** "12.2 GW" as a large figure and a small unit. */
function showFigure(node, text) {
  const cut = text.indexOf(" ") + 1;
  setParts(node, [text.slice(0, cut), el("span", { class: "stat__unit", text: text.slice(cut) })]);
}

/** @param {HTMLElement} root */
export function init(root) {
  const slider = part(root, "jth");
  const say = part(root, "say");
  const live = part(root, "announce");
  const chapter = root.closest(".chapter") ?? root;
  const marks = [...root.querySelectorAll("[data-machine]")];

  // Start from the saved header, so the figures are there before the network answers.
  let tip = { ...snapshotBlock(), live: false };

  const draw = () => {
    const jth = Number(slider.value);
    const joulesWords = `${jth.toFixed(1)} joules`;
    const here = marks.find((mark) => Number(mark.dataset.machine) === jth);
    for (const mark of marks) mark.setAttribute("aria-pressed", String(mark === here));
    setText(part(root, "jth-label"), joulesWords);
    slider.setAttribute("aria-valuetext", here ? `${joulesWords}, ${here.dataset.name}` : joulesWords);

    const { difficulty } = tip;
    const tries = triesPerJoule(jth);
    const hashes = hashesPerBlock(difficulty);
    const rate = hashrateFromDifficulty(difficulty);
    const power = powerFromHashrate(rate, jth);
    const joules = energyPerBlock(power);
    const kwh = joulesToKwh(joules);
    const subsidy = subsidySats(tip.height);
    const sats = satsPerKwh({ difficulty, joulesPerTerahash: jth, blockRewardSats: subsidy });
    const years = secondsPerBlockAt(1, { difficulty, joulesPerTerahash: jth }) / YEAR;

    setParts(say, [
      "One watt for one second buys about ",
      el("strong", { class: "nowrap", text: `${formatWords(tries)} tries` }),
      " at this efficiency. A block takes about ",
      el("span", { class: "nowrap", text: formatWords(hashes, 3) }),
      " tries.",
    ]);
    showFigure(part(root, "power"), formatSI(power, "W"));
    showFigure(part(root, "energy"), `${formatWords(kwh, 3)} kWh`);
    showFigure(part(root, "sats"), `${formatInt(sats)} sats`);

    // The words around the stage that quote it.
    setText(part(chapter, "years"), `${formatSig(years, 2)} years`);
    setText(part(chapter, "rate"), formatSI(rate, "H/s"));
    const exact = { difficulty, tries, hashes, rate: rate / 1e18, power, joules, kwh, sats, years };
    for (const [key, value] of Object.entries(exact)) {
      setText(chapter.querySelector(`[data-key="${key}"]`), formatSig(value, 10));
    }
    setText(chapter.querySelector('[data-key="jth"]'), jth.toFixed(1));
    setText(chapter.querySelector('[data-key="subsidy"]'), formatInt(subsidy));
  };

  // A drag passes many values. Only the one it stops at is read aloud.
  const announce = debounce(() => setText(live, say.textContent.replace(/\s+/g, " ").trim()), 500);
  const move = () => {
    draw();
    announce();
  };

  slider.addEventListener("input", move);
  slider.disabled = false;
  for (const mark of marks) {
    const jth = Number(mark.dataset.machine);
    const min = Number(slider.min);
    mark.style.setProperty("--at", String((jth - min) / (Number(slider.max) - min)));
    mark.setAttribute("aria-label", `${mark.dataset.name}, ${jth.toFixed(1)} joules`);
    mark.addEventListener("click", () => {
      slider.value = String(jth);
      move();
    });
    mark.disabled = false;
  }
  draw();

  getTipOrSnapshot().then((block) => {
    tip = block;
    const chip = part(root, "chip");
    chip.classList.toggle("chip--live", tip.live);
    setText(chip, tip.live ? "Live" : "Snapshot");
    setText(part(root, "stamp"), formatStamp(tip.height, tip.time));
    draw();
    root.dataset.tip = tip.live ? "live" : "saved";
  });
}
