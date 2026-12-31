import test from "node:test";
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "../../scripts/build.mjs";

test("a chapter's words cannot rewrite the page around it", async () => {
  const src = await mkdtemp(path.join(tmpdir(), "build-"));
  try {
    await cp(fileURLToPath(new URL("../../src", import.meta.url)), src, { recursive: true });
    const plain = await build(src);
    assert.equal(plain, await build(), "the copy builds the same page");
    // The characters String.replace gives a meaning to, in the text and in the title the menu copies.
    const marks = "$' $& $` $$ $1";
    const file = path.join(src, "chapters", "01-hash.html");
    const html = await readFile(file, "utf8");
    await writeFile(file, html.replace("</h2>", () => `${marks}</h2>`).replace("</section>", () => `${marks}</section>`));
    const marked = await build(src);
    assert.equal(marked.split(marks).length - 1, 3, "in the menu, the title and the text");
    assert.equal(marked.replaceAll(marks, ""), plain);
  } finally {
    await rm(src, { recursive: true });
  }
});
