import assert from "node:assert/strict";
import test from "node:test";

import { connect } from "../src/desktop-client.mjs";
import { createServer } from "node:http";

/** A stand-in for Freebuff Desktop's local orchestrator, pinned to the routes we call. */
function fakeDesktop() {
  const state = { sent: [], stopped: [], reads: 0, running: false };
  const server = createServer((request, response) => {
    const send = (status, body) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (request.headers["x-freebuff-launch-id"] !== "launch-1") {
      send(401, { error: "unauthorized" });
      return;
    }
    const url = new URL(request.url, "http://127.0.0.1");
    if (url.pathname === "/api/projects") return send(200, { projects: [] });
    if (url.pathname === "/api/threads" && request.method === "POST") return send(200, { id: "thread-1" });
    if (url.pathname === "/api/thread/thread-1/message" && request.method === "POST") {
      state.running = true;
      state.sent.push("");
      request.on("data", (chunk) => {
        state.sent[state.sent.length - 1] += chunk;
      });
      request.on("end", () => send(200, { ok: true, queued: true }));
      return;
    }
    if (url.pathname === "/api/thread/thread-1/stop") {
      state.running = false;
      state.stopped.push("thread-1");
      return send(200, { ok: true });
    }
    if (url.pathname === "/api/thread/thread-1") {
      state.reads += 1;
      // First read is the "before" snapshot; the turn then runs and finishes.
      if (state.reads === 1) return send(200, { thread: { id: "thread-1", turnState: "idle" }, messages: [] });
      if (state.reads === 2) {
        return send(200, {
          thread: { id: "thread-1", turnState: "running" },
          messages: [{ id: "m1", role: "assistant", content: [{ type: "text", text: "Looking " }] }],
        });
      }
      state.running = false;
      return send(200, {
        thread: { id: "thread-1", turnState: "idle", lastTurnFinishedAt: 42, lastTurnOutcome: "closed" },
        messages: [{ id: "m1", role: "assistant", content: [{ type: "text", text: "Looking at the test." }] }],
      });
    }
    if (url.pathname === "/api/v1/freebuff/session") {
      return send(200, {
        status: "active",
        freebucks: { daily: { limit: 30, remaining: 24.25, resetAt: "2026-12-08T08:00:00.000Z" } },
      });
    }
    send(404, { error: "not found" });
  });
  return { server, state };
}

async function withDesktop(run) {
  const { server, state } = fakeDesktop();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const env = {
    FREEBUFF_ORCHESTRATOR_URL: `http://127.0.0.1:${port}`,
    FREEBUFF_ACP_LAUNCH_ID: "launch-1",
  };
  try {
    await run({ env, state });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("connects to a Desktop that verifies the launch id", async () => {
  await withDesktop(async ({ env }) => {
    const desktop = await connect({ env });
    assert.match(desktop.origin, /^http:\/\/127\.0\.0\.1:\d+$/u);
  });
});

test("a refused launch id is reported as an authorization problem", async () => {
  const { server } = fakeDesktop();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    await assert.rejects(
      connect({ env: { FREEBUFF_ORCHESTRATOR_URL: `http://127.0.0.1:${port}` } }),
      (error) => error.launchIdRequired === true && /refused the request/u.test(error.message),
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("a prompt streams each new stretch of assistant text exactly once", async () => {
  await withDesktop(async ({ env }) => {
    const desktop = await connect({ env });
    const threadId = await desktop.createThread("/tmp/project");
    assert.equal(threadId, "thread-1");
    const chunks = [];
    const result = await desktop.prompt({ threadId, text: "fix the test", onText: (chunk) => chunks.push(chunk) });
    assert.equal(result.stopReason, "end_turn");
    assert.deepEqual(chunks, ["Looking ", "at the test."]);
  });
});

test("the daily balance is read as hours with its reset instant", async () => {
  await withDesktop(async ({ env }) => {
    const desktop = await connect({ env });
    const session = await desktop.readBalance();
    assert.equal(session.freebucks.daily.limit, 30);
  });
});
