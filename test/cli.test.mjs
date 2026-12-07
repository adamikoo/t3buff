import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { FreebuffCli } from "../src/cli-client.mjs";

const fakeCli = fileURLToPath(new URL("./fake-cli.mjs", import.meta.url));

async function harness() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "freebuff-acp-"));
  const cwd = path.join(root, "project");
  await fs.mkdir(cwd, { recursive: true });
  const env = { ...process.env, FREEBUFF_CONFIG_DIR: path.join(root, "config") };
  const cli = new FreebuffCli({
    cwd,
    env,
    command: process.execPath,
    prefixArgs: [fakeCli],
  });
  return { root, cwd, cli };
}

test("the CLI is started for a session and its chat directory is found", async () => {
  const { cli } = await harness();
  try {
    await cli.ensureStarted();
    assert.equal(cli.running, true);
    assert.ok(cli.chatDir, "expected a chat directory");
    assert.match(cli.visibleText(), /Enter a coding task/u);
  } finally {
    await cli.dispose();
  }
});

test("a prompt is streamed from the saved conversation and completes", async () => {
  const { cli } = await harness();
  try {
    await cli.ensureStarted();
    const chunks = [];
    const result = await cli.prompt({ text: "hi there", onText: (chunk) => chunks.push(chunk) });
    assert.equal(result.stopReason, "end_turn");
    assert.equal(chunks.join(""), "Hello from Freebuff");
    assert.deepEqual(cli.hours, { remaining: 2, limit: 5 });
  } finally {
    await cli.dispose();
  }
});

test("a multi-line prompt stays one message", async () => {
  const { cli } = await harness();
  try {
    await cli.ensureStarted();
    const chunks = [];
    await cli.prompt({ text: "line one\nline two", onText: (chunk) => chunks.push(chunk) });
    assert.equal(chunks.join(""), "Hello from Freebuff");
    const raw = JSON.parse(await fs.readFile(path.join(cli.chatDir, "chat-messages.json"), "utf8"));
    assert.equal(raw.find((message) => message.variant === "user").content, "line one\nline two");
  } finally {
    await cli.dispose();
  }
});

test("models are read from the CLI's own picker", async () => {
  const { cli } = await harness();
  try {
    await cli.ensureStarted();
    const rows = await cli.listRows("/model");
    assert.ok(rows.some((row) => row.includes("DeepSeek V4.1 Flash Fast")));
    assert.ok(rows.some((row) => row.includes("Muse Spark 1.3")));
    const selected = await cli.selectModel("Muse Spark 1.3");
    assert.equal(selected.ok, true);
  } finally {
    await cli.dispose();
  }
});

test("dispose stops the child process", async () => {
  const { cli } = await harness();
  await cli.ensureStarted();
  await cli.dispose();
  assert.equal(cli.running, false);
});
