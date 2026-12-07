import assert from "node:assert/strict";
import test from "node:test";

import { createAcpServer } from "../src/acp-server.mjs";

function harness(overrides = {}) {
  const notifications = [];
  const backend = {
    created: [],
    prompts: [],
    async createSession({ cwd }) {
      this.created.push(cwd);
      return "thread-1";
    },
    async prompt({ text, onText }) {
      this.prompts.push(text);
      onText("working: ");
      onText("done");
      return overrides.stopReason ? { stopReason: overrides.stopReason } : { stopReason: "end_turn" };
    },
    async cancel() {},
  };
  const server = createAcpServer({
    backend,
    version: "test",
    notify: (message) => notifications.push(message),
  });
  return { server, backend, notifications };
}

test("initialize advertises ACP v1 and embedded context", async () => {
  const { server } = harness();
  const reply = await server.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  assert.equal(reply.result.protocolVersion, 1);
  assert.equal(reply.result.agentCapabilities.promptCapabilities.embeddedContext, true);
  assert.equal(reply.result.agentInfo.name, "Freebuff");
});

test("session/new opens one Freebuff thread per session", async () => {
  const { server, backend } = harness();
  const reply = await server.handle({
    jsonrpc: "2.0",
    id: 2,
    method: "session/new",
    params: { cwd: "/tmp/project", mcpServers: [] },
  });
  assert.equal(typeof reply.result.sessionId, "string");
  assert.deepEqual(backend.created, ["/tmp/project"]);
});

test("session/prompt streams assistant text as session updates", async () => {
  const { server, backend, notifications } = harness();
  const opened = await server.handle({ jsonrpc: "2.0", id: 3, method: "session/new", params: { cwd: "/tmp" } });
  const sessionId = opened.result.sessionId;

  const reply = await server.handle({
    jsonrpc: "2.0",
    id: 4,
    method: "session/prompt",
    params: { sessionId, prompt: [{ type: "text", text: "fix the test" }] },
  });

  assert.equal(reply.result.stopReason, "end_turn");
  assert.deepEqual(backend.prompts, ["fix the test"]);
  assert.deepEqual(
    notifications.map((message) => message.params.update.content.text),
    ["working: ", "done"],
  );
  assert.equal(notifications[0].method, "session/update");
  assert.equal(notifications[0].params.sessionId, sessionId);
});

test("prompt text carries resource links and embedded resources", async () => {
  const { server, backend } = harness();
  const opened = await server.handle({ jsonrpc: "2.0", id: 5, method: "session/new", params: {} });
  await server.handle({
    jsonrpc: "2.0",
    id: 6,
    method: "session/prompt",
    params: {
      sessionId: opened.result.sessionId,
      prompt: [
        { type: "text", text: "read these" },
        { type: "resource_link", uri: "file:///a.ts", name: "a.ts" },
        { type: "resource", resource: { uri: "file:///b.ts", text: "export {}" } },
      ],
    },
  });
  assert.match(backend.prompts[0], /read these/);
  assert.match(backend.prompts[0], /@file:\/\/\/a\.ts \(a\.ts\)/);
  assert.match(backend.prompts[0], /file:\/\/\/b\.ts\nexport \{\}/);
});

test("an empty prompt is refused instead of starting a turn", async () => {
  const { server, backend } = harness();
  const opened = await server.handle({ jsonrpc: "2.0", id: 7, method: "session/new", params: {} });
  const reply = await server.handle({
    jsonrpc: "2.0",
    id: 8,
    method: "session/prompt",
    params: { sessionId: opened.result.sessionId, prompt: [] },
  });
  assert.equal(reply.error.code, -32602);
  assert.equal(backend.prompts.length, 0);
});

test("an unknown session id is reported, not silently created", async () => {
  const { server } = harness();
  const reply = await server.handle({
    jsonrpc: "2.0",
    id: 9,
    method: "session/prompt",
    params: { sessionId: "missing", prompt: [{ type: "text", text: "hi" }] },
  });
  assert.equal(reply.error.code, -32602);
});

test("cancellation reaches the backend and returns a cancelled stop reason", async () => {
  const notifications = [];
  let stopped = null;
  const backend = {
    async createSession() {
      return "thread-2";
    },
    async prompt({ signal, onText }) {
      onText("started");
      await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
      return { stopReason: "cancelled" };
    },
    async cancel(threadId) {
      stopped = threadId;
    },
  };
  const server = createAcpServer({ backend, notify: (message) => notifications.push(message) });
  const opened = await server.handle({ jsonrpc: "2.0", id: 10, method: "session/new", params: {} });
  const sessionId = opened.result.sessionId;
  const pending = server.handle({
    jsonrpc: "2.0",
    id: 11,
    method: "session/prompt",
    params: { sessionId, prompt: [{ type: "text", text: "long task" }] },
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  await server.handle({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId } });
  const reply = await pending;
  assert.equal(reply.result.stopReason, "cancelled");
  assert.equal(stopped, "thread-2");
});
