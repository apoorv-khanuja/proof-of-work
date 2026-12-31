// Static checks on what ships. Run by CI and by `npm run check`. Each rule exists because
// breaking it would break the page's promises (see CONTRIBUTING.md): no third parties, no
// inline code, every file accounted for, plain punctuation.
//
// What this file is not: a lock. It catches slips, and the shortcuts someone in a hurry would take.
// It cannot stop an author who means to get past it, because a script can build any name or address
// out of pieces while it runs. The first wall against that is the Content-Security-Policy, which the
// browser enforces. The policy does not stop a script from sending the reader to another address or
// from opening a WebRTC connection. The plain spellings of both are refused here. A disguised one, such
// as window passed to a function and then read by a name made of pieces, is not, and neither is a link
// to the wrong page on an allowed host, or anything a file in scripts/ or tests/ does when it is run.
// Only review stops those: a person reads every change, and asks of each new string, link and request
// why it is there.
//
// The checks are functions from text to a list of problems, so tests/unit/check.test.js can
// feed them good and bad snippets. The part that walks the files is at the end.
import { statSync, realpathSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

/** The whole policy, word for word. Changing site/_headers means changing this too. */
export const EXPECTED_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; " +
  "connect-src https://mempool.space/api/; worker-src 'self'; base-uri 'none'; form-action 'none'; " +
  "frame-ancestors 'none'; object-src 'none'; require-trusted-types-for 'script'; trusted-types miner; " +
  "upgrade-insecure-requests";

/** Every rule site/_headers may hold, and all of them must be there. */
export const EXPECTED_HEADERS = {
  "/*": {
    "Content-Security-Policy": EXPECTED_CSP,
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Permissions-Policy":
      "accelerometer=(), autoplay=(), camera=(), clipboard-read=(), clipboard-write=(), compute-pressure=(), cross-origin-isolated=(), deferred-fetch=(), digital-credentials-get=(), display-capture=(), encrypted-media=(), fullscreen=(), gamepad=(), geolocation=(), gyroscope=(), hid=(), identity-credentials-get=(), idle-detection=(), keyboard-map=(), language-detector=(), language-model=(), local-fonts=(), local-network-access=(), magnetometer=(), microphone=(), midi=(), otp-credentials=(), payment=(), picture-in-picture=(), private-state-token-issuance=(), private-state-token-redemption=(), publickey-credentials-create=(), publickey-credentials-get=(), screen-wake-lock=(), serial=(), speaker-selection=(), storage-access=(), summarizer=(), sync-xhr=(), translator=(), unload=(), usb=(), window-management=(), xr-spatial-tracking=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Permitted-Cross-Domain-Policies": "none",
  },
  "/fonts/*": { "Cache-Control": "public, max-age=604800" },
};

/** Where the page lives. Its canonical link, its og:url and its og:image must say so. */
export const SITE = "https://pow.orangepillnomad.com/";

// The one file that may make a request, the one host it may ask, and the hosts the page may link to.
const FETCH_FILE = "site/js/lib/mempool.js";
const FETCH_HOSTS = new Set(["mempool.space"]);
const LINK_HOSTS = new Set([
  "orangepillnomad.com",
  "pow.orangepillnomad.com",
  "bips.orangepillnomad.com",
  "mempool.space",
  "github.com",
  "bitcoin.org",
  "nakamotoinstitute.org",
  "csrc.nist.gov",
  "nvlpubs.nist.gov",
  "doi.org",
  "www.eia.gov",
  "www.ercot.com",
  "www.futurebit.io",
  "arxiv.org",
  "support.bitmain.com",
  "www.w3.org",
]);

// The part of a host the page may name: on GitHub, where anyone can put up a page, and on the page's
// own host, where it names itself and its picture and nothing else.
const LINK_PATHS = {
  "github.com": /^\/bitcoin\/(?!.*(?:\.|%2e){2})/i,
  "pow.orangepillnomad.com": /^\/(?:og\.png)?$/,
};

// Either half of the name in any case, so a handle or a hyphenated form is caught too.
const OWNER_NAME = /apoorv|khanuja/i;
// An amount of money: a sign, a code or a name beside a digit, or on its own where it can mean nothing
// else: a euro or pound sign, "USD", "GBP", "dollars", "euros". In a
// script "$1" is a piece of a pattern, so there a dollar sign needs two digits, or a point or comma.
// In a template a value stands where the digit would be, and readScript writes it as ${}.
const CODES = "USD|EUR|GBP|JPY|CNY|INR|CAD|AUD|CHF|USDT|USDC";
const MONEY =
  `[€£]|[¥₹]\\s?\\.?\\d|\\d\\s?[¥₹¢]|\\b(?:${CODES})\\s?\\d|\\d\\s?(?:${CODES})\\b|\\d\\s?(?:cents?|pounds?|pence)\\b|` +
  "\\b(?:USD|GBP|dollars?|euros?)\\b";
const PRICE = new RegExp(`\\$\\s?\\.?\\d|${MONEY}`, "i");
const PRICE_IN_SCRIPT = new RegExp(
  `\\$\\d[\\d.,]|\\$\\s\\d|\\$\\.\\d|[$¥₹]\\s?\\$\\{\\}|\\$\\{\\}\\s?(?:[¥₹¢]|(?:${CODES}|cents?|pounds?|pence)\\b)|${MONEY}`,
  "i",
);
/** The page every unknown address gets. It must name its files from the root of the site. */
const NOT_FOUND = "site/404.html";
const EM_DASH = String.fromCharCode(0x2014);
// The same character spelled as an HTML entity, a script escape or a CSS escape.
const EM_DASH_SPELLED = /&mdash;|&#0*8212;|&#x0*2014;|\\u2014|\\u\{0*2014\}|\\0*2014(?![0-9a-f])/i;

// Scripts that may set where a link points. None does today.
const LINKING_FILES = new Set([]);
/** The one file that may make a Trusted Types policy: it hands the browser the miner's address. */
const POLICY_FILE = "site/js/ui/miner-worker.js";

const inShipped = (rel) => rel.startsWith("site/") || rel.startsWith("src/");
const fileExists = (file) => statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;

/** Blanks everything but line breaks, so positions and line starts stay the same. */
const blank = (text) => text.replace(/[^\n]/g, " ");

/** Whether a / after this code opens a regular expression. */
const opensPattern = (bare) =>
  /(?:^|[(,=:[!&|?{;*%~^<>]|(?<!\+)\+|(?<!-)-|\b(?:return|typeof|case|in|of|do|else|void|delete|await|yield|throw|new|instanceof|extends|default))$/.test(
    bare.trimEnd().slice(-12),
  );

/**
 * Reads a script well enough to tell code, strings, regular expressions and comments apart.
 * @param {string} text
 * @returns {{ code: string, bare: string, strings: string[], doubts: string[] }}
 *   code: comments blanked. bare: comments, regular expressions and the insides of strings
 *   blanked; code inside ${} stays. strings: the raw inside of every string and template.
 *   doubts: places a browser might read differently, where a quote could hide the code after it.
 */
export function readScript(text) {
  const doubts = [];
  const parens = []; // for each open ( : whether it belongs to an if, a loop or a with
  let afterTest = false; // whether the last ) closed one of those, so that a / after it opens a pattern
  let code = "";
  let bare = "";
  const strings = [];
  const templates = []; // for each open ${ : how many { are open inside it, and the text so far
  let i = 0;
  const take = (end, keepCode, keepBare) => {
    const piece = text.slice(i, end);
    code += keepCode ? piece : blank(piece);
    bare += keepBare ? piece : blank(piece);
    i = end;
  };
  /** Reads template text from i up to the closing backtick or the next ${ . */
  const template = (soFar) => {
    let end = i;
    while (end < text.length && text[end] !== "`" && !text.startsWith("${", end)) end += text[end] === "\\" ? 2 : 1;
    end = Math.min(end, text.length);
    const all = soFar + text.slice(i, end);
    take(end, true, false);
    if (text[i] === "$") {
      take(i + 2, true, true);
      templates.push({ depth: 0, soFar: `${all}\${}` });
    } else {
      take(Math.min(i + 1, text.length), true, true);
      strings.push(all);
    }
  };
  while (i < text.length) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "/") {
      const end = text.indexOf("\n", i);
      take(end < 0 ? text.length : end, false, false);
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      take(end < 0 ? text.length : end + 2, false, false);
    } else if (c === '"' || c === "'") {
      let end = i + 1;
      while (end < text.length && text[end] !== c && text[end] !== "\n") end += text[end] === "\\" ? 2 : 1;
      end = Math.min(end, text.length);
      strings.push(text.slice(i + 1, end));
      if (text[end] !== c) doubts.push("has a string that does not end on its line");
      take(i + 1, true, true);
      take(end, true, false);
      if (text[i] === c) take(i + 1, true, true);
    } else if (c === "`") {
      take(i + 1, true, true);
      template("");
    } else if (c === "/" && (opensPattern(bare) || (afterTest && bare.trimEnd().endsWith(")")))) {
      let end = i + 1;
      let inClass = false;
      while (end < text.length && text[end] !== "\n" && (inClass || text[end] !== "/")) {
        if (text[end] === "[") inClass = true;
        else if (text[end] === "]") inClass = false;
        end += text[end] === "\\" ? 2 : 1;
      }
      take(Math.min(end + 1, text.length), true, false);
    } else if (c === "}" && templates.length && templates.at(-1).depth === 0) {
      take(i + 1, true, true);
      template(templates.pop().soFar);
    } else {
      if (c === "/" && bare.trimEnd().endsWith("}")) doubts.push("has a / after a }, which can open a pattern or divide; put a name or a semicolon between them");
      if (c === "(") parens.push(/(?<![\w$.])(?:if|while|with|for(?:\s+await)?)$/.test(bare.trimEnd().slice(-24)));
      if (c === ")") afterTest = parens.pop() ?? false;
      if (templates.length && c === "{") templates.at(-1).depth++;
      if (templates.length && c === "}") templates.at(-1).depth--;
      take(i + 1, true, true);
    }
  }
  return { code, bare, strings, doubts };
}

/** Problems with the outside addresses in a piece of text. */
function checkHosts(text, allowed) {
  const problems = [];
  for (const [, slashes, rest, where] of text.matchAll(/\b(?:https?|wss?):([\\/]+)([^\s\\/?#"'`<>)]*)([^\s"'`<>]*)/gi)) {
    const host = rest.toLowerCase().replace(/[.,;:]+$/, "");
    if (slashes !== "//") problems.push(`writes an address with "${slashes}" where "//" belongs`);
    if (host.includes("@")) problems.push(`hides the real host behind a user name: "${host}"`);
    else if (/^(localhost|127\.0\.0\.1)(:|$)/.test(host)) problems.push("points at localhost");
    else if (!allowed.has(host)) problems.push(`mentions "${host}", which is not on the list of allowed hosts in scripts/check.mjs`);
    else if (Object.hasOwn(LINK_PATHS, host) && !LINK_PATHS[host].test(where)) problems.push(`links to "${host}${where}", which is outside LINK_PATHS in scripts/check.mjs`);
  }
  return problems;
}

/** Rules for every text file in the repo. `rel` is the path from the repo root. */
export function checkWords(rel, text) {
  const problems = [];
  const rendered = inShipped(rel) || /\.(md|html)$/.test(rel);
  if (text.includes(EM_DASH) || (rendered && EM_DASH_SPELLED.test(text))) {
    problems.push("contains an em dash; use a comma, a period or a shorter sentence");
  }
  if (inShipped(rel)) {
    // As it is written, for attributes, and with the tags gone, for the words a reader sees.
    const seen = rel.endsWith(".html") ? [text, text.replace(/<[^>]*>/g, "")] : [text];
    const views = seen.map((view) => decode(view).replace(/\u00ad/g, ""));
    const owner = views.map((view) => OWNER_NAME.exec(view)).find(Boolean);
    if (owner) problems.push(`the owner's name must not appear on the built site ("${owner[0]}")`);
    const isScript = /\.m?js$/.test(rel);
    const price = (isScript ? readScript(text).strings.map(unescapeText) : views)
      .map((view) => (isScript ? PRICE_IN_SCRIPT : PRICE).exec(view))
      .find(Boolean);
    if (price) problems.push(`looks like an amount of money ("${price[0]}"); this page prices energy in sats per kWh`);
    if (/(?<![a-z])(?:TODO|FIXME)(?![a-z])|lorem ipsum/i.test(text)) {
      problems.push("placeholder text (TODO, FIXME or lorem ipsum) in a shipped file");
    }
  }
  return problems;
}

// Names that have no place in a shipped script, as code or as an exact string ("innerHTML" in
// el["innerHTML"]).
const BANNED = [
  [
    /^(innerHTML|outerHTML|srcdoc|insertAdjacentHTML|setHTMLUnsafe|parseHTMLUnsafe|DOMParser|XSLTProcessor|createContextualFragment)$/,
    "writes HTML from a string; build nodes instead",
  ],
  [
    /^(WebSocket|WebSocketStream|EventSource|sendBeacon|XMLHttpRequest|WebTransport|(?:webkit|moz|ms)?RTCPeerConnection|RTCIceGatherer|fetchLater|importScripts)$/,
    `opens a connection; the page's only requests are made with fetch in ${FETCH_FILE}`,
  ],
  [
    /^(localStorage|sessionStorage|(?:webkit|moz|ms)?[iI]ndexedDB|cookieStore|caches|serviceWorker|openDatabase|getDirectory|(?:webkit)?[rR]equestFileSystem|show(?:Save|Open)FilePicker|showDirectoryPicker)$/,
    "stores data in the browser; this page keeps nothing",
  ],
  [/^Reflect$/, "sets a value where no rule here sees it; use a plain assignment"],
];

/**
 * Rules for a shipped script.
 * @param {string} rel Path from the repo root.
 * @param {string} text
 * @param {(ref: string) => boolean} exists Whether a path relative to this file is a file.
 */
export function checkScript(rel, text, exists) {
  const problems = [];
  const { code, bare, strings: written, doubts } = readScript(text);
  const strings = [...new Set([...written, ...written.map(unescapeText)])];
  const names = new Set([...(bare.match(/[\w$]+/g) ?? []), ...strings]);
  problems.push(...doubts);
  if (bare.includes("\\")) problems.push("spells a name with an escape; write it plainly");

  for (const [pattern, message] of BANNED) {
    for (const name of names) if (pattern.test(name)) problems.push(`uses ${name}: ${message}`);
  }
  if (/\beval\s*\(|(?<![\w$])Function\s*\(|\bset(?:Timeout|Interval)\s*\(\s*["'`]/.test(bare)) {
    problems.push("runs code from a string, which the CSP forbids");
  }
  if (/\bdocument\s*\.\s*write(?:ln)?\b/.test(bare)) problems.push("uses document.write; build nodes instead");
  if (/\bdocument\s*\.\s*cookie\b/.test(bare)) problems.push("uses document.cookie; this page keeps nothing");
  if (/\bsetAttribute(?:NS)?\s*\(\s*(?:[^,;()]*,\s*)?["'`](?:style|on[a-z]+)["'`]\s*,/i.test(code)) {
    problems.push("sets a style or on... attribute, which the CSP blocks; use style.setProperty or addEventListener");
  }
  // A name put together from pieces: document["coo" + "kie"].
  if (/\b(?:document|window|globalThis|self|navigator|location)\s*(?:\?\.\s*)?\[/.test(bare)) {
    problems.push("looks up a browser feature by a name in brackets; write it with a dot so it can be read");
  }
  if (/<!--|^\s*-->/m.test(bare)) problems.push("has <!-- or --> outside a string, which some scripts read as a comment");
  if (/(?<![=!<>])=\s*(?:globalThis|window|self|document|navigator|location|navigation)\s*(?:[;,)}]|\n|$)|\bdefaultView\b/.test(bare)) {
    problems.push("gives a browser object a second name, which hides what is done with it; use it by its own");
  }
  if (/\bnavigator\s*(?:\?\s*)?\.\s*storage\b/.test(bare)) problems.push("uses navigator.storage; this page keeps nothing");
  if (names.has("createPolicy") && rel !== POLICY_FILE) problems.push(`makes a Trusted Types policy; only ${POLICY_FILE} may`);
  // Ways out of the page that no request rule sees.
  if (/\bnew\s+Image\b|\b(?:createElement|el)\s*\(\s*["'`](?:img|script|iframe|link|object|embed|form)["'`]/i.test(code)) {
    problems.push("makes an element that loads a file; put it in the page, where its address is checked");
  }
  if (
    /\blocation\s*(?:(?:\+|\|\||&&|\?\?)?=(?!=)|(?:\?\s*)?\.\s*(?:assign|replace)\b)|\bnavigation\s*(?:\?\s*)?\.\s*navigate\b/.test(bare) ||
    /\b(?:window|globalThis|self|top|parent)\s*(?:\?\s*)?\.\s*open\b|(?<![\w$.]|\bfunction\s+)open\s*(?:\?\.\s*)?\(/.test(bare) ||
    /\{[^{}]*\b(?:assign|replace)\b[^{}]*\}\s*=(?![=>])[^;\n]*\blocation\b/.test(bare)
  ) {
    problems.push("sends the reader to another address; use a link");
  }
  if (!LINKING_FILES.has(rel) && /\.\s*(?:href|src|action|host|hostname|protocol)\s*(?:\+|\|\||&&|\?\?)?=(?!=)|\bsetAttribute(?:NS)?\s*\(\s*(?:[^,;()]*,\s*)?["'`](?:href|src|action|xlink:href)["'`]|[{,]\s*["']?(?:href|src|action)["']?\s*:/i.test(code)) {
    problems.push("sets an address from a script; write the link in the page, or add the file to LINKING_FILES in scripts/check.mjs");
  }
  if (names.has("fetch") && rel !== FETCH_FILE) problems.push(`uses fetch; only ${FETCH_FILE} may make a request`);

  for (const value of strings) {
    if (/^\s*(?:https?|wss?):?\s*$/i.test(value)) problems.push(`has "${value}" on its own, the start of an address put together from parts`);
    if (/^\s*[\\/]{2}[^\\/\s]/.test(value)) problems.push(`has the address "${value}", which leaves out the scheme`);
    problems.push(...checkHosts(value, rel === FETCH_FILE ? FETCH_HOSTS : LINK_HOSTS));
  }

  // Positions come from `bare`, where a string cannot pose as code; the path itself from `code`.
  const quotedAt = (at) => code.slice(at + 1, bare.indexOf(bare[at], at + 1));
  const checkImport = (spec) => {
    if (!/^\.\.?\//.test(spec)) problems.push(`imports "${spec}"; only relative imports are allowed`);
    else if (!spec.includes("${") && !exists(spec.split(/[?#]/)[0])) problems.push(`imports "${spec}", which does not exist`);
  };
  for (const m of bare.matchAll(/(?<![\w$.])(?:import\s*(?:[\w$*{},\s]+?\bfrom\s*)?|export\s*[\w$*{},\s]+?\bfrom\s*)["']/g)) {
    checkImport(quotedAt(m.index + m[0].length - 1));
  }
  for (const m of bare.matchAll(/(?<![\w$.])import\s*\(\s*(.)/g)) {
    if (/["'`]/.test(m[1])) checkImport(quotedAt(m.index + m[0].length - 1));
    else problems.push("imports a path that is worked out while running; write it as a relative string");
  }
  for (const m of bare.matchAll(/\bnew\s+(?:Shared)?(?:Worker|URL)\s*\(\s*["']/g)) {
    const spec = quotedAt(m.index + m[0].length - 1);
    if (spec.startsWith(".") && !exists(spec)) problems.push(`refers to "${spec}", which does not exist`);
  }
  return problems;
}

/** Rules for a shipped stylesheet. */
export function checkStyle(rel, text, exists) {
  // Left to right, as a browser does, so that a comment mark inside a string or an address hides nothing.
  const piece = /\/\*[\s\S]*?(?:\*\/|$)|url\(\s*[^"'\s)][^)]*\)|"(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'/gi;
  const css = text.replace(piece, (m) => (m.startsWith("/*") ? blank(m) : m));
  const bare = text.replace(piece, (m) => (/^url/i.test(m) ? m : blank(m)));
  const problems = [];
  if (/["']/.test(bare)) problems.push("has a string that does not end on its line, or a quote inside url()");
  if (bare.includes("\\")) problems.push("spells a name with an escape; an escape belongs inside a string");
  if (/(?:image-set|(?<![\w-])src)\s*\(/i.test(bare)) problems.push("names a file outside url(), where no rule here reads it");
  if (/@import/i.test(bare)) problems.push("uses @import; link the stylesheet from the template instead");
  for (const m of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]*))\s*\)/gi)) {
    const ref = m[1] ?? m[2] ?? m[3];
    if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(ref)) problems.push(`url(${ref}) is not a relative path to a file on this site`);
    else if (!ref.startsWith("#") && !exists(ref.split(/[?#]/)[0])) problems.push(`url(${ref}) does not exist`);
  }
  return problems;
}

const ENTITIES = {
  colon: ":", sol: "/", bsol: "\\", commat: "@", period: ".", amp: "&", nbsp: " ", shy: "", Tab: "\t", NewLine: "\n",
  dollar: "$", euro: "€", pound: "£", yen: "¥", cent: "¢",
};
const ENTITY = new RegExp(`&(${Object.keys(ENTITIES).join("|")});`, "g");

/** Undoes the entities that could hide an address, a name or an amount. */
const decode = (text) =>
  text
    .replace(/&#x0*([0-9a-f]{1,6});?/gi, (_, n) => String.fromCodePoint(Math.min(parseInt(n, 16), 0x10ffff)))
    .replace(/&#0*([0-9]{1,7});?/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(ENTITY, (_, n) => ENTITIES[n]);

/** Undoes the numbered escapes in a script's string, such as the one for a euro sign. */
const unescapeText = (text) =>
  text.replace(/\\(?:u\{([0-9a-f]{1,6})\}|u([0-9a-f]{4})|x([0-9a-f]{2}))/gi, (_, a, b, c) =>
    String.fromCodePoint(Math.min(parseInt(a ?? b ?? c, 16), 0x10ffff)),
  );

/** The tags of a page with their attributes, whatever quotes they use. */
function readTags(html) {
  return [...html.matchAll(/<([a-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)].map((tag) => ({
    name: tag[1].toLowerCase(),
    attrs: [...tag[2].matchAll(/([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)].map((a) => [
      a[1].toLowerCase(),
      decode(a[2] ?? a[3] ?? a[4] ?? ""),
    ]),
  }));
}

// The one page outside site/: a report for the owner, never deployed. It may hold its own styles, in
// one plain <style>, and nothing that comes from outside, runs or sends.
const REPORT = "docs/night-shift.html";

// Everything a page may be made of. A browser reads each of these pieces as it looks. Anything else,
// such as "<!-->", "--!>", "<![CDATA[" or a "<" inside a comment or a value, is where a browser and a
// checker can disagree about what is markup, so it is refused.
const PIECES =
  /<!doctype html>|<!--\s(?:(?!--)[^<>])*-->|<\/[a-z][a-z0-9]*\s*>|<[a-z][a-z0-9]*(?:\s+[a-z][a-z0-9:-]*(?:="[^"<]*"|='[^'<]*')?)*\s*\/?>|[^<]+/iy;

/** The first place where the text stops being plain markup, as a list of one problem or none. */
function checkMarkup(html) {
  let at = 0;
  while (at < html.length) {
    PIECES.lastIndex = at;
    if (!PIECES.test(html)) {
      const line = html.slice(0, at).split("\n").length;
      return [`has markup a browser may read differently on line ${line}, at "${html.slice(at, at + 40).replace(/\s+/g, " ")}"; write a comment as <!-- words -->, quote every value, and write a bare < as &lt;`];
    }
    at = PIECES.lastIndex;
  }
  return [];
}

// The elements a page may use. Left out on purpose: the ones that load, send or embed, the ones whose
// inside is not read as markup (template, textarea, xmp, plaintext), and in a picture the ones that
// change a link or copy from another file (animate, set, use, image, foreignObject).
const ELEMENTS = new Set(
  (
    "html head title meta link script body header main footer nav section article aside div p span a h1 h2 h3 h4 h5 h6 " +
    "ul ol li dl dt dd table caption thead tbody tfoot tr th td colgroup col figure figcaption img details summary " +
    "button input label fieldset legend output canvas noscript em strong b i u s small sup sub code pre kbd samp var " +
    "abbr cite q blockquote dfn time mark del ins br hr wbr progress meter data bdi bdo " +
    "svg g path rect circle ellipse line polyline polygon text tspan defs lineargradient radialgradient stop"
  ).split(" "),
);

/** Attribute values that a browser reads as CSS, in a picture, may point only inside the page. */
const loadsFromValue = (value) => /url\(\s*["']?\s*(?!["'#\s])|image-set|\\/i.test(value);

/** Rules for a shipped page, and for the report. */
export function checkPage(rel, text, exists) {
  const problems = [];
  let html = text;
  if (rel === REPORT) {
    html = text.replace(/<style>([^<]*)<\/style>/, (_, css) => {
      problems.push(...checkStyle(rel, css, () => false));
      return "<!-- styles -->"; // still refused by checkMarkup where a value or a comment holds it
    });
    if (/[^\t\n\x20-\x7e]/.test(text)) problems.push("has a character outside plain ASCII");
    if (/<script\b/i.test(html)) problems.push("has a <script>; a report runs nothing");
    if (/\bmailto:/i.test(decode(html))) problems.push("has an address outside the page");
    if (!/<meta name="robots" content="noindex"\s*\/?>/i.test(html)) problems.push('must have <meta name="robots" content="noindex">');
  }
  problems.push(...checkMarkup(html));
  const fromRoot = rel === NOT_FOUND;
  const tags = readTags(html);
  const all = tags.flatMap((tag) => tag.attrs.map(([name, value]) => ({ tag, name, value })));
  const values = (...names) => all.filter((a) => names.includes(a.name)).map((a) => a.value);

  problems.push(...checkHosts(decode(html), rel === REPORT ? new Set() : LINK_HOSTS));
  if (tags.some((t) => t.name === "style")) problems.push("has a <style> block; the CSP allows only stylesheet files");
  if (tags.some((t) => t.name === "script" && !t.attrs.some(([name]) => name === "src"))) {
    problems.push("has an inline <script>; the CSP blocks it");
  }

  for (const { name } of tags) {
    if (!ELEMENTS.has(name)) problems.push(`has a <${name}>, which is not in ELEMENTS in scripts/check.mjs`);
  }
  for (const { tag, name, value } of all) {
    if (/^(?:ping|srcdoc|formaction|srcset|imagesrcset|background|attributionsrc|manifest)$/.test(name)) problems.push(`has ${name}="", an address no rule here reads`);
    if (loadsFromValue(value)) problems.push(`has ${name}="${value}", which can load a file`);
    if (name === "referrerpolicy" && value !== "no-referrer") problems.push("tells other sites where the reader came from");
    if (/^http:/i.test(value.trim()) && name === "href") problems.push(`links to "${value}" without https`);
    const referrer = tag.name === "meta" && name === "name" && value.trim().toLowerCase() === "referrer";
    if (referrer && !tag.attrs.some(([n, v]) => n === "content" && v === "no-referrer")) problems.push("tells other sites where the reader came from");
  }

  const ids = values("id");
  for (const id of new Set(ids)) {
    if (ids.filter((x) => x === id).length > 1) problems.push(`id "${id}" is used more than once`);
  }
  for (const { tag, name, value } of all) {
    if (name === "style") problems.push('has a style="" attribute; the CSP blocks it');
    if (/^on[a-z]+$/.test(name)) problems.push(`has an inline event handler (${name}); the CSP blocks it`);
    if (name === "target" && value.toLowerCase() === "_blank") {
      problems.push('opens a new tab with target="_blank"; let the reader choose');
    }
    if (name === "http-equiv") {
      problems.push("has http-equiv, which can send the reader to another address; use a link, or a header in site/_headers");
    }
    if (["for", "aria-labelledby", "aria-describedby", "aria-controls"].includes(name)) {
      for (const id of value.split(/\s+/)) {
        if (!ids.includes(id)) problems.push(`refers to id "${id}", which is not on the page`);
      }
    }
    if (!["href", "src", "xlink:href", "poster", "action"].includes(name)) continue;
    const ref = value.trim();
    if (ref.startsWith("#")) {
      if (ref.length > 1 && !ids.includes(ref.slice(1))) problems.push(`links to ${ref}, which is not on the page`);
    } else if (/^https?:/i.test(ref)) {
      const canonical = tag.name === "link" && tag.attrs.some(([n, v]) => n === "rel" && v === "canonical");
      if (tag.name !== "a" && !canonical) problems.push(`<${tag.name}> loads "${ref}" from another site`);
      if (canonical && ref !== SITE) problems.push(`says its address is "${ref}"; it is ${SITE}`);
    } else if (/^[a-z][a-z0-9+.-]*:/i.test(ref)) {
      if (!/^mailto:/i.test(ref)) problems.push(`"${ref}" is not a link this page may use`);
    } else if (fromRoot) {
      // Sent for any address, however deep, so a relative path would point somewhere else each time.
      if (!/^\/(?![\\/])/.test(ref)) problems.push(`"${ref}" is a relative path; this page is sent for any address, so start at the root`);
      else if (ref !== "/" && !exists(ref.slice(1).split(/[?#]/)[0])) problems.push(`"${ref}" does not exist`);
    } else if (/^[\\/]/.test(ref)) {
      problems.push(`"${ref}" is an absolute path; use a relative one so the page works from any folder`);
    } else if (!exists(ref.split(/[?#]/)[0])) problems.push(`"${ref}" does not exist`);
  }
  // What the page tells other sites about itself.
  for (const { name, attrs } of tags) {
    const { property, content = "" } = Object.fromEntries(attrs);
    if (name !== "meta") continue;
    if (property === "og:url" && content !== SITE) problems.push(`says its address is "${content}"; it is ${SITE}`);
    if (property === "og:image" && !(content.startsWith(SITE) && exists(content.slice(SITE.length)))) {
      problems.push(`has the og:image "${content}", which is not a file on this site`);
    }
  }
  // Every lab has its module.
  for (const lab of values("data-lab")) {
    if (!exists(`js/labs/${lab}.js`)) problems.push(`lab "${lab}" has no js/labs/${lab}.js`);
  }
  return problems;
}

/** Rules for site/_headers: the rules above, each once, and nothing else. */
export function checkHeaders(text) {
  const problems = [];
  const found = new Set();
  let scope = "";
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    if (!/^\s/.test(raw)) {
      scope = line;
      continue;
    }
    const at = line.indexOf(":");
    const name = line.slice(0, at);
    const key = `${scope} ${name}`;
    const wanted = Object.hasOwn(EXPECTED_HEADERS, scope) ? EXPECTED_HEADERS[scope][name] : undefined;
    if (at < 0 || line.slice(at + 1).trim() !== wanted) problems.push(`has a line that EXPECTED_HEADERS in scripts/check.mjs does not: "${line}" under ${scope}`);
    else if (found.has(key)) problems.push(`sets ${name} twice under ${scope}`);
    found.add(key);
  }
  for (const [path, rules] of Object.entries(EXPECTED_HEADERS)) {
    for (const name of Object.keys(rules)) if (!found.has(`${path} ${name}`)) problems.push(`must set ${name} under ${path}`);
  }
  return problems;
}

// Every kind of file the host may be given. Anything else is refused, because it would ship without
// a rule that reads it, or, like _worker.js and _redirects, would change what the host does.
const SHIPPED =
  /^site\/(?:(?:index|404)\.html|_headers|robots\.txt|sitemap\.xml|\.well-known\/security\.txt|favicon\.svg|[a-z0-9-]+\.png|css\/(?:labs\/)?[a-z0-9-]+\.css|js\/(?:(?:labs|lib|ui|workers)\/)?[a-z0-9-]+\.js|fonts\/(?:[a-z0-9-]+\.woff2|OFL-[A-Za-z]+\.txt))$/;
const SOURCE = /^src\/(?:template|chapters\/\d\d-[a-z-]+)\.html$/;
// Every file there may be outside site/ and src/. A list of what may exist, because the files that make
// an editor, an agent, a package manager or a host run something are too many to name: .claude/,
// .vscode/, .devcontainer.json, .npmrc, .envrc, functions/, a second package.json. Names that agents
// read as orders are refused in docs/ too, in any case.
const PLACES = new RegExp(
  `^(?:${[
    "\\.editorconfig|\\.gitignore|\\.nvmrc|LICENSE|package\\.json",
    "(?:BACKLOG|CLAUDE|CONTRIBUTING|DECISIONS|README)\\.md",
    "\\.github/(?:CODEOWNERS|dependabot\\.yml|workflows/ci\\.yml)",
    `docs/(?!(?:agents?|claude|gemini|copilot-instructions|skill)\\.md$)[a-z0-9-]+\\.md|${REPORT.replace(".", "\\.")}`,
    "scripts/[a-z0-9-]+\\.mjs",
    "tests/unit/[a-z0-9-]+\\.test\\.js",
    "tests/e2e/(?:run|[a-z0-9-]+\\.e2e)\\.mjs",
    "tests/e2e/out/[a-z0-9-]+\\.png", // what the browser tests write; not checked in
  ].join("|")})$`,
);
/** The folders at the top. Any other is reported by its name and not opened. */
const TOP = new Set([".github", "docs", "scripts", "site", "src", "tests"]);

/** Rules for where a file is and what it is called. */
export function checkPlace(rel, isLink = false) {
  const problems = [];
  if (isLink) problems.push("is a symbolic link; put the file itself here");
  if (/[^\x20-\x7e]/.test(rel)) problems.push("has a character outside plain ASCII in its name");
  if (inShipped(rel)) {
    if (!SHIPPED.test(rel) && !SOURCE.test(rel)) problems.push("is not a kind of file this site ships; see SHIPPED in scripts/check.mjs");
  } else if (!PLACES.test(rel)) {
    problems.push("is not a file this repo has a place for, and could run code or give orders; the owner has to add it to PLACES in scripts/check.mjs");
  }
  return problems;
}

/** Characters nobody can see, which can hide words from a reviewer or carry them to an agent. */
export function checkHidden(text) {
  const hit = /(?![\n\t])[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}\u115f\u1160\u3164\uffa0\u034f\u17b4\u17b5\u180b-\u180f\u2800\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/u.exec(text);
  if (!hit) return [];
  const line = text.slice(0, hit.index).split("\n").length;
  return [`has an invisible character (U+${hit[0].codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}) on line ${line}; write it as an escape`];
}

/** The commands package.json may hold, word for word. */
const EXPECTED_SCRIPTS = {
  build: "node scripts/build.mjs",
  serve: "node scripts/serve.mjs",
  test: 'node --test "tests/unit/*.test.js"',
  check: "node scripts/check.mjs",
  e2e: "node tests/e2e/run.mjs",
  ci: 'node scripts/build.mjs --check && node --test "tests/unit/*.test.js" && node scripts/check.mjs',
};
const PACKAGE_KEYS = new Set(["name", "version", "private", "type", "description", "engines", "scripts"]);

/** Rules for package.json: nothing to install, nothing that runs by itself, and the same commands. */
export function checkPackage(text) {
  const pkg = JSON.parse(text);
  const problems = Object.keys(pkg).filter((k) => !PACKAGE_KEYS.has(k)).map((k) => `has "${k}", which is not in PACKAGE_KEYS in scripts/check.mjs`);
  for (const name of new Set([...Object.keys(EXPECTED_SCRIPTS), ...Object.keys(pkg.scripts ?? {})])) {
    if (!Object.hasOwn(EXPECTED_SCRIPTS, name) || pkg.scripts?.[name] !== EXPECTED_SCRIPTS[name]) problems.push(`has a "${name}" script that EXPECTED_SCRIPTS in scripts/check.mjs does not`);
  }
  problems.push(...Object.keys(pkg).filter((k) => /dependencies|^(?:overrides|workspaces|bin)$/i.test(k)).map((k) => `has "${k}"; this project has no dependencies`));
  for (const name of Object.keys(pkg.scripts ?? {})) {
    if (/^(?:pre|post)|^(?:install|prepare|dependencies)$/.test(name)) problems.push(`has a "${name}" script, which runs without being asked`);
  }
  return problems;
}

/**
 * The files that make GitHub run something, and the two that search engines read, word for word. Changing one means changing it here in the
 * same commit, where a reviewer sees it. That includes Dependabot's own pull requests.
 */
export const EXPECTED_FILES = {
  ".github/workflows/ci.yml": `name: CI

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  check:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version-file: .nvmrc
      # No install step: the project has no dependencies.
      - name: Built page is up to date
        run: node scripts/build.mjs --check
      - name: Unit tests
        run: node --test "tests/unit/*.test.js"
      - name: Site checks
        run: node scripts/check.mjs
`,
  ".github/dependabot.yml": `# Keeps the pinned actions in workflows/ current. The project has no other dependencies.
version: 2
updates:
  - package-ecosystem: github-actions
    directory: /
    schedule:
      interval: monthly
`,
  "site/robots.txt": `User-agent: *
Allow: /

Sitemap: ${SITE}sitemap.xml
`,
  "site/sitemap.xml": `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${SITE}</loc>
  </url>
</urlset>
`,
};

/** Rules for a file in EXPECTED_FILES. `text` is undefined when it is missing. */
export function checkExpected(rel, text) {
  if (text === undefined) return ["is missing; see EXPECTED_FILES in scripts/check.mjs"];
  return text === EXPECTED_FILES[rel] ? [] : ["is not word for word what EXPECTED_FILES in scripts/check.mjs holds"];
}

/** Rules for a workflow: read only, pinned actions, nothing from a pull request in a shell. */
export function checkWorkflow(text) {
  const problems = [];
  const yaml = text.replace(/(^|\s)#.*$/gm, "$1");
  if (/\b(?:pull_request_target|workflow_run|issue_comment|issues|discussion|repository_dispatch)\b/.test(yaml)) problems.push("starts on an event that strangers control");
  if (!/^permissions:\n {2}contents: read$/m.test(yaml) || (yaml.match(/\bpermissions\b/g) ?? []).length !== 1) problems.push('must have one "permissions" block, with "contents: read" alone');
  if (/write-all|:\s*["']?write\b/.test(yaml)) problems.push("asks for write access");
  if (yaml.includes("${{")) problems.push("uses ${{ }}, which can put text from outside into a command");
  if (/\bsecrets\b/.test(yaml)) problems.push("uses secrets");
  for (const [, ref] of yaml.matchAll(/\buses["']?\s*:\s*["']?([^\s"',}]+)/g)) {
    if (!/^actions\/(?:checkout|setup-node)@[0-9a-f]{40}$/.test(ref)) problems.push(`uses ${ref}; name an allowed action by its full commit`);
  }
  return problems;
}

/** Rules for a picture made of markup. */
export function checkPicture(text) {
  const problems = checkMarkup(text);
  for (const { name, attrs } of readTags(text)) {
    if (!["svg", "g", "path", "rect"].includes(name)) problems.push(`has a <${name}>; a picture here is svg, g, path and rect`);
    for (const [key, value] of attrs) {
      if (/^on|href$|^src$|^style$/.test(key)) problems.push(`has ${key}="" on a <${name}>`);
      if (loadsFromValue(value)) problems.push(`has ${key}="${value}", which can load a file`);
    }
  }
  if (/<[!?]/.test(text)) problems.push("has a declaration or a comment");
  return problems;
}

const TEXT = new Set([".html", ".css", ".js", ".mjs", ".md", ".json", ".yml", ".txt", ".svg"]);
const isText = (file) => TEXT.has(path.extname(file)) || path.basename(file) === "_headers";

/**
 * Every file under root but Git's own and the .DS_Store files macOS leaves. Nothing inside site/ is
 * ever skipped. A folder that has no place here, or that holds packages, is given by its name alone.
 */
async function walk(root, dir = root) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full).split(path.sep).join("/");
    if (rel === ".git") continue;
    if (entry.isFile() && entry.name === ".DS_Store" && !rel.startsWith("site/")) continue;
    const closed = entry.name === "node_modules" || (dir === root && !TOP.has(entry.name));
    if (!entry.isDirectory()) out.push({ file: full, isLink: entry.isSymbolicLink() });
    else if (closed) out.push({ file: full, isFolder: true });
    else out.push(...(await walk(root, full)));
  }
  return out;
}

/** Checks a whole checkout. Returns one line per problem, each starting with the file's path. */
export async function checkRepo(root) {
  const problems = [];
  const add = (rel, found) => problems.push(...new Set(found.map((message) => `${rel}: ${message}`)));
  let headers = "";
  const seen = new Set();
  for (const { file, isLink, isFolder } of await walk(root)) {
    const rel = path.relative(root, file).split(path.sep).join("/") + (isFolder ? "/" : "");
    seen.add(rel);
    add(rel, checkPlace(rel, isLink));
    if (isLink || isFolder || /\.(?:woff2|png)$/.test(rel)) continue;
    const text = await readFile(file, "utf8");
    add(rel, checkHidden(text));
    if (Object.hasOwn(EXPECTED_FILES, rel)) add(rel, checkExpected(rel, text));
    if (rel === ".nvmrc" && !/^\d+\n?$/.test(text)) add(rel, ["must hold one version number"]);
    if (rel === "package.json") add(rel, checkPackage(text));
    if (rel.startsWith(".github/workflows/")) add(rel, checkWorkflow(text));
    if (rel.endsWith(".svg")) add(rel, checkPicture(text));
    if (!isText(file) || /^site\/fonts\/OFL-/.test(rel)) continue; // licence texts, verbatim
    const exists = (ref) => fileExists(path.resolve(path.dirname(file), ref));
    add(rel, checkWords(rel, text));
    if (rel === "site/_headers") headers = text;
    if (rel === REPORT) add(rel, checkPage(rel, text, exists));
    if (!rel.startsWith("site/")) continue;
    const ext = path.extname(file);
    if (ext === ".js" || ext === ".mjs") add(rel, checkScript(rel, text, exists));
    if (ext === ".css") add(rel, checkStyle(rel, text, exists));
    if (ext === ".html") add(rel, checkPage(rel, text, exists));
  }
  for (const rel of Object.keys(EXPECTED_FILES)) if (!seen.has(rel)) add(rel, checkExpected(rel));
  add("site/_headers", checkHeaders(headers));
  if (!fileExists(path.join(root, NOT_FOUND))) {
    add(NOT_FOUND, ["is missing; without it the host sends index.html for every unknown address"]);
  }
  return problems;
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && realpathSync(process.argv[1]) === self) {
  const problems = await checkRepo(path.resolve(path.dirname(self), ".."));
  if (problems.length) {
    console.error(problems.join("\n"));
    console.error(`\n${problems.length} problem${problems.length === 1 ? "" : "s"}.`);
    process.exit(1);
  }
  console.log("Site checks passed.");
}
