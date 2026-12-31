// Assembles site/index.html from src/template.html and the chapter files in src/chapters/.
// There is no bundler and no minifier: everything else under site/ ships exactly as written, and
// that includes site/404.html, which is written by hand.
//
//   node scripts/build.mjs           write site/index.html
//   node scripts/build.mjs --check   exit 1 if site/index.html is out of date
import { readFile, writeFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SLOT = "<!-- @chapters -->";
const NAV_SLOT = "<!-- @nav -->";
const COUNT_SLOT = /\{\{CHAPTER_COUNT\}\}/g;

/** Reads the chapter files in order. A file is `NN-id.html`. */
async function readChapters(src) {
  const dir = path.join(src, "chapters");
  const names = (await readdir(dir)).filter((n) => /^\d\d-[a-z-]+\.html$/.test(n)).sort();
  const chapters = [];
  for (const name of names) {
    const html = (await readFile(path.join(dir, name), "utf8")).trim();
    const id = /<section[^>]*\sid="([a-z-]+)"/.exec(html)?.[1];
    const title = /<h2[^>]*class="chapter__title"[^>]*>([\s\S]*?)<\/h2>/.exec(html)?.[1];
    if (!id || !title) throw new Error(`${name}: needs a <section id> and an <h2 class="chapter__title">`);
    chapters.push({ name, id, title: title.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim(), html });
  }
  return chapters;
}

/** The page, built from a folder that holds template.html and chapters/. */
export async function build(src = path.join(root, "src")) {
  const template = await readFile(path.join(src, "template.html"), "utf8");
  if (!template.includes(SLOT) || !template.includes(NAV_SLOT)) {
    throw new Error("src/template.html must hold the chapter slot and the nav slot");
  }
  const chapters = await readChapters(src);
  const nav = chapters
    .map(
      (c, i) =>
        `          <li><a href="#${c.id}" data-nav="${c.id}"><span class="toc__num">${i + 1}</span><span class="toc__name">${c.title}</span></a></li>`,
    )
    .join("\n");
  const body = chapters.map((c) => c.html).join("\n\n");
  // A function, because in a plain replacement string "$'" and "$&" stand for parts of the page.
  return template
    .replace(NAV_SLOT, () => nav)
    .replace(SLOT, () => body)
    .replace(COUNT_SLOT, String(chapters.length));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = path.join(root, "site", "index.html");
  const html = await build();
  if (process.argv.includes("--check")) {
    const current = await readFile(out, "utf8").catch(() => "");
    if (current !== html) {
      console.error("site/index.html is out of date. Run: node scripts/build.mjs");
      process.exit(1);
    }
    console.log("site/index.html is up to date.");
  } else {
    await writeFile(out, html);
    console.log(`Wrote site/index.html (${html.length} bytes).`);
  }
}
