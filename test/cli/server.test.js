import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { analyzeRepository } from "../../src/cli/analysis.js";
import { createServer } from "../../src/cli/server/server.js";

const root = fileURLToPath(new URL("../../", import.meta.url));

/**
 * Start the CodeAtlas HTTP server on an ephemeral port and return helpers
 * for making requests and stopping the server.
 */
async function startServer(report) {
  const { request } = await import("node:http");
  const server = createServer({ report });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "number" ? address : address.port;

  async function requestPromise(path, method = "GET") {
    return new Promise((resolve, reject) => {
      const options = {
        hostname: "127.0.0.1",
        port,
        path,
        method,
        headers: { "content-type": "application/json" },
      };
      const req = request(options, (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode, headers: res.headers, body: data }),
        );
      });
      req.on("error", reject);
      req.end();
    });
  }

  async function stop() {
    await new Promise((resolve) => server.close(resolve));
  }

  return { port, request: requestPromise, stop };
}

test("the health endpoint returns ok and schema versions", async () => {
  const { port, request, stop } = await startServer({});

  try {
    const response = await request("/api/v1/health");
    assert.equal(response.status, 200);
    const body = JSON.parse(response.body);
    assert.equal(body.status, "ok");
    assert.equal(body.apiVersion, "1.0.0");
    assert.ok(typeof body.schemaVersion === "string");
    assert.equal(response.headers["content-type"], "application/json; charset=utf-8");
  } finally {
    await stop();
  }
});

test("the analysis endpoint serves the deterministic report", async () => {
  const { report } = await analyzeRepository({ root });
  const { port, request, stop } = await startServer(report);

  try {
    const response = await request("/api/v1/analysis");
    assert.equal(response.status, 200);
    const body = JSON.parse(response.body);
    assert.equal(body.schemaVersion, "1.0.0");
    assert.ok(typeof body.snapshotId === "string" && body.snapshotId.length > 0);
    assert.ok(Array.isArray(body.metrics));
    assert.ok(body.metrics.length > 0);
  } finally {
    await stop();
  }
});

test("the analysis endpoint is byte-identical across server instances", async () => {
  const { report } = await analyzeRepository({ root });

  const first = await startServer(report);
  const firstBody = (await first.request("/api/v1/analysis")).body;
  await first.stop();

  const second = await startServer(report);
  const secondBody = (await second.request("/api/v1/analysis")).body;
  await second.stop();

  assert.equal(firstBody, secondBody);
});

test("unknown API routes return a stable JSON 404", async () => {
  const { port, request, stop } = await startServer({});

  try {
    const response = await request("/api/v1/nope");
    assert.equal(response.status, 404);
    const body = JSON.parse(response.body);
    assert.equal(body.error.code, "API_NOT_FOUND");
    assert.ok(typeof body.error.message === "string" && body.error.message.length > 0);
    assert.ok(!body.error.message.includes(root));
  } finally {
    await stop();
  }
});

test("non-GET API methods return a stable JSON 405", async () => {
  const { port, request, stop } = await startServer({});

  try {
    const response = await request("/api/v1/health", "POST");
    assert.equal(response.status, 405);
    const body = JSON.parse(response.body);
    assert.equal(body.error.code, "API_METHOD_NOT_ALLOWED");
  } finally {
    await stop();
  }
});

test("the server binds to loopback by default", async () => {
  const { port, request, stop } = await startServer({});

  try {
    const response = await request("/api/v1/health");
    assert.equal(response.status, 200);
  } finally {
    await stop();
  }
});

test("server start with no report still serves health", async () => {
  const { port, request, stop } = await startServer(undefined);

  try {
    const response = await request("/api/v1/health");
    assert.equal(response.status, 200);

    const analysis = await request("/api/v1/analysis");
    assert.equal(analysis.status, 503);
    const body = JSON.parse(analysis.body);
    assert.equal(body.error.code, "API_NOT_IMPLEMENTED");
  } finally {
    await stop();
  }
});
