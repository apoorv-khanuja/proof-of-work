import test from "node:test";
import assert from "node:assert/strict";
import {
  INTERVAL,
  TARGET_SPACING,
  TARGET_TIMESPAN,
  clampTimespan,
  explainRetarget,
  formatDaysHours,
  isRetargetHeight,
  nextBits,
  permittedTransition,
  windowStartHeight,
} from "../../site/js/lib/retarget.js";
import { ruleWords, whyWords } from "../../site/js/labs/retarget.js";
import { hexToBytes } from "../../site/js/lib/bytes.js";
import { parseHeader } from "../../site/js/lib/header.js";
import { SNAPSHOT_RETARGET } from "../../site/js/lib/snapshot.js";
import { difficultyFromBits } from "../../site/js/lib/target.js";

test("the constants are Bitcoin's", () => {
  assert.equal(TARGET_TIMESPAN, 14 * 24 * 60 * 60);
  assert.equal(TARGET_SPACING, 600);
  assert.equal(INTERVAL, 2016);
});

// Bitcoin Core, src/test/pow_tests.cpp. [case, height of last block, first time, last time, bits, expected]
const CORE = [
  ["get_next_work", 32255, 1261130161, 1262152739, 0x1d00ffff, 0x1d00d86a],
  ["get_next_work_pow_limit", 2015, 1231006505, 1233061996, 0x1d00ffff, 0x1d00ffff],
  ["get_next_work_lower_limit_actual", 68543, 1279008237, 1279297671, 0x1c05a3f4, 0x1c0168fd],
  ["get_next_work_lower_limit_rounding", 68543, 1279297671 - 302400, 1279297671, 0x1c05a3f5, 0x1c0168fd],
  ["get_next_work_negative_actual", 68543, 1279297671, 1279008237, 0x1c05a3f4, 0x1c0168fd],
  ["get_next_work_upper_limit_actual", 46367, 1263163443, 1269211443, 0x1c387f6f, 0x1d00e1fd],
];

for (const [name, height, first, last, bits, expected] of CORE) {
  test(`Bitcoin Core vector: ${name}`, () => {
    assert.equal(nextBits(bits, first, last), expected);
    assert.equal(permittedTransition(height + 1, bits, expected), true);
  });
}

test("Bitcoin Core: one step past either limit is not permitted", () => {
  assert.equal(permittedTransition(68544, 0x1c05a3f4, 0x1c0168fd - 1), false);
  assert.equal(permittedTransition(46368, 0x1c387f6f, 0x1d00e1fd + 1), false);
});

test("Bitcoin Core vector: get_next_work_first_block_time", () => {
  // Two periods of blocks exactly 600 s apart. The window is the second period's own first and
  // last block, so it holds 2,015 gaps and difficulty rises by a hair.
  const time = (height) => 1269211443 + height * 600;
  const last = 2 * INTERVAL - 1;
  const first = windowStartHeight(last);
  assert.equal(first, INTERVAL);
  assert.equal(nextBits(0x1c05a3f4, time(first), time(last)), 0x1c05a33c);
  assert.equal(permittedTransition(last + 1, 0x1c05a3f4, 0x1c05a33c), true);
});

test("Bitcoin Core: permitted_difficulty_transition_no_retarget", () => {
  const height = INTERVAL + 1;
  assert.equal(permittedTransition(height, 0x1c05a3f4, 0x1c05a3f4), true);
  assert.equal(permittedTransition(height, 0x1c05a3f4, 0x1c05a3f3), false);
  assert.equal(permittedTransition(height, 0x1c05a3f4, 0x1c05a3f5), false);
});

test("bits change only at multiples of 2,016", () => {
  assert.equal(isRetargetHeight(2016), true);
  assert.equal(isRetargetHeight(2015), false);
  assert.equal(isRetargetHeight(32256), true);
});

test("the measured time is held between a quarter and four times two weeks", () => {
  assert.equal(clampTimespan(-5), 302_400);
  assert.equal(clampTimespan(302_401), 302_401);
  assert.equal(clampTimespan(1e9), 4_838_400);
});

test("explainRetarget reports one adjustment in full", () => {
  const half = explainRetarget(0x1c05a3f4, 1000, 1000 + TARGET_TIMESPAN / 2);
  assert.equal(half.actualSeconds, 604_800);
  assert.equal(half.limited, false);
  assert.ok(Math.abs(half.ratio - 2) < 1e-4);
  assert.equal(half.averageInterval, 604_800 / 2015);
  assert.equal(half.newDifficulty, difficultyFromBits(half.newBits));

  const fast = explainRetarget(0x1c05a3f4, 1279008237, 1279297671);
  assert.equal(fast.actualSeconds, 289_434);
  assert.equal(fast.clampedSeconds, 302_400);
  assert.equal(fast.limited, true);
  assert.equal(fast.newBits, 0x1c0168fd);
  assert.ok(Math.abs(fast.ratio - 4) < 1e-3);
});

test("a real adjustment: three real headers around block 981,792", () => {
  const [first, last, next] = ["periodFirst", "periodLast", "nextFirst"].map((key) => ({
    height: SNAPSHOT_RETARGET[key].height,
    ...parseHeader(hexToBytes(SNAPSHOT_RETARGET[key].headerHex)),
  }));
  assert.equal(windowStartHeight(last.height), first.height);
  assert.equal(isRetargetHeight(next.height), true);
  assert.equal(first.bits, 0x17021709);
  assert.equal(last.bits, first.bits);
  assert.equal(nextBits(last.bits, first.time, last.time), 0x170238da);
  assert.equal(next.bits, 0x170238da);
  const real = explainRetarget(last.bits, first.time, last.time);
  assert.equal(real.actualSeconds, 1_286_060);
  assert.equal(formatDaysHours(real.actualSeconds), "14 days 21 hours");
  assert.equal(((1 - real.ratio) * 100).toFixed(1), "5.9");
});

test("days and hours", () => {
  assert.equal(formatDaysHours(TARGET_TIMESPAN), "14 days");
  assert.equal(formatDaysHours(90_000), "1 day 1 hour");
  assert.equal(formatDaysHours(86_399), "1 day");
  assert.equal(formatDaysHours(36_000), "10 hours");
});

test("an adjustment is a percentage, unless a plain word says the same", () => {
  // Real adjustments from one easy target: a period of `days` days against the fourteen it should take.
  const words = (days) => ruleWords(explainRetarget(0x1c05a3f4, 0, Math.round(days * 86_400)));
  assert.equal(words(14), "the rule left difficulty alone");
  assert.equal(words(7), "the rule doubled difficulty");
  assert.equal(words(7.1), "the rule raised difficulty by 97%");
  assert.equal(words(6.9), "the rule raised difficulty by 103%");
  assert.equal(words(28), "the rule halved difficulty");
  assert.equal(words(27), "the rule cut difficulty by 48%");
  assert.equal(words(13), "the rule raised difficulty by 7.7%");
  assert.equal(words(3), "the rule raised difficulty fourfold, its limit");
  assert.equal(words(60), "the rule cut difficulty by 75%, its limit");
});

test("the reason for the pace: a plain word at exactly twice or half, else the figure on show", () => {
  assert.equal(whyWords("1.00×"), "");
  assert.equal(whyWords("2.00×"), ", now that difficulty has doubled");
  assert.equal(whyWords("0.50×"), ", now that difficulty has halved");
  assert.equal(whyWords("1.97×"), ", now that difficulty is 1.97×");
  assert.equal(whyWords("0.48×"), ", now that difficulty is 0.48×");
});
