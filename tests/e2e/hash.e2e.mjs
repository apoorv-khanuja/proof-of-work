// The hero and chapter 1: the page hashes block 0 itself, and the reader can type and flip a bit.
import { createHash } from "node:crypto";

export const name = "hash";

const GENESIS = "000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f";
const ABC = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");

const lab = '[data-lab="hash"]';
const hero = '[data-lab="hero"]';

const text = (page, selector) =>
  page.$eval(selector, (n) => n.textContent.replace(/\s+/g, " ").trim());
const hex = (page) => text(page, `${lab} [data-hex]`);
const gridHex = (page, root) =>
  page.$$eval(`${root} [data-bits] .bit`, (tiles) => {
    const bits = tiles.map((t) => (t.classList.contains("is-on") ? "1" : "0")).join("");
    return bits.replace(/.{4}/g, (b) => parseInt(b, 2).toString(16));
  });
const marked = (page) => page.$$eval(`${lab} [data-bits] .is-flip`, (n) => n.length);
const stageHeight = (page, root) => page.$eval(root, (n) => Math.round(n.getBoundingClientRect().height));
/**
 * The input bytes the page says it hashed after a flip: the original with the character it names
 * turned into the other one. The same letter can stand in more than one place, so the hash decides.
 */
async function flippedBytes(page, original) {
  const said = await text(page, `${lab} [data-size]`);
  const [, from, to] = /^One bit turns (\S+) into (\S+)$/u.exec(said) ?? [];
  const chars = [...original];
  const places = chars.keys().filter((i) => chars[i] === from);
  const shown = await hex(page);
  for (const at of places) {
    const next = Buffer.from(chars.with(at, to).join(""));
    if (sha(next) !== shown) continue;
    const old = Buffer.from(original);
    const byte = old.findIndex((b, i) => b !== next[i]);
    const changed = old[byte] ^ next[byte];
    const strip = await page.$$eval(`${lab} [data-byte] .bit`, (tiles) =>
      tiles.map((t) => (t.classList.contains("is-on") ? "1" : "0")).join(""),
    );
    const single = (changed & (changed - 1)) === 0 && old.subarray(byte + 1).equals(next.subarray(byte + 1));
    return { bytes: next, bit: byte * 8 + Math.clz32(changed) - 24, single, strip: parseInt(strip, 2) === next[byte] };
  }
  throw new Error(`"${said}" does not explain the hash on show`);
}

async function ready(page) {
  await page.waitForSelector(`${hero}[data-lab-state="ready"]`);
  // Labs load as they come near, so go there and back.
  await page.$eval(lab, (n) => n.scrollIntoView({ behavior: "instant" }));
  await page.waitForSelector(`${lab}[data-lab-state="ready"]`);
  await page.evaluate(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
    return document.fonts.ready;
  });
}

export default async function ({ open, shot, assert, browser, baseUrl }) {
  const page = await open({ viewport: DESKTOP });
  await ready(page);

  // Hero: the hash is computed, drawn and only then called checked.
  assert.equal(await page.$eval(hero, (n) => n.dataset.state), "checked");
  assert.equal(await text(page, `${hero} [data-hash]`), GENESIS);
  assert.equal(await gridHex(page, hero), GENESIS);
  assert.match(await text(page, `${hero} [data-say]`), /^Your browser just computed this\. It matches Bitcoin's own\.$/);
  assert.equal(await text(page, `${hero} [data-run]`), "43 zero bits, the clear tiles");
  const heroWords = await page.locator(".hero").innerText();
  assert.equal(heroWords.match(/43 zero bits/g).length, 1, "the hero counts the zero bits once");
  assert.equal(await page.locator(`${hero} .bits__band`).count(), 1);
  assert.equal(await page.locator(`${hero} .bit.is-run`).count(), 43);

  // The words that ship in the HTML are true before any script runs, and claim no check.
  const raw = await (await page.request.get(page.url())).text();
  assert.doesNotMatch(raw, /just computed this/);
  assert.ok(raw.replace(/<[^>]+>/g, "").includes(GENESIS));
  assert.ok(raw.replace(/<[^>]+>/g, "").includes(sha("Hello, Bitcoin")));

  // Chapter 1: typing.
  const start = await hex(page);
  assert.equal(start, sha("Hello, Bitcoin"));
  const calm = await stageHeight(page, lab);
  await page.fill(`${lab} [data-input]`, "abc");
  assert.equal(await hex(page), ABC);
  assert.equal(await gridHex(page, lab), ABC);
  assert.equal(await stageHeight(page, lab), calm, "the stage jumps on typing");

  // Flipping one bit, more than once, from the keyboard. Always one bit from the original.
  await page.focus(`${lab} [data-flip]`);
  let lastBit = -1;
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Enter");
    const count = await marked(page);
    assert.ok(count >= 90 && count <= 166, `${count} tiles changed`);
    assert.equal(await text(page, `${lab} [data-say]`), `One flipped bit changed ${count} of 256 bits.`);
    assert.equal(await text(page, `${lab} [data-title]`), "Dots stayed the same");
    const { bytes, bit, single, strip } = await flippedBytes(page, "abc");
    assert.ok(single, "exactly one bit of the original input differs");
    assert.ok(strip, "the eight tiles are the byte that changed");
    assert.equal(await page.inputValue(`${lab} [data-input]`), "abc", "the box keeps the reader's text");
    assert.notEqual(bit, lastBit, "the same bit was flipped twice in a row");
    lastBit = bit;
    assert.equal(await hex(page), sha(bytes), "the hash is that of the flipped input");
    assert.equal(await stageHeight(page, lab), calm, "the stage jumps on a flip");
  }

  // Undo puts everything back and keeps the keyboard's place.
  assert.equal(await page.getAttribute(`${lab} [data-undo]`, "aria-disabled"), "false");
  await page.focus(`${lab} [data-undo]`);
  await page.keyboard.press("Enter");
  assert.equal(await hex(page), ABC);
  assert.equal(await marked(page), 0);
  assert.equal(await page.getAttribute(`${lab} [data-undo]`, "aria-disabled"), "true");
  assert.ok(await page.$eval(`${lab} [data-undo]`, (n) => n === document.activeElement));
  assert.equal(await stageHeight(page, lab), calm, "the stage jumps on undo");
  // Typing clears a flip.
  await page.click(`${lab} [data-flip]`);
  assert.ok((await marked(page)) > 0);
  await page.fill(`${lab} [data-input]`, "something else");
  assert.equal(await marked(page), 0);
  assert.equal(await page.isVisible(`${lab} [data-byte]`), false);

  // Nothing, long text, wide characters: all valid.
  for (const value of ["a".repeat(55), "a".repeat(56), "\u20bf".repeat(96), ""]) {
    await page.fill(`${lab} [data-input]`, value);
    assert.equal(await hex(page), sha(value));
  }
  assert.equal(await text(page, `${lab} [data-say]`), "Empty text has a fingerprint too.");
  // Accented letters and signs are named whole. Where nothing readable comes out, the place is.
  await page.fill(`${lab} [data-input]`, "\u00e9");
  await page.click(`${lab} [data-flip]`);
  assert.ok((await flippedBytes(page, "\u00e9")).single);
  await page.fill(`${lab} [data-input]`, "  ");
  await page.click(`${lab} [data-flip]`);
  assert.match(await text(page, `${lab} [data-size]`), /^Flipped in character [12]$/);
  // An emoji family is one character, and what a flip makes of it is not named.
  await page.fill(`${lab} [data-input]`, "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}");
  await page.click(`${lab} [data-flip]`);
  assert.equal(await text(page, `${lab} [data-size]`), "Flipped in character 1");
  await page.fill(`${lab} [data-input]`, "");
  await page.click(`${lab} [data-flip]`);
  assert.match(await text(page, `${lab} [data-say]`), /No bit to flip/);

  // Typing is announced once, after a pause, with the new result even when the sentence stays.
  await page.waitForTimeout(700);
  await page.$eval(`${lab} [data-live]`, (n) => {
    window.announced = 0;
    new MutationObserver(() => window.announced++).observe(n, { childList: true, characterData: true, subtree: true });
  });
  await page.focus(`${lab} [data-input]`);
  await page.keyboard.type("hello there");
  assert.equal(await page.evaluate(() => window.announced), 0);
  await page.waitForTimeout(800);
  assert.equal(await page.evaluate(() => window.announced), 1);
  const spoken = [...sha("hello there").slice(0, 4)].join(" ");
  assert.equal(await text(page, `${lab} [data-live]`), `11 bytes in. The fingerprint now starts with ${spoken}.`);
  await page.click(`${lab} [data-flip]`);
  await page.waitForTimeout(800);
  assert.equal(
    await text(page, `${lab} [data-live]`),
    `${await text(page, `${lab} [data-size]`)}. ${await text(page, `${lab} [data-say]`)}`,
  );

  // With less motion a flip is simply there: two frames later nothing on the page is moving.
  const moves = await page.$eval(`${lab} [data-flip]`, async (button) => {
    button.click();
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
    return document.getAnimations().filter((a) => a.playState !== "finished").length;
  });
  assert.equal(moves, 0, "tiles still move under reduced motion");

  // Where the system's colours replace ours, a changed tile has a real outline.
  await page.emulateMedia({ forcedColors: "active" });
  const flip = await page.$eval(`${lab} [data-bits] .is-flip`, (n) => `${getComputedStyle(n).outlineStyle} ${getComputedStyle(n).outlineWidth}`);
  assert.equal(flip, "solid 2px");
  await page.emulateMedia({ forcedColors: "none" });

  // The page speaks up when the browser disagrees, and only then.
  assert.equal(await page.isVisible(`${lab} [data-disagrees]`), false);
  const lying = await open();
  await lying.addInitScript(() => {
    crypto.subtle.digest = async () => new Uint8Array(32).buffer;
  });
  await lying.reload();
  await ready(lying);
  await lying.waitForSelector(`${lab} .chip--failed`, { state: "visible" });
  assert.equal(await text(lying, `${lab} [data-disagrees]`), "Browser disagrees");
  const without = await open();
  await without.addInitScript(() => Object.defineProperty(crypto, "subtle", { value: undefined }));
  await without.reload();
  await ready(without);
  await without.fill(`${lab} [data-input]`, "abc");
  await without.waitForTimeout(400);
  assert.equal(await hex(without), ABC);
  assert.equal(await without.isVisible(`${lab} [data-disagrees]`), false);

  // Without scripts: a true example and no dead controls.
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: PHONE });
  try {
    const still = await context.newPage();
    await still.goto(baseUrl);
    for (const control of ["input", "flip"]) {
      assert.equal(await still.isVisible(`${lab} [data-${control}]`), false, `${control} shows without scripts`);
      assert.equal(await still.isDisabled(`${lab} [data-${control}]`), true);
    }
    assert.ok(await still.isVisible(`${lab} noscript >> nth=0`));
    assert.ok(await still.isVisible(`${lab} [data-hex]`));
    await still.locator(lab).scrollIntoViewIfNeeded();
    await shot(still, "hash-noscript-phone");
  } finally {
    await context.close();
  }

  // If the hashes ever disagreed, the hero would say so.
  const broken = await open();
  await broken.route("**/js/lib/header.js", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(GENESIS, GENESIS.replace(/f$/, "e"));
    await route.fulfill({ response, body });
  });
  await broken.reload();
  await broken.waitForSelector(`${hero}[data-state="failed"]`);
  assert.match(await text(broken, `${hero} [data-say]`), /different hash/);

  // With motion on, the hero sweep ends and leaves the true picture.
  const moving = await open({ reducedMotion: false });
  await ready(moving);
  await moving.$eval(`${hero} [data-bits]`, (n) => n.scrollIntoView({ block: "center", behavior: "instant" }));
  await moving.waitForSelector(`${hero} .is-sweeping`);
  await moving.waitForFunction((h) => {
    const list = document.querySelector(`${h} [data-bits]`).classList;
    return !list.contains("is-waiting") && !list.contains("is-sweeping");
  }, hero);
  assert.equal(await gridHex(moving, hero), GENESIS);

  // A flip turns the tiles over once, then rests on the same picture reduced motion shows at once.
  await moving.$eval(lab, (n) => n.scrollIntoView({ block: "center", behavior: "instant" }));
  const running = (p) => p.$eval(lab, (n) => n.getAnimations({ subtree: true }).filter((a) => a.animationName?.startsWith("hash-")).length);
  await moving.click(`${lab} [data-flip]`);
  assert.equal(await running(moving), 256 + 1, "every tile of the hash and the one bit that flipped");
  const longest = await moving.$eval(lab, (n) =>
    Math.max(...n.getAnimations({ subtree: true }).map((a) => a.effect.getComputedTiming().endTime)),
  );
  assert.ok(longest < 1000, `the flip takes ${longest} ms`);
  await moving.waitForFunction((l) => !document.querySelector(`${l} .is-turning`), lab);
  assert.equal(await running(moving), 0);
  const flipped = await flippedBytes(moving, "Hello, Bitcoin");
  assert.equal(await gridHex(moving, lab), sha(flipped.bytes));

  // The first thing to touch is close to the title of the chapter.
  const near = await open({ viewport: PHONE });
  await ready(near);
  const reach = await near.evaluate(() => {
    const top = (s) => document.querySelector(s).getBoundingClientRect().top;
    return top("#hash-input") - top("#hash .chapter__head");
  });
  assert.ok(reach < 340, `the first control is ${reach}px below the chapter's head`);

  // How it looks, and that nothing scrolls sideways.
  const sideways = [];
  for (const [size, viewport] of [["desktop", DESKTOP], ["phone", PHONE], ["small", { width: 320, height: 640 }]]) {
    for (const dark of [false, true]) {
      const view = await open({ viewport, dark, scale: size === "desktop" ? 1 : 2 });
      const tag = `${size}-${dark ? "dark" : "light"}`;
      await ready(view);
      await shot(view, `hash-hero-${tag}`);
      const bottom = (part) => view.$eval(`${hero} ${part}`, (n) => n.getBoundingClientRect().bottom);
      if (size === "desktop") {
        assert.ok((await bottom("[data-say]")) <= viewport.height, `${tag}: the hero sentence is below the fold`);
      }
      if (size === "phone") {
        assert.ok((await bottom("[data-bits]")) <= viewport.height, `${tag}: the hero grid is below the fold`);
      }
      const before = await stageHeight(view, lab);
      await view.$eval(lab, (n) => n.scrollIntoView({ block: "center", behavior: "instant" }));
      await shot(view, `hash-start-${tag}`);
      await view.click(`${lab} [data-flip]`);
      await shot(view, `hash-flip-${tag}`);
      assert.equal(await stageHeight(view, lab), before, `${tag}: the stage jumps on a flip`);
      await view.fill(`${lab} [data-input]`, "\ud55c".repeat(20));
      await view.click(`${lab} [data-flip]`);
      assert.equal(await stageHeight(view, lab), before, `${tag}: the stage jumps on a flip it cannot name`);
      const over = await view.$$eval(".hero, .hero *, #hash, #hash *", (nodes) =>
        nodes
          .filter((n) => n.getBoundingClientRect().right > window.innerWidth + 0.5)
          .map((n) => `${n.tagName}.${n.className}`),
      );
      assert.deepEqual(over, [], `${tag}: wider than the screen`);
      const scroll = await view.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (scroll > 0) sideways.push(`${tag}: ${scroll}px`);
    }
  }

  // The whole page, every chapter included. Last, so another chapter's fault hides nothing here.
  assert.deepEqual(sideways, [], "the page scrolls sideways");
}
