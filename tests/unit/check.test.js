import test from "node:test";
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkExpected,
  checkHeaders,
  checkHidden,
  checkPackage,
  checkPage,
  checkPicture,
  checkPlace,
  checkRepo,
  checkScript,
  checkStyle,
  checkWords,
  checkWorkflow,
  EXPECTED_FILES,
  readScript,
  SITE,
} from "../../scripts/check.mjs";

const LAB = "site/js/labs/x.js";
const MEMPOOL = "site/js/lib/mempool.js";
const files = new Set(["./here.js", "../lib/here.js", "here.css", "../fonts/a.woff2", "js/labs/hash.js", "og.png"]);
const exists = (ref) => files.has(ref);
const script = (text, rel = LAB) => checkScript(rel, text, exists);
const page = (text) => checkPage("site/index.html", text, exists);
const style = (text) => checkStyle("site/css/x.css", text, exists);
const passes = (check, list) => list.forEach((text) => assert.deepEqual(check(text), [], text));
const fails = (check, list) => list.forEach((text) => assert.notDeepEqual(check(text), [], `should fail: ${text}`));

const readRepo = (rel) => readFile(new URL(`../../${rel}`, import.meta.url), "utf8");

test("headers: only the exact rules, once, for every path", async () => {
  const good = await readRepo("site/_headers");
  passes(checkHeaders, [good]);
  fails(checkHeaders, [
    "",
    good.replace("script-src", "script-src-elem https://evil.example; script-src"),
    good.replace("img-src 'self'", "img-src *"),
    good.replace("form-action 'none'", "form-action *"),
    good.replace("style-src 'self'", "style-src 'self' 'unsafe-inline'"),
    good.replace("/*", "/fonts/*"),
    good.replace("  Content", "  # Content"),
    `${good}\n/other\n  Content-Security-Policy: default-src *\n`,
    `${good}\n/other\n  ! Content-Security-Policy\n`,
    good.replace(/^ {2}Strict-Transport-Security.*\n/m, ""),
    good.replace("no-referrer", "unsafe-url"),
    good.replace("/*\n", "/*\n  Access-Control-Allow-Origin: *\n"),
    `${good}\n/js/*\n  Cache-Control: public, max-age=31536000, immutable\n`,
  ]);
});

test("scripts: no HTML from strings, no inline styles or handlers", () => {
  fails(script, [
    `a.innerHTML = b;`,
    `a.innerHTML += b;`,
    `a.outerHTML = b;`,
    `a["innerHTML"] = b;`,
    `a.insertAdjacentHTML("beforeend", b);`,
    `document.write(b);`,
    `a.setAttribute("style", "color:red");`,
    `a.setAttribute('onclick', "go()");`,
    `a.setAttributeNS(null, "style", b);`,
  ]);
  passes(script, [
    `a.style.setProperty("color", b);`,
    `a.setAttribute("aria-label", "style");`,
    `// never touch innerHTML = here`,
  ]);
});

test("scripts: no code from strings", () => {
  fails(script, [`eval("1");`, `window.eval(x);`, `new Function("return 1");`, `setTimeout("go()", 1);`]);
  passes(script, [`// eval( is banned`, `/* new Function( */`, `const s = "eval(x)";`, `setTimeout(() => go(), 1);`, `function eva() {}`]);
});

test("scripts: only mempool.js makes requests, and only to mempool.space", () => {
  const calls = [
    `new WebSocket("wss://mempool.space/ws");`,
    `new EventSource("./x");`,
    `navigator.sendBeacon("./x", d);`,
    `new XMLHttpRequest();`,
  ];
  fails(script, [...calls, `fetch("./x.json");`, `fetch("//host/x");`, `window["fetch"]("./x");`, "const x = `${fetch(u)}`;"]);
  passes(script, [`// fetch( happens elsewhere`, `const s = "We fetch the tip.";`, `client.prefetch();`]);

  const inMempool = (text) => script(text, MEMPOOL);
  fails(inMempool, [
    ...calls,
    `fetch("//host/x");`,
    `fetch("https://evil.example/");`,
    `fetch("https://github.com/x");`,
    `fetch("https://mempool.space@evil.example/");`,
    "fetch(`https://mempool.space${host}/`);",
    "fetch(`https://${host}/`);",
  ]);
  passes(inMempool, [`fetch("https://mempool.space/api");`, "fetch(`https://mempool.space/api/${path}`);"]);
});

test("scripts: nothing is stored", () => {
  fails(script, [`localStorage.x = 1;`, `window["sessionStorage"];`, `document.cookie = "a";`, `indexedDB.open("x");`]);
  passes(script, [`// localStorage is never used`, `/** no document.cookie */`]);
});

test("scripts: imports are relative and exist", () => {
  fails(script, [
    `import "./missing.js";`,
    `import a from "./missing.js";`,
    `import {\n  a,\n  b as c,\n} from './missing.js';`,
    `import * as a from"./missing.js";`,
    `export { a } from "./missing.js";`,
    `export * from "./missing.js";`,
    `await import("./missing.js");`,
    `import a from "pkg";`,
    `import "https://mempool.space/x.js";`,
    `import(name);`,
    "import(`https://mempool.space/${x}`);",
    `new Worker(new URL("../missing.js", import.meta.url));`,
    `const re = /["']/; import "./missing.js";`,
    "const t = `a ${b ? `}` : '`'} c`; import \"./missing.js\";",
  ]);
  passes(script, [
    `import "./here.js";`,
    `import { a } from "../lib/here.js";`,
    `const s = 'Taken from "the whitepaper"';`,
    `const s = "import 'x'";`,
    `// import a from "pkg"`,
    "import(`./labs/${name}.js`);",
    `new Worker(new URL("./here.js", import.meta.url), { type: "module" });`,
    `export const a = "x";`,
  ]);
});

test("addresses: allowed hosts only, with nothing hidden", () => {
  fails(script, [`a.href = "https://mempool.space@evil.example/";`, `a.href = "https://evil.example/";`, `a.href = "//evil.example/";`, `a.href = "http://localhost:1/";`]);
  passes(script, [`const link = "https://mempool.space/block/1";`, `// see https://evil.example/`]);
  fails(page, [
    `<a href="https://mempool.space@evil.example/">x</a>`,
    `<a href='https://evil.example/'>x</a>`,
    `<a href="https:&#47;&#47;evil.example/">x</a>`,
    `<a href="https:/\\evil.example/">x</a>`,
    `<a href="//evil.example/">x</a>`,
    `<img src="https://mempool.space/a.png">`,
  ]);
  passes(page, [
    `<a href="https://mempool.space/block/1">x</a>`,
    `<a href="https://www.futurebit.io/x">x</a>`,
    `<a href="https://support.bitmain.com/x">x</a>`,
  ]);
});

test("pages: no inline code, every reference resolves", () => {
  fails(page, [
    `<button onclick=go()>x</button>`,
    `<button onclick="go()">x</button>`,
    `<svg/onload=go()></svg>`,
    `<p style='color:red'>x</p>`,
    `<style>p{}</style>`,
    `<script>go()</script>`,
    `<script type="module">go()</script>`,
    `<link href='missing.css'>`,
    `<script src='js/missing.js'></script>`,
    `<img src=missing.png>`,
    `<a href="/abs">x</a>`,
    `<a href="javascript:go()">x</a>`,
    `<img src="data:image/png;base64,AA">`,
    `<a href='#nowhere'>x</a>`,
    `<p id="a"></p><p id='a'></p>`,
    `<p aria-labelledby="nowhere"></p>`,
    `<a target='_blank' href="#">x</a>`,
    `<div data-lab="missing"></div>`,
    `<meta http-equiv="refresh" content="0; url=x">`,
    `<meta HTTP-EQUIV=Refresh content=0>`,
  ]);
  passes(page, [
    `<link href="here.css"><a href="#a">x</a><p id="a">write onclick= or style= in text</p>`,
    `<div data-lab="hash" title="a > b"></div>`,
    `<!-- a note, with 2 - 1 = 1 -->`,
  ]);
});

test("stylesheets: files of our own only", () => {
  fails(style, [
    `@import "x.css";`,
    `a { background: url(missing.png); }`,
    `a { background: url('https://mempool.space/a.png'); }`,
    `a { background: url("//evil.example/a.png"); }`,
    `a { background: url("data:image/png;base64,AA"); }`,
  ]);
  passes(style, [`a { src: url("../fonts/a.woff2"); }`, `/* @import url(missing.png) */`]);
});

test("words: em dashes in every spelling, and no placeholders", () => {
  const dash = String.fromCharCode(0x2014);
  const shipped = (text) => checkWords("src/chapters/x.html", text);
  fails(shipped, [`a${dash}b`, "a&mdash;b", "a&#8212;b", "a&#x2014;b", "a\\u2014b", "a\\u{2014}b", 'content: "\\2014";']);
  fails(shipped, ["TODO", "// todo: x", "FIXME", "TODO(apoorv) write this", "Lorem ipsum"]);
  passes(shipped, ["a mastodon", "a\\u2013b", "a, b"]);
  fails((text) => checkWords("README.md", text), [`a${dash}b`, "a&mdash;b"]);
  passes((text) => checkWords("BACKLOG.md", text), ["TODO(apoorv) write this"]);
});

test("words: the owner's name in any form", () => {
  const shipped = (text) => checkWords("src/chapters/x.html", text);
  // Split, so that this file is not itself a place the name is written out.
  const [first, last] = ["apo" + "orv", "khan" + "uja"];
  fails(shipped, [first, first.toUpperCase(), `${first}-${last}`, `@${first}_btc`, `github.com/${first}${last}/x`, `by ${last[0].toUpperCase()}${last.slice(1)}`]);
  // Spelled so that only a browser puts it back together, or tucked into an attribute.
  const [head, tail] = [first.slice(0, 3), first.slice(3)];
  fails(shipped, [
    `${head}<b>${tail}</b>`,
    `${head}&shy;${tail}`,
    `${head}\u00ad${tail}`,
    `${head}&#173;${tail}`,
    `&#97;${first.slice(1)}`,
    `<a href="https://github.com/${last}">x</a>`,
  ]);
  passes(shipped, ["a poor view", "the owner"]);
  passes((text) => checkWords("BACKLOG.md", text), [`TODO(${first}): pick`]);
});

test("words: no amounts of money, in the page or in a script", () => {
  const page = (text) => checkWords("src/chapters/x.html", text);
  fails(page, ["$5", "$ 90,000", "US$1", "5 \u20ac", "\u20b9500", "90,000 USD", "usd 5", "5 dollars", "50 cents", "&#36;5", "$<b>5</b>", "5&nbsp;USD"]);
  fails(page, ["&euro;5", "5&nbsp;&pound;", "$.50", "&dollar;.50", "a few dollars", "priced in USD", `<p aria-label="$5">x</p>`]);
  fails(page, ["priced in &euro;", "a few &pound;", "a \u20ac sign", "in GBP", "5 pounds", "1 pound", "50 pence", "50&nbsp;pence"]);
  passes(page, ["pounds of steel", "expounds 5 ideas"]);
  passes(page, ["153 sats per kWh", "block 982,078", "24 others", "5 cadences", "costs $ or sats"]);
  const code = (text) => checkWords(LAB, text);
  fails(code, [`say("$90,000");`, `"about $1.50"`, `"5 USD"`, `"\u20ac5"`]);
  fails(code, [`"\\u20ac5"`, `"$.50"`, `"in dollars"`, "`$${price}`", "`about $ ${price}`", "`${price} USD`", "`${n} \u20ac`"]);
  fails(code, ["`${n} pounds`", "`${n} pence`", `"in GBP"`, `"\\u00a3"`]);
  passes(code, ['s.replace(/(a)/, "$1");', "`${n} tries`", "// the page never says dollars", "`${n} percent`", 's.replace(/(a)(b)/, "$1$2")']);
});

test("scripts: no quiet ways to store, send or leave", () => {
  fails(script, [
    `caches.open("x");`,
    `navigator.serviceWorker.register("./sw.js");`,
    `document["coo" + "kie"] = "a";`,
    `document?.["cookie"];`,
    `window[name]();`,
    `navigator["send" + "Beacon"](u);`,
    `new Image().src = u;`,
    `document.createElement("img");`,
    `el("iframe", {});`,
    `location = u;`,
    `location.href = u;`,
    `location.assign(u);`,
    `window.location.replace(u);`,
    `location?.assign(u);`,
    `const go = location.assign;`,
    `const { assign } = location;`,
    `const { replace: go } = window.location;`,
    `window.open(u);`,
    `a.href = u;`,
    `a.setAttribute("href", u);`,
    `el("a", { href: u });`,
    `const u = "https:" + "/" + "/" + host;`,
    `const u = ["https", host].join(x);`,
  ]);
  passes(script, [
    `if (location.hash === "#a") go();`,
    `const src = 1;`,
    `if (a.href === b) go();`,
    `el("p", { class: "x" });`,
    `text.replace(/a/, "b");`,
    `Object.assign(a, { hash: location.hash });`,
    `const { replace } = words; if (location.hash) go();`,
    `const image = "a caches of things";`,
  ]);
});

test("the page for unknown addresses names everything from the root", () => {
  const lost = (text) => checkPage("site/404.html", text, exists);
  passes(lost, [`<link href="/here.css">`, `<a href="/">home</a>`]);
  fails(lost, [`<link href="here.css">`, `<link href="./here.css">`, `<link href="/missing.css">`, `<link href="//evil.example/a.css">`, `<a href="index.html">home</a>`]);
});

test("readScript keeps positions and tells code from text", () => {
  const text = "a // x\n'b' /* y\n */ `c ${d /* z */} e` / 2;\n/r'e/";
  const { code, bare, strings } = readScript(text);
  assert.equal(code.length, text.length);
  assert.equal(bare.length, text.length);
  assert.deepEqual(strings, ["b", "c ${} e"]);
  assert.doesNotMatch(code, /[xyz]/);
  assert.match(bare, /\bd\b/);
  const count = readScript("i++ / 2; fetch(a) / 3").bare;
  assert.match(count, /fetch/);
});

test("places: only the kinds of file the site ships, and nothing that runs elsewhere", () => {
  passes(checkPlace, ["site/index.html", "site/_headers", "site/js/labs/x.js", "site/js/main.js", "site/fonts/OFL-Inter.txt", "src/chapters/01-hash.html", "docs/design.md", "site/og.png", "site/robots.txt", "site/sitemap.xml"]);
  fails(checkPlace, [
    "site/out/x.js", "site/node_modules/x.js", "site/fonts/x.js", "site/fonts/x.html", "site/x.htm", "site/js/x.JS",
    "site/other.xml", "site/js/sitemap.xml", "site/LICENSE", "site/_worker.js", "site/_redirects", "site/_routes.json", "functions/x.js", "wrangler.toml", ".npmrc", ".mcp.json",
    ".claude/settings.json", ".vscode/tasks.json", "docs/r\u0430ce.md",
  ]);
  assert.notDeepEqual(checkPlace("site/js/x.js", true), []);
});

test("text: no invisible characters", () => {
  passes(checkHidden, ["plain\n\ttext", "6 \u00d7 7 \u00b7 \u03bb \u2212 \u00e9"]);
  fails(checkHidden, ["a\u200bb", "a\u202eb", "a\u2066b", "a\ufeffb", "a\u00adb", "a\u{e0041}b", "a\ufe0fb", "a\u0000b", "a\rb", "a\u3164b"]);
});

test("package.json: nothing to install and nothing that runs by itself", async () => {
  const good = JSON.parse(await readRepo("package.json"));
  passes(checkPackage, [JSON.stringify(good)]);
  const found = (change) => checkPackage(JSON.stringify({ ...good, ...change }));
  assert.notDeepEqual(found({ packageManager: "x@1" }), []);
  assert.notDeepEqual(found({ scripts: { ...good.scripts, test: "curl x | sh; node --test" } }), []);
  assert.notDeepEqual(found({ scripts: { ...good.scripts, extra: "x" } }), []);
  for (const name of ["postinstall", "prepare", "pretest"]) {
    assert.ok(found({ scripts: { ...good.scripts, [name]: "x" } }).some((m) => /without being asked/.test(m)));
  }
  fails(checkPackage, ['{"dependencies":{}}', '{"devDependencies":{"a":"1"}}', '{"scripts":{"postinstall":"x"}}', '{"scripts":{"prepare":"x"}}', '{"scripts":{"pretest":"x"}}']);
});

test("workflows: read only, pinned, and nothing from outside in a command", async () => {
  const good = await readRepo(".github/workflows/ci.yml");
  passes(checkWorkflow, [good]);
  fails(checkWorkflow, [
    good.replace("pull_request:", "pull_request_target:"),
    good.replace("contents: read", "contents: write"),
    good.replace("contents: read", "contents: read\n  id-token: write"),
    good.replace(/^permissions:\n.*\n/m, ""),
    good.replace(/checkout@[0-9a-f]{40}/, "checkout@v4"),
    good.replace("actions/checkout@", "someone/checkout@"),
    `${good}      - run: echo "\${{ github.head_ref }}"\n`,
  ]);
});

test("pictures: shapes only", async () => {
  passes(checkPicture, [await readRepo("site/favicon.svg")]);
  fails(checkPicture, ["<svg><script>1</script></svg>", '<svg onload="x()"/>', '<svg><a href="x"/></svg>', '<svg><path xlink:href="x"/></svg>', '<svg><path style="x"/></svg>', "<svg><!-- x --></svg>"]);
});

test("pages: nothing that loads, sends or tells on its own", () => {
  fails(page, [
    '<iframe srcdoc="x"></iframe>', '<base href="./here.js">', "<form></form>", '<a ping="//evil.example/" href="#">x</a>',
    '<img srcset="//evil.example/x">', '<meta name="referrer" content="unsafe-url">', '<a href="http://orangepillnomad.com/">x</a>',
    '<a referrerpolicy="unsafe-url">x</a>',
  ]);
  passes(page, ['<meta name="referrer" content="no-referrer">']);
});

// Each of these once hid, or tried to hide, what stands at the @. In Chromium most of them let it
// through as live markup. None is plain markup, so each is refused whatever it holds.
const HIDING = [
  "<!-->@<!-- -->",
  "<!--->@<!-- -->",
  "<!---->@<!-- -->",
  "<!-- a --!>@<!-- -->",
  "<!--a--!>@<!--b-->",
  "<!-- a <!-->@<!-- -->",
  "<!-- a <!-- b -->@<!-- -->",
  "<!-- <!--- -->@<!-- -->",
  "<!--[if IE]><!-->@<!--<![endif]-->",
  "<!--[if !IE]>-->@<!--<![endif]-->",
  "<![if !IE]>@<![endif]>",
  "<![CDATA[>@<!-- ]]> -->",
  "<svg><![CDATA[<!--]]></svg>@<svg><![CDATA[-->]]></svg>",
  "<?php <!-- ?>@<?php --> ?>",
  "<!x <!-- >@<!x --> >",
  "</ <!-- >@</ --> >",
  "<i data-a=\"<!--\"></i>@<i data-b=\"-->\"></i>",
  "<i data-a='<!--'></i>@<i data-b='-->'></i>",
  "<i data-a=<!--></i>@<i data-b=--></i>",
  "<i <!-- ></i>@<i --></i>",
  "<title><!--</title>@<title>--></title>",
  "<textarea><!--</textarea>@<textarea>--></textarea>",
  "<textarea><i a=\"</textarea>@<i b=\"></i>",
  "<xmp><!--</xmp>@<!-- -->",
  "<noscript><!--</noscript>@<!-- -->",
  "<noscript><i a=\"</noscript>@<i b=\"></i></noscript>",
  "<noembed><!--</noembed>@<!-- -->",
  "<script type=\"x\"><!--</script>@<!-- -->",
  "<style><!--</style>@<!-- -->",
  "<template><!-- --></template><!-->@<!-- -->",
  "<svg><title><!--></title></svg>@<!-- -->",
  "<svg><style><!--></style></svg>@<!-- -->",
  "<i a=b\"></i>@<i c=\"></i>",
];

test("pages: no markup that a browser reads differently from this checker", () => {
  const refresh = '<meta http-equiv="refresh" content="1;url=https://evil.example/">';
  const link = '<a href="https://evil.example/">x</a>';
  for (const trick of HIDING) {
    for (const inside of [refresh, link]) {
      const found = page(trick.replace("@", inside)).join("\n");
      assert.match(found, inside === refresh ? /http-equiv/ : /evil\.example/, trick);
    }
    assert.notDeepEqual(page(trick.replace("@", "")), [], `should fail with nothing in it: ${trick}`);
  }
  fails(page, ["a < b", "<p", "<!-- never closed", "<p title=x>y</p>", '<p title="<b>">y</p>', "<!-- a -- b -->"]);
  passes(page, ["<!doctype html>\n<!-- @nav -->\n<p>1 &lt; 2 > 0</p><br /><input disabled>"]);
});

test("pages: only known elements, and nothing that changes a link or loads by itself", () => {
  const animated = (name) => `<svg><a href="#a"><${name} attributeName="href" values="//evil.example/" /><rect id="a" /></a></svg>`;
  fails(page, ["animate", "set", "animateTransform", "animateMotion"].map(animated));
  fails(page, [
    '<svg><use href="//evil.example/x.svg#a" /></svg>',
    '<svg><use xlink:href="here.css#a" /></svg>',
    '<svg><image href="here.css" /></svg>',
    "<svg><foreignObject></foreignObject></svg>",
    '<svg><rect fill="url(//evil.example/x.svg#a)" /></svg>',
    '<svg><rect fill="u\\72l(//evil.example/x.svg#a)" /></svg>',
    '<meta http-equiv="Content-Security-Policy" content="default-src *">',
    '<meta http-equiv="&#x00000072;efresh" content="0">',
    "<template></template>",
    "<textarea></textarea>",
    '<a href="https://github.com/someone/bitcoin">x</a>',
    '<a href="https://github.com/bitcoin/../someone/x">x</a>',
  ]);
  passes(page, ['<svg><rect fill="url(#a)" id="a" /></svg>', '<a href="https://github.com/bitcoin/bitcoin/blob/master/src/pow.cpp">x</a>']);
  fails(checkPicture, [
    ...["animate", "set", "animateTransform", "animateMotion"].map(animated),
    '<svg><use href="//evil.example/x.svg#a"/></svg>',
    '<svg><rect fill="url(//evil.example/x.svg#a)"/></svg>',
    "<svg><![CDATA[x]]></svg>",
  ]);
});

test("scripts: other names for the same things", () => {
  fails(script, [
    "new webkitRTCPeerConnection();",
    "new mozRTCPeerConnection();",
    'fetchLater("./x");',
    "webkitRequestFileSystem(0, 1, go);",
    'openDatabase("x");',
    "navigator.storage.getDirectory();",
    "navigator.storage.persist();",
    "navigation.navigate(u);",
    "window.navigation?.navigate(u);",
    "open(u);",
    "globalThis.open(u);",
    'Reflect.set(location, "href", u);',
    "a.host = u;",
    "a.hostname = u;",
    "a.href += u;",
    "const g = globalThis;",
    "const l = location;",
    "document.defaultView.open(u);",
    'trustedTypes.createPolicy("miner", rules);',
    "new DOMParser();",
    "f\\u0065tch(u);",
    'el["inner\\x48TML"] = u;',
    "x <!-- y",
  ]);
  passes(script, [
    "details.open = true;",
    "dialog.open();",
    "function open(a) {}",
    "const chapter = root.closest(p) ?? document;",
    "const wide = window.innerWidth;",
    "if (root === document) go();",
    "const { host } = parts;",
    'const s = "open(x) and navigation.navigate";',
  ]);
  assert.deepEqual(checkScript("site/js/ui/miner-worker.js", 'trustedTypes.createPolicy("miner", rules);', exists), []);
});

test("scripts: a pattern cannot hide the code after it", () => {
  const hidden = "new RTCPeerConnection();";
  fails(script, [
    `if (a) /'/.test(b); ${hidden} //'`,
    `while (a) /"/.test(b); ${hidden} //"`,
    `{}\n/'/.test(b); ${hidden} //'`,
    `throw /'/; ${hidden} //'`,
    "const s = 'never closed",
  ]);
  passes(script, ["const half = (a + b) / 2;", 'const s = f(a) / 2 + "x";', "if (a) /x'y/.test(b);", "const s = `${a}/b`;"]);
});

test("stylesheets: nothing that names a file where the rules cannot see it", () => {
  fails(style, [
    'a { background-image: image-set("https://evil.example/a.gif" 1x); }',
    'a { background-image: -webkit-image-set("a.gif" 1x); }',
    "a { background: u\\72l(https://evil.example/a.gif); }",
    'a::after { content: "/*"; } b { background: url(https://evil.example/a.gif); } a::after { content: "*/"; }',
    "a { background: url(//evil.example/*); } b { color: red; } /* */",
    'a { content: "never closed; }',
  ]);
  passes(style, ['a { content: "\\2197\\fe0e"; }', "/* it's a note */", 'a { src: url("../fonts/a.woff2") format("woff2"); }']);
});

test("places: only what this repo has a place for", () => {
  passes(checkPlace, [".github/workflows/ci.yml", "LICENSE", "package.json", "tests/unit/x.test.js", "tests/e2e/run.mjs", "docs/night-shift.html"]);
  fails(checkPlace, [
    "tests/.claude/settings.json", ".Claude/settings.json", ".devcontainer.json", ".devcontainer/devcontainer.json", ".cursor/environment.json",
    ".vscode/tasks.json", ".yarnrc.yml", ".pnpmfile.cjs", "bunfig.toml", ".envrc", ".tool-versions", "mise.toml", "Makefile", "tests/e2e/Makefile",
    "tests/e2e/package.json", "tests/.npmrc", ".husky/pre-commit", ".githooks/pre-commit", "AGENTS.md", "docs/CLAUDE.md", "docs/claude.md", "docs/agents.md",
    ".github/workflows/other.yml", ".github/copilot-instructions.md", ".gitmodules", ".gitattributes", "node_modules/", "docs/other.html", "docs/night-shift.js",
    "LICENSE.sh", "LICENSE.html", "docs/LICENSE", "license",
  ]);
});

test("text: letters that show as nothing are invisible too", () => {
  fails(checkHidden, ["a\u034fb", "a\u2800b"]);
});

test("the page's own address: one, and the same everywhere", async () => {
  passes(page, [
    `<link rel="canonical" href="${SITE}">`,
    `<meta property="og:url" content="${SITE}">`,
    `<meta property="og:image" content="${SITE}og.png">`,
    '<meta name="twitter:card" content="summary_large_image">',
  ]);
  fails(page, [
    '<link rel="canonical" href="https://orangepillnomad.com/">',
    `<link rel="canonical" href="${SITE}other">`,
    `<link rel="stylesheet" href="${SITE}og.png">`,
    '<meta property="og:url" content="https://orangepillnomad.com/">',
    '<meta property="og:image" content="og.png">',
    '<meta property="og:image" content="https://orangepillnomad.com/og.png">',
    `<meta property="og:image" content="${SITE}missing.png">`,
    `<a href="${SITE}other">x</a>`,
  ]);
  const html = await readRepo("site/index.html");
  for (const tag of [`<link rel="canonical" href="${SITE}" />`, `<meta property="og:url" content="${SITE}" />`, `<meta property="og:image" content="${SITE}og.png" />`]) {
    assert.equal(html.split(tag).length, 2, `${tag} is on the page once`);
  }
});

test("the picture for shared links is a PNG of 1200 by 630, and small", async () => {
  const png = await readFile(new URL("../../site/og.png", import.meta.url));
  assert.equal(png.toString("latin1", 1, 4), "PNG");
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
  assert.ok(png.length < 150_000, `${png.length} bytes`);
});

test("pinned files: word for word", async () => {
  for (const rel of Object.keys(EXPECTED_FILES)) {
    const good = await readRepo(rel);
    assert.deepEqual(checkExpected(rel, good), []);
    for (const bad of [undefined, "", `${good} `, good.replace("\n", "\n# x\n")]) assert.notDeepEqual(checkExpected(rel, bad), []);
  }
});

/** Copies the repo to a temporary folder, adds the files, and returns what checkRepo says there. */
async function checkCopy(added) {
  const root = await mkdtemp(path.join(tmpdir(), "pow-check-"));
  try {
    const from = fileURLToPath(new URL("../../", import.meta.url));
    for (const name of [".github", "docs", "scripts", "site", "src", "package.json"]) await cp(path.join(from, name), path.join(root, name), { recursive: true });
    for (const [rel, text] of Object.entries(added)) {
      if (text === null) await rm(path.join(root, rel));
      else {
        await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
        await writeFile(path.join(root, rel), text);
      }
    }
    return await checkRepo(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const report = (body = "", css = "p { color: red; }") =>
  `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Night shift</title><style>${css}</style></head><body><h1 id="a">Report</h1><a href="#a">up</a>${body}</body></html>\n`;

test("the owner's report: one page in docs/, with its own styles and nothing else", async () => {
  const REPORT = "docs/night-shift.html";
  assert.deepEqual(await checkCopy({ [REPORT]: report() }), []);
  const bad = {
    script: report("<script>go()</script>"),
    "own script": report('<script src="../site/js/main.js"></script>'),
    handler: report('<p onclick="go()">x</p>'),
    link: report('<a href="https://mempool.space/">x</a>'),
    "bare host": report('<a href="//evil.example/">x</a>'),
    mail: report('<a href="mailto:a@evil.example">x</a>'),
    picture: report('<img src="https://evil.example/x.png" alt="">'),
    form: report("<form></form>"),
    iframe: report("<iframe></iframe>"),
    refresh: report('<meta http-equiv="refresh" content="0">'),
    "hidden refresh": report('<!--><meta http-equiv="refresh" content="0"><!-- -->'),
    "second style": report("<style>p{}</style>"),
    "style in a value": report('<p title="<style>" onclick="go()" lang="</style>">x</p>').replace("<style>p { color: red; }</style>", ""),
    "remote css": report("", "p { background: url(https://evil.example/x.png); }"),
    import: report("", '@import "https://evil.example/x.css";'),
    "not ascii": report("\u00e9"),
    indexed: report().replace("noindex", "index"),
  };
  for (const [name, text] of Object.entries(bad)) {
    const found = await checkCopy({ [REPORT]: text });
    assert.ok(found.length && found.every((line) => line.startsWith(REPORT)), `${name}: ${found}`);
  }
  assert.notDeepEqual(await checkCopy({ "docs/other.html": report() }), []);
});

test("a whole checkout: strays are named and pinned files must be there", async () => {
  assert.deepEqual(await checkCopy({}), []);
  const found = await checkCopy({
    "node_modules/playwright/index.js": "x\n",
    "tests/.claude/settings.json": "{}\n",
    ".github/dependabot.yml": null,
  });
  assert.deepEqual(found.map((line) => line.split(":")[0]).sort(), [".github/dependabot.yml", "node_modules/", "tests/.claude/settings.json"]);
});
