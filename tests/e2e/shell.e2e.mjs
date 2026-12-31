// The page shell: loads clean under the real security headers, in both colour schemes, at phone
// and desktop sizes, with no sideways scroll.
export const name = "shell";

export default async function ({ browser, baseUrl, open, shot, assert }) {
  for (const [label, viewport] of [["desktop", { width: 1280, height: 800 }], ["phone", { width: 390, height: 844 }]]) {
    for (const dark of [false, true]) {
      const page = await open({ viewport, dark });
      await page.waitForFunction(() => document.fonts.status === "loaded");
      assert.equal(await page.title(), "Understanding proof of work · Orange Pill Nomad");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `${label}: the page scrolls sideways by ${overflow}px`);
      await shot(page, `shell-${label}-${dark ? "dark" : "light"}`);
    }
  }

  // Large text on a small phone, before most labs have started: nothing is wider than the screen
  // and every word of a title fits. Chapter 8's stage is measured in its own test.
  const large = await open({ viewport: { width: 320, height: 640 } });
  await large.evaluate(() => document.documentElement.style.setProperty("font-size", "24px"));
  await large.waitForFunction(() => document.fonts.status === "loaded");
  const wide = await large.$$eval(".bar, .hero, .chapter:not(#grid), .finale, .foot", (parts) =>
    parts.filter((part) => part.getBoundingClientRect().left + part.scrollWidth > innerWidth).map((part) => part.id || part.className),
  );
  assert.deepEqual(wide, []);
  const clipped = await large.$$eval(".hero__title, .chapter__title, .finale__title", (titles) =>
    titles.filter((title) => title.scrollWidth > title.clientWidth).map((title) => title.textContent),
  );
  assert.deepEqual(clipped, []);

  // The chapter menu lists every chapter and each link lands on its chapter.
  const page = await open();
  const chapters = await page.$$eval(".chapter[id]", (els) => els.map((e) => e.id));
  const links = await page.$$eval("[data-nav]", (els) => els.map((e) => e.dataset.nav));
  assert.deepEqual(links, chapters);
  assert.ok(chapters.length >= 1);
  await page.click(".toc > summary");
  await page.click(`[data-nav="${chapters[chapters.length - 1]}"]`);
  await page.waitForFunction((id) => document.querySelector(`[data-nav="${id}"]`).getAttribute("aria-current") === "true", chapters[chapters.length - 1]);
  assert.equal(await page.evaluate(() => document.querySelector("[data-toc]").open), false);

  // The invitation under the hero is a link to chapter 1, big enough for a thumb.
  const phone = await open({ viewport: { width: 390, height: 844 } });
  const cue = phone.locator(".hero__cue");
  assert.equal(await cue.getAttribute("href"), "#hash");
  assert.ok((await cue.boundingBox()).height >= 44);

  // On a phone the bar names the chapter in place of the page, and gives the name back.
  const brand = phone.locator(".bar__home span");
  const where = phone.locator(".bar [data-where]");
  assert.ok(await brand.isVisible());
  await cue.click();
  await where.filter({ visible: true }).waitFor();
  assert.equal(await where.innerText(), "1 · A fingerprint for anything");
  assert.equal(await brand.isVisible(), false);
  const goTo = (p, selector) => p.$eval(selector, (n) => n.scrollIntoView({ behavior: "instant" }));
  await goTo(phone, "#target");
  await phone.waitForFunction(() => document.querySelector(".bar [data-where]").innerText === "3 · The target");
  // On a wide screen both are there, with how many chapters there are.
  await goTo(page, "#target");
  await page.waitForFunction((n) => document.querySelector(".bar [data-where]").innerText === `3 of ${n} · The target`, chapters.length);
  assert.ok(await page.locator(".bar__home span").isVisible());

  // The ending. Until something is mined it shows block 0, exactly, with its 43 clear tiles banded.
  const GENESIS = "000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f";
  const end = '[data-lab="finale"]';
  const hex = (p) =>
    p.$$eval(`${end} .bit`, (tiles) =>
      tiles.map((t) => (t.classList.contains("is-on") ? "1" : "0")).join("").replace(/.{4}/g, (b) => parseInt(b, 2).toString(16)),
    );
  /** The band's lower part ends at the last clear tile of the run: compares the two right edges. */
  const bandFits = (p, tile) =>
    p.$eval(`${end} [data-bits]`, (box, n) => {
      const band = box.querySelector(".bits__band");
      const share = parseFloat(getComputedStyle(band, "::after").width);
      return Math.abs(band.getBoundingClientRect().left + share - box.querySelectorAll(".bit")[n].getBoundingClientRect().right);
    }, tile);
  // The last chapter's stage grows when its lab starts, so let it start before measuring.
  await goTo(phone, "#end");
  await phone.waitForSelector(".chapter:last-of-type [data-lab-state='ready']");
  await goTo(phone, "#end");
  await phone.waitForFunction(() => document.querySelector(".bar [data-where]").innerText === "");
  assert.ok(await brand.isVisible());
  await phone.waitForSelector(`${end}[data-lab-state="ready"]`);
  assert.equal(await hex(phone), GENESIS);
  assert.ok((await bandFits(phone, 42)) < 2);
  // This page asks for less motion, so the ending is simply there when it arrives.
  await goTo(phone, "#hash");
  const moves = await phone.$eval("#end", async (n) => {
    n.scrollIntoView({ behavior: "instant" });
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
    return n.getAnimations({ subtree: true }).filter((a) => a.playState !== "finished").length;
  });
  assert.equal(moves, 0, "the ending still moves under reduced motion");

  // The reader's own block takes its place, and no request or storage is involved.
  await goTo(phone, "#mine .stage");
  await phone.waitForSelector('[data-lab="mine"][data-lab-state="ready"]');
  await phone.check('[data-lab="mine"] input[value="16"]', { force: true });
  await phone.click('[data-lab="mine"] [data-go]');
  await phone.waitForSelector('[data-mine="done"]', { timeout: 60_000 });
  assert.equal(await hex(phone), await phone.textContent("[data-proof-item] [data-hex]"));
  assert.match(await phone.textContent(`${end} [data-label]`), /^Your block\. [\d,]+ (try|tries)\.$/);
  await goTo(phone, "#end");
  await shot(phone, "shell-end-yours");
  await phone.click('.finale a[href="#top"]');
  await phone.waitForFunction(() => window.scrollY === 0);

  // With motion on, the ending lights its tiles and draws the band once, when it arrives. Not again.
  const arriving = await open({ viewport: { width: 390, height: 844 }, reducedMotion: false });
  const above = () =>
    arriving.$eval("#end", (n) => window.scrollTo({ top: n.getBoundingClientRect().top + scrollY - innerHeight - 200, behavior: "instant" }));
  await above();
  await arriving.waitForSelector(`${end}[data-lab-state="ready"]`);
  await arriving.$eval(`${end} [data-bits]`, (box) => {
    window.passes = 0;
    new MutationObserver(() => box.classList.contains("is-sweeping") && window.passes++).observe(box, { attributes: true });
  });
  assert.equal(await arriving.locator(`${end} .is-waiting`).count(), 1, "it waits for the reader");
  const atRest = () => arriving.waitForFunction((s) => !document.querySelector(`${s} :is(.is-waiting, .is-sweeping)`), end);
  await arriving.waitForSelector(".chapter:last-of-type [data-lab-state='ready']");
  await goTo(arriving, "#end");
  await atRest();
  assert.equal(await hex(arriving), GENESIS);
  await above();
  await arriving.waitForTimeout(200);
  await goTo(arriving, "#end");
  await arriving.waitForTimeout(200);
  await atRest();
  assert.equal(await arriving.evaluate(() => window.passes), 1);
  const room = await arriving.$eval("#end", (n) => n.offsetHeight / innerHeight);
  assert.ok(room > 0.9, `the ending has ${room} of a screen`);

  // An address with no file gets the site's own page, in its own look, at any depth.
  const lost = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const nowhere = await lost.newPage();
    const answer = await nowhere.goto(`${baseUrl}no/such/page`);
    assert.equal(answer.status(), 404);
    assert.equal(await nowhere.innerText("h1"), "There is no page here.");
    assert.match(await nowhere.$eval("h1", (n) => getComputedStyle(n).fontFamily), /Unbounded/);
    await shot(nowhere, "shell-404");
    await nowhere.click('a[href="/"]');
    await nowhere.waitForSelector(".hero");
    assert.equal(nowhere.url(), baseUrl);
  } finally {
    await lost.close();
  }

  // The mark in the bar is a full tap, with the name beside it and without it.
  for (const spot of ["#top", "#target"]) {
    await goTo(phone, spot);
    const { width, height } = await phone.locator(".bar__home").boundingBox();
    assert.ok(width >= 44 && height >= 44, `the home link is ${width} by ${height} at ${spot}`);
  }

  // Focus can land on a lab after "Try again", so each one has a name.
  assert.equal(await phone.getAttribute('[data-lab="header"]', "role"), "group");
  assert.equal(await phone.getAttribute('[data-lab="header"]', "aria-label"), "Eighty bytes");

  // Where the system's colours replace ours, what is selected still has an outline.
  await goTo(phone, "#header .stage");
  await phone.waitForSelector('[data-lab="header"][data-lab-state="ready"]');
  await phone.emulateMedia({ forcedColors: "active" });
  const outline = (selector) =>
    phone.locator(selector).first().evaluate((n) => {
      const style = getComputedStyle(n);
      return `${style.outlineStyle} ${style.outlineWidth}`;
    });
  assert.equal(await outline("#header .seg label:has(input:checked)"), "solid 2px");
  assert.match(await outline("#header .seg label:not(:has(input:checked))"), /^none/);
  assert.equal(await outline(".header__field:has(input:checked) .header__run"), "solid 2px");
  // A lit tile in the target's way has a real border there, not only a shadow.
  await phone.emulateMedia({ forcedColors: "none" });
  await goTo(phone, "#target .stage");
  await phone.waitForSelector('[data-lab="target"][data-lab-state="ready"]');
  await phone.locator("[data-zeros]").fill("88");
  await phone.emulateMedia({ forcedColors: "active" });
  assert.match(
    await phone.locator("#target .bit.is-zone.is-on").first().evaluate((n) => {
      const style = getComputedStyle(n);
      return `${style.borderTopStyle} ${style.borderTopWidth} ${style.boxShadow}`;
    }),
    /^solid [12]px none$/,
  );
  await phone.emulateMedia({ forcedColors: "none" });

  // On paper every source is open, the controls are gone and the colours are the light ones.
  const paper = await open({ viewport: { width: 1280, height: 800 }, dark: true });
  const openSources = () => paper.locator(".sources[open]").count();
  const allSources = await paper.locator(".sources").count();
  await paper.locator(".sources").first().evaluate((n) => (n.open = true));
  await paper.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await paper.emulateMedia({ media: "print" });
  assert.equal(await openSources(), allSources);
  for (const gone of [".bar", ".btn", ".hero__cue"]) {
    assert.equal(await paper.locator(gone).filter({ visible: true }).count(), 0, `${gone} is on paper`);
  }
  // A slider leaves its name and value, and nothing that stood on its track.
  const leftOver = await paper.$$eval(".slider :is(input, button, .slider__track, .grid__tick), .energy__machines", (nodes) =>
    nodes.filter((n) => n.getClientRects().length).map((n) => n.className || n.id),
  );
  assert.deepEqual(leftOver, [], "parts of a slider are on paper");
  assert.ok(await paper.isVisible("#energy .slider__value"));
  // The last chapter's lab has not loaded, so its table has no rows and stays off the paper.
  assert.equal(await paper.locator("#grid [data-table] tbody tr").count(), 0);
  assert.equal(await paper.isVisible("#grid [data-detail]"), false, "an empty table is on paper");
  assert.equal(await paper.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(255, 255, 255)");
  await paper.emulateMedia({ media: "screen" });
  await paper.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  assert.equal(await openSources(), 1, "only the one the reader opened stays open");

  // Without JavaScript the ending is whole: block 0's tiles, the band and the way back.
  const plain = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  try {
    const still = await plain.newPage();
    await still.goto(`${baseUrl}#end`);
    assert.equal(await still.locator(`${end} .bit`).count(), 256);
    assert.equal(await still.locator(`${end} .bit.is-run`).count(), 43);
    assert.ok(await still.isVisible(`${end} .bits`));
    assert.ok(await still.isVisible('.finale a[href="#top"]'));
    await shot(still, "shell-end-noscript");
  } finally {
    await plain.close();
  }
}
