import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, symlinkSync, lstatSync } from "node:fs";
import { join, sep } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { createServer } from "../../src/cli/server/server.js";
import { normalizeStaticPath, resolveSafePath, STATIC_REJECT_REASONS } from "../../src/cli/server/static.js";

function makeDocumentRoot() {
  const root = mkdtempSync(join(tmpdir(), "code-atlas-static-"));
  writeFileSync(join(root, "index.html"), "<html></html>");
  writeFileSync(join(root, "app.js"), "console.log(1);");
  writeFileSync(join(root, "data.json"), JSON.stringify({ ok: true }));
  return root;
}

async function startServer(report, staticRoot) {
  const { request } = await import("node:http");
  const server = createServer({ report, staticRoot });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "number" ? address : address.port;

  async function requestPromise(path) {
    return new Promise((resolve, reject) => {
      const req = request(
        { hostname: "127.0.0.1", port, path, method: "GET" },
        (res) => {
          let data = "";
          res.on("data", (chunk) => (data += chunk));
          res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
        },
      );
      req.on("error", reject);
      req.end();
    });
  }

  async function stop() {
    await new Promise((resolve) => server.close(resolve));
  }

  return { port, request: requestPromise, stop };
}

test("normalizeStaticPath rejects null bytes", () => {
  const result = normalizeStaticPath("/index\u0000.html");
  assert.equal(result.reject, STATIC_REJECT_REASONS.NULL_BYTE);
});

test("normalizeStaticPath rejects path traversal via .. segments", () => {
  const result = normalizeStaticPath("/../package.json");
  assert.equal(result.reject, STATIC_REJECT_REASONS.PATH_TRAVERSAL);
  const result2 = normalizeStaticPath("/assets/../../secret");
  assert.equal(result2.reject, STATIC_REJECT_REASONS.PATH_TRAVERSAL);
});

test("normalizeStaticPath normalizes and serves index at root", () => {
  assert.deepEqual(normalizeStaticPath("/"), { path: "index.html" });
  assert.deepEqual(normalizeStaticPath("/app.js"), { path: "app.js" });
});

test("resolveSafePath rejects targets outside the document root", async () => {
  const root = makeDocumentRoot();
  try {
    const outside = join(tmpdir(), "code-atlas-escape.txt");
    writeFileSync(outside, "secret");
    const result = await resolveSafePath(root, "../code-atlas-escape.txt");
    assert.equal(result.reject, STATIC_REJECT_REASONS.PATH_TRAVERSAL);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveSafePath rejects symlink escapes outside the document root", async () => {
  const root = makeDocumentRoot();
  const link = join(root, "escape-link");
  const target = join(tmpdir(), "code-atlas-symlink-target.txt");
  writeFileSync(target, "secret");
  try {
    // Symbolic links cannot be created without privileges on some platforms
    // (for example, Windows without Developer Mode). Skip rather than fail.
    let linked = false;
    try {
      symlinkSync(target, link);
      linked = true;
    } catch {
      linked = false;
    }
    if (!linked) {
      assert.ok(true, "symlinks not supported on this platform; skipping");
      return;
    }
    const stat = lstatSync(link);
    assert.ok(stat.isSymbolicLink());
    const result = await resolveSafePath(root, "escape-link");
    assert.equal(result.reject, STATIC_REJECT_REASONS.SYMLINK_ESCAPE);
  } finally {
    rmSync(root, { recursive: true, force: true });
    try { rmSync(target, { force: true }); } catch {}
  }
});

test("resolveSafePath serves files inside the document root", async () => {
  const root = makeDocumentRoot();
  try {
    const result = await resolveSafePath(root, "app.js");
    assert.ok(result.path);
    assert.ok(result.path.startsWith(root + sep) || result.path === root);
    assert.ok(result.path.endsWith("app.js"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the HTTP server neutralizes path traversal and never leaks the document root", async () => {
  const root = makeDocumentRoot();
  const { port, request, stop } = await startServer({}, root);
  try {
    // The URL object resolves `..` segments, and normalizeStaticPath rejects
    // any that survive, so a traversal request resolves to a safe 404 rather
    // than escaping the document root.
    const response = await request("/../package.json");
    assert.equal(response.status, 404);
    const body = JSON.parse(response.body);
    assert.ok(!body.error.message.includes(root));
  } finally {
    await stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test("the HTTP server returns a stable 404 for a missing static asset without leaking the document root", async () => {
  const root = makeDocumentRoot();
  const { port, request, stop } = await startServer({}, root);
  try {
    const response = await request("/nonexistent-xyz.js");
    assert.equal(response.status, 404);
    const body = JSON.parse(response.body);
    assert.equal(body.error.code, "API_NOT_FOUND");
    assert.ok(!body.error.message.includes(root));
  } finally {
    await stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test("the HTTP server serves a real static asset with the correct MIME type", async () => {
  const root = makeDocumentRoot();
  const { port, request, stop } = await startServer({}, root);
  try {
    const response = await request("/app.js");
    assert.equal(response.status, 200);
    assert.equal(response.body, "console.log(1);");
    assert.match(response.headers["content-type"], /application\/javascript/);
  } finally {
    await stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test("static error messages do not leak absolute document root paths", async () => {
  const root = makeDocumentRoot();
  const { port, request, stop } = await startServer({}, root);
  try {
    const response = await request("/../../../etc/passwd");
    assert.equal(response.status, 404);
    const body = JSON.parse(response.body);
    assert.ok(!body.error.message.includes(root));
    assert.ok(!body.error.message.includes(sep === "\\" ? "C:\\" : "/tmp"));
  } finally {
    await stop();
    rmSync(root, { recursive: true, force: true });
  }
});
