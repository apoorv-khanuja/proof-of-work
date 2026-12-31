import test from "node:test";
import assert from "node:assert/strict";
import {
  formatDate,
  formatDuration,
  formatInt,
  formatOneIn,
  formatPercent,
  formatSI,
  formatSig,
  formatStamp,
  formatWords,
  hex32,
} from "../../site/js/lib/format.js";

test("formatInt", () => {
  assert.equal(formatInt(1234567), "1,234,567");
  assert.equal(formatInt(4295032833n), "4,295,032,833");
  assert.equal(formatInt(0.4), "0");
});

test("formatSig", () => {
  assert.equal(formatSig(1234.5), "1,230");
  assert.equal(formatSig(12.345), "12.3");
  assert.equal(formatSig(0.012345), "0.0123");
  assert.equal(formatSig(999.9), "1,000");
  assert.equal(formatSig(0), "0");
  assert.equal(formatSig(5, 2), "5.0");
});

test("formatSI", () => {
  assert.equal(formatSI(6.2e20, "H/s"), "620 EH/s");
  assert.equal(formatSI(1.5e12, "H/s"), "1.50 TH/s");
  assert.equal(formatSI(950, "W"), "950 W");
  assert.equal(formatSI(1.2e9, "W", 2), "1.2 GW");
});

test("formatWords", () => {
  assert.equal(formatWords(4295032833), "4.3 billion");
  assert.equal(formatWords(4295032833n), "4.3 billion");
  assert.equal(formatWords(999999), "999,999");
  assert.equal(formatWords(1.2e21, 2), "1.2 sextillion");
});

test("formatPercent and formatOneIn", () => {
  assert.equal(formatPercent(0.1234), "12.3%");
  assert.equal(formatOneIn(0.00025), "1 in 4,000");
  assert.equal(formatOneIn(1 / 4295032833), "1 in 4.3 billion");
  assert.equal(formatOneIn(1 / 5.44044e23), "1 in 544 sextillion");
  assert.equal(formatOneIn(2 ** -24), "1 in 17 million");
  assert.equal(formatOneIn(0), "never");
  assert.equal(formatOneIn(1), "every time");
});

test("formatDuration", () => {
  assert.equal(formatDuration(0), "0 seconds");
  assert.equal(formatDuration(0.2), "under a second");
  assert.equal(formatDuration(1), "1 second");
  assert.equal(formatDuration(45), "45 seconds");
  assert.equal(formatDuration(600), "10 minutes");
  assert.equal(formatDuration(90), "1 minute 30 seconds");
  assert.equal(formatDuration(5400), "1 hour 30 minutes");
  assert.equal(formatDuration(3599.9), "1 hour");
  assert.equal(formatDuration(86_400 * 14), "14 days");
  assert.equal(formatDuration(86_400 * 1.5), "1 day 12 hours");
  assert.equal(formatDuration(31_557_600 * 101), "101 years");
  assert.equal(formatDuration(31_557_600 * 2.5e9), "2.5 billion years");
});

test("dates and stamps are UTC calendar dates with the block first", () => {
  assert.equal(formatDate(1231006505), "3 Jan 2009");
  assert.equal(formatStamp(976656, 1795046400), "Block 976,656 · 19 Nov 2026");
});

test("hex32", () => {
  assert.equal(hex32(0x1d00ffff), "1d00ffff");
  assert.equal(hex32(255), "000000ff");
  assert.equal(hex32(-1), "ffffffff");
});

test("rounding comes before the choice of unit and decimals", () => {
  assert.equal(formatSI(999999, "H/s"), "1.00 MH/s");
  assert.equal(formatSI(999.6, "W"), "1.00 kW");
  assert.equal(formatSI(0.9999, "W"), "1.00 W");
  assert.equal(formatWords(999999999), "1.0 billion");
  assert.equal(formatWords(999999.5), "1.0 million");
  assert.equal(formatWords(9.96e9), "10 billion");
  assert.equal(formatDuration(31_557_600 * 999_999_999), "1.0 billion years");
  assert.equal(formatDuration(31_557_600 * 999_999.6), "1.0 million years");
  assert.equal(formatSig(9.999), "10.0");
  assert.equal(formatSig(99.96), "100");
  assert.equal(formatSig(-9.999), "-10.0");
});

test("formatOneIn never says 1 in 1 for a chance below one", () => {
  assert.equal(formatOneIn(0.7), "1 in 1.4");
  assert.equal(formatOneIn(0.6667), "1 in 1.5");
  assert.equal(formatOneIn(0.5), "1 in 2");
  assert.equal(formatOneIn(1 / 9.97), "1 in 10");
  assert.equal(formatOneIn(0.9999999), "1 in just over 1");
  assert.equal(formatOneIn(1e-320), "1 in over a million septillion");
  assert.equal(formatOneIn(1e-6), "1 in 1.0 million");
  assert.equal(formatOneIn(NaN), "");
});

test("very small numbers, bigints, minus zero and missing values", () => {
  assert.equal(formatSig(1e-12), "0.00000000000100");
  assert.equal(formatSig(1e-30), "less than 0.000000000001");
  assert.equal(formatSig(-1e-30), "more than -0.000000000001");
  assert.equal(formatSig(100n), "100");
  assert.equal(formatSI(5000n, "H"), "5.00 kH");
  assert.equal(formatInt(-0.4), "0");
  assert.equal(formatPercent(-0.0001), "0.0%");
  assert.equal(formatInt(NaN), "");
  assert.equal(formatDate(NaN), "");
  assert.equal(formatDate(undefined), "");
  assert.equal(formatStamp(1, NaN), "");
  assert.equal(formatStamp(NaN, 1231006505), "");
});

test("no input makes nonsense", () => {
  const values = [0, -0, NaN, Infinity, -Infinity, undefined, 5e-324, Number.MAX_VALUE, 0n, 1n, -1n, 10n ** 30n, 10n ** 400n];
  for (let e = -320; e <= 300; e += e > -16 && e < 32 ? 1 : 20) {
    for (const m of [1, 1.05, 4.2, 9.5, 9.949, 9.95, 9.994, 9.995, 9.996, 9.9999999, 9.999999999999]) {
      const v = Number(`${m}e${e}`);
      values.push(v, -v);
      if (e >= 0 && e < 40) values.push(BigInt(Math.round(v)), -BigInt(Math.round(v)));
    }
  }
  const calls = {
    formatInt,
    formatSig,
    sig2: (v) => formatSig(v, 2),
    sig10: (v) => formatSig(v, 10),
    formatSI: (v) => formatSI(v, "H/s"),
    si2: (v) => formatSI(v, "H/s", 2),
    formatWords,
    words3: (v) => formatWords(v, 3),
    formatPercent,
    formatOneIn,
    formatDuration,
    formatDate,
    stampHeight: (v) => formatStamp(v, 1231006505),
    stampTime: (v) => formatStamp(1, v),
    hex32,
  };
  for (const [name, call] of Object.entries(calls)) {
    for (const v of values) {
      const s = call(v);
      const label = `${name}(${String(v)}) = "${s}"`;
      assert.equal(typeof s, "string", label);
      assert.doesNotMatch(s, /NaN|undefined|null|Infinity|\u221e/, label);
      assert.doesNotMatch(s, /-0(\.0*)?(?![.\d])/, label);
      assert.doesNotMatch(s, /\s$/, label);
      if (Math.abs(Number(v)) < 9e26) { // above that there is no next unit
        assert.doesNotMatch(s, /1,000(\.0+)? ([kMGTPEZ]?H\/s|[a-z]+illion)/, label);
      }
      if (name === "formatWords") assert.notEqual(s, "1,000,000", label);
      if (typeof v === "bigint" && v < 10n ** 300n && name === "formatSig") assert.notEqual(s, "", label);
      if (name === "formatOneIn" && v > 0 && v < 1) assert.match(s, /^1 in (?!1$|0)\S/, label);
    }
  }
});
