// A small static server for site/, for local work and the browser tests. It sends the same
// security headers as site/_headers, so a Content-Security-Policy mistake shows up locally.
// Two headers only make sense on the real host and are left out here: HSTS, and the CSP
// directive that upgrades http to https.
//
//   node scripts/serve.mjs [port]     default port 4173
import { createServer } from "node:http";
import { readFile, realpath, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "site");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

/** Reads the `/*` block of a Cloudflare Pages _headers file. */
export async function readHeaders(file = path.join(root, "_headers")) {
  const text = await readFile(file, "utf8").catch(() => "");
  const headers = {};
  let inAll = false;
  for (const raw of text.split("\n")) {
    if (raw.trim().startsWith("#") || raw.trim() === "") continue;
    if (!/^\s/.test(raw)) {
      inAll = raw.trim() === "/*";
      continue;
    }
    if (!inAll) continue;
    const i = raw.indexOf(":");
    if (i < 0) continue;
    headers[raw.slice(0, i).trim()] = raw.slice(i + 1).trim();
  }
  delete headers["Strict-Transport-Security"];
  if (headers["Content-Security-Policy"]) {
    headers["Content-Security-Policy"] = headers["Content-Security-Policy"]
      .split(";")
      .map((d) => d.trim())
      .filter((d) => d && d !== "upgrade-insecure-requests")
      .join("; ");
  }
  return headers;
}

export async function startServer(port = 4173, dir = root) {
  const headers = await readHeaders(path.join(dir, "_headers"));
  const home = await realpath(dir);
  /** A file's bytes. Symbolic links are followed first, so one cannot lead out of the folder. */
  const readInside = async (rel) => {
    const file = await realpath(path.join(home, rel));
    if (!file.startsWith(home + path.sep)) throw new Error("outside root");
    if (!(await stat(file)).isFile()) throw new Error("not a file");
    return readFile(file);
  };
  const server = createServer(async (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { ...headers, Allow: "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" });
      res.end("Only GET and HEAD.");
      return;
    }
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      let rel = decodeURIComponent(url.pathname);
      if (rel.endsWith("/")) rel += "index.html";
      const body = await readInside(rel);
      res.writeHead(200, {
        ...headers,
        "Content-Type": TYPES[path.extname(rel)] ?? "application/octet-stream",
        "Cache-Control": "no-store",
      });
      res.end(body);
    } catch {
      // As on the real host: the site's own page for an address that is not a file.
      const page = await readInside("404.html").catch(() => "Not found");
      res.writeHead(404, { ...headers, "Content-Type": "text/html; charset=utf-8" });
      res.end(page);
    }
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? 4173);
  await startServer(port);
  console.log(`Serving site/ at http://127.0.0.1:${port}/`);
}
