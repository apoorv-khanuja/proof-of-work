// Number, unit and date formatting. Pure functions, no DOM. Tested in tests/unit/format.test.js.
// One place for this so every chapter prints the same quantity the same way.

// Every function here returns "" for something that is not a finite number, never "NaN".

const int = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** A bigint as a number; anything else as it came. */
const plain = (n) => (typeof n === "bigint" ? Number(n) : n);

/** Rounds to a count of significant figures. Units are picked from the rounded value. */
const toFigures = (n, figures) => {
  const rounded = Number(n.toPrecision(figures));
  return Number.isFinite(rounded) ? rounded : n; // the very largest number would round to Infinity
};

/** 1234567 -> "1,234,567". Accepts a bigint. */
export function formatInt(n) {
  if (typeof n === "bigint") return n.toLocaleString("en-US");
  const rounded = Math.round(n) + 0; // adding 0 turns -0 into 0
  return Number.isFinite(rounded) ? int.format(rounded) : "";
}

/** The smallest size formatSig writes out in digits. */
const SMALLEST = 1e-12;

/**
 * A number to a fixed count of significant figures, with thousands separators and no exponent.
 * Closer to zero than 0.000000000001 it says so ("less than 0.000000000001") and does not print
 * a row of zeros or claim the value is 0. Accepts a bigint.
 */
export function formatSig(n, figures = 3) {
  const value = plain(n);
  if (!Number.isFinite(value)) return "";
  if (value === 0) return "0";
  const rounded = toFigures(value, figures);
  if (Math.abs(rounded) < SMALLEST) {
    return value > 0 ? "less than 0.000000000001" : "more than -0.000000000001";
  }
  const magnitude = Number(rounded.toExponential().split("e")[1]);
  const decimals = Math.min(20, Math.max(0, figures - 1 - magnitude));
  return rounded.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

const SI = [
  { at: 1e24, prefix: "Y" },
  { at: 1e21, prefix: "Z" },
  { at: 1e18, prefix: "E" },
  { at: 1e15, prefix: "P" },
  { at: 1e12, prefix: "T" },
  { at: 1e9, prefix: "G" },
  { at: 1e6, prefix: "M" },
  { at: 1e3, prefix: "k" },
  { at: 1, prefix: "" },
];

/**
 * A quantity with an SI prefix: formatSI(6.2e20, "H/s") -> "620 EH/s".
 * Below 1 it prints the plain number with the bare unit. Accepts a bigint.
 */
export function formatSI(n, unit, figures = 3) {
  const value = plain(n);
  if (!Number.isFinite(value)) return "";
  const rounded = toFigures(value, figures);
  const step = SI.find((s) => Math.abs(rounded) >= s.at) ?? SI[SI.length - 1];
  return `${formatSig(rounded / step.at, figures)} ${step.prefix}${unit}`;
}

const WORDS = [
  { at: 1e24, word: "septillion" },
  { at: 1e21, word: "sextillion" },
  { at: 1e18, word: "quintillion" },
  { at: 1e15, word: "quadrillion" },
  { at: 1e12, word: "trillion" },
  { at: 1e9, word: "billion" },
  { at: 1e6, word: "million" },
];

/** A big count in words: 4295032833 -> "4.3 billion". Below a million it prints digits. */
export function formatWords(n, figures = 2) {
  const value = plain(n);
  if (!Number.isFinite(value)) return "";
  if (Math.round(Math.abs(value)) < 1e6) return formatInt(value);
  const rounded = toFigures(value, figures);
  const step = WORDS.find((s) => Math.abs(rounded) >= s.at) ?? WORDS[WORDS.length - 1];
  return `${formatSig(rounded / step.at, figures)} ${step.word}`;
}

/** A share between 0 and 1 as a percentage: 0.1234 -> "12.3%". */
export function formatPercent(share, decimals = 1) {
  const percent = plain(share) * 100;
  if (!Number.isFinite(percent)) return "";
  return `${percent.toFixed(decimals).replace(/^-(?=[0.]+$)/, "")}%`;
}

/**
 * Odds as "1 in N": 0.00025 -> "1 in 4,000". Below 1 in 10 a decimal is kept when there is one,
 * 0.7 -> "1 in 1.4", and a chance just short of certain is "1 in just over 1", because "1 in 1"
 * would mean every time. Two figures, or three when the count is in the hundreds, so a digit in
 * front of the word is never rounded to a 0: "1 in 544 sextillion", the figure chapter 7 gives.
 */
export function formatOneIn(chance) {
  const value = plain(chance);
  if (typeof value !== "number" || Number.isNaN(value)) return "";
  if (value <= 0) return "never";
  if (value >= 1) return "every time";
  const n = 1 / value; // Infinity for the very smallest chances
  if (n < 1.05) return "1 in just over 1";
  if (n < 9.95) return `1 in ${Number(n.toFixed(1))}`;
  if (n >= 1e30) return "1 in over a million septillion";
  const hundreds = Math.floor(Math.log10(n)) % 3 === 2;
  return `1 in ${formatWords(n, hundreds ? 3 : 2)}`;
}

/**
 * A length of time in the one or two units a person would say out loud.
 * 45 -> "45 seconds", 600 -> "10 minutes", 5400 -> "1 hour 30 minutes", 3.2e9 -> "101 years".
 */
export function formatDuration(length) {
  const seconds = plain(length);
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  const unit = (n, name) => `${formatInt(n)} ${name}${n === 1 ? "" : "s"}`;
  if (seconds < 1) return seconds === 0 ? "0 seconds" : "under a second";
  if (seconds < 59.5) return unit(Math.round(seconds), "second");
  if (seconds < 60) return "1 minute";
  const YEAR = 31_557_600; // 365.25 days
  if (seconds >= YEAR) {
    const years = Math.round(seconds / YEAR);
    return years >= 1e6 ? `${formatWords(years)} years` : unit(years, "year");
  }
  const steps = [
    [86_400, "day", 3600, "hour"],
    [3600, "hour", 60, "minute"],
    [60, "minute", 1, "second"],
  ];
  for (const [big, bigName, small, smallName] of steps) {
    if (seconds < big) continue;
    const whole = Math.floor(seconds / big);
    const rest = Math.round((seconds - whole * big) / small);
    // 59 minutes 59.9 seconds rounds up to a whole hour, which is the next unit's business.
    if (rest * small >= big) return formatDuration((whole + 1) * big);
    if (rest === 0) return unit(whole, bigName);
    if (whole >= 10) return formatDuration(Math.round(seconds / big) * big);
    return `${unit(whole, bigName)} ${unit(rest, smallName)}`;
  }
  return "";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A Unix time as a UTC calendar date: 1231006505 -> "3 Jan 2009". No clock time, no zone. */
export function formatDate(unixSeconds) {
  const d = new Date(Number.isFinite(plain(unixSeconds)) ? plain(unixSeconds) * 1000 : NaN);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** The stamp every live figure carries: "Block 976,656 · 19 Nov 2026". Block
 * first. With either half missing there is no stamp, so it returns "". */
export function formatStamp(height, unixSeconds) {
  const block = formatInt(height);
  const date = formatDate(unixSeconds);
  return block && date ? `Block ${block} · ${date}` : "";
}

/** A 32-bit value as 8 hex characters. */
export function hex32(n) {
  return (typeof n === "bigint" ? BigInt.asUintN(32, n) : n >>> 0).toString(16).padStart(8, "0");
}
