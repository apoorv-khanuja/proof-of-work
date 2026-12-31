import test from "node:test";
import assert from "node:assert/strict";
import { cp, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { request, validateHeaderName, validateHeaderValue } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EXPECTED_HEADERS } from "../../scripts/check.mjs";
import { readHeaders, startServer } from "../../scripts/serve.mjs";

test("readHeaders reads the /* block and skips comments, indented ones too", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "headers-"));
  try {
    const file = path.join(dir, "_headers");
    await writeFile(
      file,
      [
        "# top: note",
        "/*",
        "  # note: this is not a header",
        "\t#note: nor this",
        "  X-One: 1",
        "  Content-Security-Policy: default-src 'none'; img-src 'self'; upgrade-insecure-requests",
        "  Strict-Transport-Security: max-age=1",
        "",
        "/fonts/*",
        "  Cache-Control: public",
      ].join("\n"),
    );
    assert.deepEqual(await readHeaders(file), {
      "X-One": "1",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'",
    });
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("the site's own headers are ones Node will send", async () => {
  const headers = await readHeaders();
  assert.ok(headers["Content-Security-Policy"]);
  for (const [name, value] of Object.entries(headers)) {
    validateHeaderName(name);
    validateHeaderValue(name, value);
  }
});

test("an unknown address gets the site's own page, as a 404, with the same headers", async () => {
  const server = await startServer(0);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/no/such/page`);
    assert.equal(response.status, 404);
    assert.match(response.headers.get("content-security-policy"), /default-src 'none'/);
    assert.match(await response.text(), /There is no page here/);
  } finally {
    server.close();
  }
});

test("a missing file gives no headers", async () => {
  assert.deepEqual(await readHeaders("/no/such/_headers"), {});
});

/** The status, headers and body of one answer. Unlike fetch, this sends the path as written. */
const ask = (server, path, method = "GET") =>
  new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port: server.address().port, path, method, agent: false }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (text) => (body += text));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    })
      .on("error", reject)
      .end();
  });

test("every answer carries the headers the site ships, but the two only the real host can use", async () => {
  const server = await startServer(0);
  try {
    assert.equal(server.address().address, "127.0.0.1");
    const wanted = { ...EXPECTED_HEADERS["/*"] };
    delete wanted["Strict-Transport-Security"];
    wanted["Content-Security-Policy"] = wanted["Content-Security-Policy"].replace("; upgrade-insecure-requests", "");
    for (const [path, method] of [["/"], ["/js/workers/miner.js"], ["/no/such/page"], ["/", "HEAD"], ["/", "POST"]]) {
      const { headers } = await ask(server, path, method);
      for (const [name, value] of Object.entries(wanted)) assert.equal(headers[name.toLowerCase()], value, `${path} ${name}`);
    }
  } finally {
    server.close();
  }
});

test("only GET and HEAD are answered", async () => {
  const server = await startServer(0);
  try {
    assert.equal((await ask(server, "/", "GET")).status, 200);
    const head = await ask(server, "/", "HEAD");
    assert.deepEqual([head.status, head.body], [200, ""]);
    for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS", "TRACE"]) {
      const { status, headers } = await ask(server, "/", method);
      assert.deepEqual([status, headers.allow], [405, "GET, HEAD"], method);
    }
  } finally {
    server.close();
  }
});

test("nothing outside the folder is served, through a path or a symbolic link", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "serve-"));
  const site = path.join(dir, "site");
  await cp(fileURLToPath(new URL("../../site", import.meta.url)), site, { recursive: true });
  await writeFile(path.join(dir, "secret.txt"), "outside");
  await symlink(path.join(dir, "secret.txt"), path.join(site, "link.txt"));
  await symlink(dir, path.join(site, "up"));
  await symlink("robots.txt", path.join(site, "inside.txt"));
  const server = await startServer(0, site);
  try {
    for (const target of ["/link.txt", "/up/secret.txt", "/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt", "/%00"]) {
      const { status, body } = await ask(server, target);
      assert.equal(status, 404, target);
      assert.match(body, /There is no page here/, target);
    }
    assert.equal((await ask(server, "/inside.txt")).status, 200);
    // The page for unknown addresses goes through the same check.
    await rm(path.join(site, "404.html"));
    await symlink(path.join(dir, "secret.txt"), path.join(site, "404.html"));
    assert.equal((await ask(server, "/no/such/page")).body, "Not found");
  } finally {
    server.close();
    await rm(dir, { recursive: true });
  }
});
