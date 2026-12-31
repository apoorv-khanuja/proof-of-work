// Browser tests. Starts the local server (with the real security headers), opens Chromium and
// runs every tests/e2e/*.e2e.mjs file. Needs Playwright, which is not a dependency of this
// project: run it where Playwright and Chromium are already installed.
//
//   node tests/e2e/run.mjs              every test file
//   node tests/e2e/run.mjs hash grid    only the files whose name starts with these
//
// A test file exports `default async function (t)` and may export `name`.
// t = { browser, baseUrl, open, shot, assert, mockMempool }
//   open(options)   a new page on the site. options: { hash, viewport, dark, reducedMotion,
//                   mempool, now } where mempool is "offline" (default), or an object of
//                   path -> JSON to answer mempool.space requests with, and now is what the
//                   page's clock reads as it opens, in milliseconds. By default that is an hour
//                   after the saved block, so an answer that holds that block can be live.
//   shot(page, name)   saves tests/e2e/out/<name>.png
// Every page fails its test on a console error, a page error, a CSP violation, or a file of our
// own that is missing or does not load. Two things are let through: a request to mempool.space
// that did not get out, because the page must handle that quietly, and a request the test itself
// answered or broke with page.route.
import { createRequire } from "node:module";
import { readdir, mkdir } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import assert from "node:assert/strict";
import { startServer } from "../../scripts/serve.mjs";
import { snapshotBlock } from "../../site/js/lib/mempool.js";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "out");

let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  console.error("Playwright is not installed here, so no browser test ran.");
  process.exit(1);
}

const only = process.argv.slice(2);
const files = (await readdir(here))
  .filter((f) => f.endsWith(".e2e.mjs"))
  .filter((f) => only.length === 0 || only.some((o) => f.startsWith(o)))
  .sort();

if (files.length === 0) {
  console.error(`No browser test matches ${only.join(" ") || "tests/e2e/*.e2e.mjs"}, so nothing ran.`);
  process.exit(1);
}

const AN_HOUR_AFTER_SAVED = (snapshotBlock().time + 3600) * 1000;

/** The host of an address, or "" when it has none. */
const hostOf = (url) => (URL.canParse(url) ? new URL(url).hostname : "");

await mkdir(out, { recursive: true });
// Port 0 lets the system pick a free port. A fixed or random low port can land on one that
// Chromium refuses to open (5060 and 5061, for example).
const server = await startServer(0);
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/`;
const browser = await chromium.launch();
let failed = 0;

for (const file of files) {
  const mod = await import(pathToFileURL(path.join(here, file)).href);
  const label = mod.name ?? file.replace(".e2e.mjs", "");
  const contexts = [];
  const errors = [];
  const t = {
    browser,
    baseUrl,
    assert,
    async open({ hash = "", viewport = { width: 1280, height: 800 }, dark = false, reducedMotion = true, mempool = "offline", now = AN_HOUR_AFTER_SAVED, scale = 1 } = {}) {
      const context = await browser.newContext({
        viewport,
        deviceScaleFactor: scale,
        colorScheme: dark ? "dark" : "light",
        reducedMotion: reducedMotion ? "reduce" : "no-preference",
      });
      contexts.push(context);
      await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => {
        const url = new URL(route.request().url());
        if (url.hostname === "mempool.space" && mempool !== "offline") {
          const key = Object.keys(mempool).find((k) => url.pathname === k || url.pathname.startsWith(k + "/"));
          if (key !== undefined) {
            const body = mempool[key];
            return route.fulfill({
              status: 200,
              contentType: typeof body === "string" ? "text/plain" : "application/json",
              headers: { "access-control-allow-origin": "*" },
              body: typeof body === "string" ? body : JSON.stringify(body),
            });
          }
        }
        if (url.hostname !== "mempool.space") errors.push(`request to another site: ${url.href}`);
        return route.abort("internetdisconnected");
      });
      await context.exposeBinding("reportCspViolation", (_, what) => {
        errors.push(`CSP violation: ${what}`);
      });
      await context.addInitScript(() => {
        window.addEventListener("securitypolicyviolation", (e) => {
          window.reportCspViolation(`${e.effectiveDirective} blocked ${e.blockedURI || "inline code"} (${e.sourceFile}:${e.lineNumber})`);
        });
      });
      // Only the date moves. The clock still runs, and so do the timers.
      await context.addInitScript((start) => {
        const Real = Date;
        const shift = start - Real.now();
        window.Date = class extends Real {
          constructor(...args) {
            if (args.length) super(...args);
            else super(Real.now() + shift);
          }
          static now() {
            return Real.now() + shift;
          }
        };
      }, now);
      const staged = new Set(); // addresses the test itself answers or breaks
      const ours = (url) => url.startsWith(baseUrl) && !staged.has(url);
      context.on("response", (r) => {
        if (r.status() >= 400 && ours(r.url())) errors.push(`${r.status()} for ${r.url()}`);
      });
      context.on("requestfailed", (r) => {
        const why = r.failure()?.errorText ?? "";
        // Leaving or closing a page cuts off what it was still loading. That is not a failure.
        if (ours(r.url()) && why !== "net::ERR_ABORTED") errors.push(`request failed: ${r.url()} ${why}`);
      });
      const page = await context.newPage();
      const pageRoute = page.route.bind(page);
      page.route = (match, handler, options) =>
        pageRoute(
          match,
          (route, request) => {
            staged.add(request.url());
            return handler(route, request);
          },
          options,
        );
      page.on("pageerror", (e) => errors.push(`page error: ${e.message}`));
      page.on("console", (m) => {
        if (m.type() !== "error") return;
        const { url } = m.location();
        // Judge by where the message comes from, never by its words: an error in our own code or
        // a CSP message may well mention mempool.space.
        if (hostOf(url) === "mempool.space") return;
        if (staged.has(url) && m.text().startsWith("Failed to load resource")) return;
        errors.push(`console error: ${m.text()} (${url})`);
      });
      await page.goto(baseUrl + hash, { waitUntil: "load" });
      return page;
    },
    async shot(page, name, options = {}) {
      const file = path.join(out, `${name}.png`);
      await page.screenshot({ path: file, ...options });
      return file;
    },
  };
  const started = Date.now();
  try {
    await mod.default(t);
    // Messages from the browser arrive a moment after the event, so give the last ones time.
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(errors, [], "the page logged errors");
    console.log(`ok    ${label} (${Date.now() - started} ms)`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${label}\n${String(error?.stack ?? error).replace(/^/gm, "      ")}`);
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
}

await browser.close();
server.close();
console.log(failed ? `\n${failed} of ${files.length} failed.` : `\nAll ${files.length} passed.`);
process.exit(failed ? 1 : 0);
