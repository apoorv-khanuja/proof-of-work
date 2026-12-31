import test from "node:test";
import assert from "node:assert/strict";
import {
  bytesToBits,
  bytesToHex,
  concatBytes,
  countBitDifferences,
  flipBit,
  hexToBytes,
  readU32BE,
  readU32LE,
  readableFlips,
  reversed,
  utf8,
  writeU32LE,
} from "../../site/js/lib/bytes.js";

test("hex round trip", () => {
  const hex = "00017f80ff";
  assert.equal(bytesToHex(hexToBytes(hex)), hex);
  assert.deepEqual([...hexToBytes("FFab")], [255, 171]);
});

test("hexToBytes rejects odd lengths and non-hex", () => {
  assert.throws(() => hexToBytes("abc"));
  assert.throws(() => hexToBytes("zz"));
});

test("reversed copies and does not change its input", () => {
  const a = Uint8Array.of(1, 2, 3);
  assert.deepEqual([...reversed(a)], [3, 2, 1]);
  assert.deepEqual([...a], [1, 2, 3]);
});

test("concatBytes", () => {
  assert.deepEqual([...concatBytes(Uint8Array.of(1), Uint8Array.of(), Uint8Array.of(2, 3))], [1, 2, 3]);
});

test("utf8 encodes multi-byte characters", () => {
  assert.deepEqual([...utf8("a")], [0x61]);
  assert.equal(utf8("é").length, 2);
});

test("32-bit readers and writer", () => {
  const b = hexToBytes("1dac2b7c");
  assert.equal(readU32LE(b), 2083236893); // the genesis nonce
  assert.equal(readU32BE(b), 0x1dac2b7c);
  const out = new Uint8Array(4);
  writeU32LE(out, 0, 2083236893);
  assert.equal(bytesToHex(out), "1dac2b7c");
  writeU32LE(out, 0, 0xffffffff);
  assert.equal(readU32LE(out), 0xffffffff);
});

test("bytesToBits is most significant bit first", () => {
  assert.deepEqual([...bytesToBits(Uint8Array.of(0b10100000, 1))], [1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
});

test("readableFlips names what each flip does to the text", () => {
  for (const text of ["Hello, Bitcoin", "a", "7", "++", "h\u00e9", "\u00e9"]) {
    const flips = readableFlips(text);
    assert.ok(flips.length > 1, text);
    for (const { bit, place, from, to } of flips) {
      const chars = [...text];
      assert.equal(chars[place - 1], from);
      chars[place - 1] = to;
      assert.deepEqual([...flipBit(utf8(text), bit)], [...utf8(chars.join(""))], `${text}: ${from} into ${to}`);
    }
  }
  // Letters and digits are preferred: "a" is 0x61, and these are one bit away.
  assert.deepEqual(readableFlips("a").map((f) => f.to), ["A", "q", "i", "e", "c"]);
  assert.ok(readableFlips("++").every((f) => /[!-~]/.test(f.to)));
  assert.ok(readableFlips("Hi you").every((f) => f.from !== " "));
});

test("readableFlips never names a character that may not show", () => {
  const all = (text) => readableFlips(text).length === utf8(text).length * 8 && readableFlips(text).every((f) => f.to === "");
  const family = "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}";
  // An emoji, a family of three, Korean, the bitcoin sign, and a letter with a combining accent.
  for (const text of ["\u{1f468}", family, "\ud55c\uad6d", "\u20bf", "e\u0301"]) assert.ok(all(text), text);
  // A person counts the family as one character, and the two Korean syllables as two.
  assert.ok(readableFlips(family).every((f) => f.place === 1));
  assert.deepEqual([...new Set(readableFlips("\ud55c\uad6d").map((f) => f.place))], [1, 2]);
  // Beside plain letters, the letters are what flips, and the bit still counts from the start.
  for (const { bit, place, from, to } of readableFlips(`${family}a`)) {
    assert.deepEqual([place, from], [2, "a"]);
    assert.deepEqual([...flipBit(utf8(`${family}a`), bit)], [...utf8(family + to)]);
  }
  // An accented letter is named, and only ever becomes another Latin letter or sign.
  const accented = readableFlips("\u00e9");
  assert.ok(accented.length > 1);
  assert.ok(accented.every((f) => f.from === "\u00e9" && /^[\u00a1-\u017f]$/.test(f.to) && f.to !== "\u00ad"));
});

test("readableFlips falls back to every bit when no result can be read", () => {
  const flips = readableFlips("  ");
  assert.deepEqual(flips.map((f) => f.bit), Array.from({ length: 16 }, (_, i) => i));
  assert.deepEqual(flips.map((f) => f.place), [...Array(8).fill(1), ...Array(8).fill(2)]);
  assert.ok(flips.every((f) => f.to === ""));
  assert.deepEqual(readableFlips(""), []);
});

test("flipBit and countBitDifferences agree", () => {
  const a = hexToBytes("00ff00");
  for (const i of [0, 7, 8, 15, 23]) {
    const b = flipBit(a, i);
    assert.equal(countBitDifferences(a, b), 1);
    assert.deepEqual([...flipBit(b, i)], [...a]);
  }
  assert.equal(countBitDifferences(hexToBytes("00"), hexToBytes("ff")), 8);
  assert.throws(() => countBitDifferences(Uint8Array.of(1), Uint8Array.of(1, 2)));
});
