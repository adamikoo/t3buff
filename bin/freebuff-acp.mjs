import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import readline from "node:readline";

import { createAcpServer } from "../src/acp-server.mjs";
import { connect, FreebuffUnavailableError } from "../src/desktop-client.mjs";
import { findDesktopCandidates } from "../src/discovery.mjs";
import { FreebuffCli, findCli, FreebuffCliError } from "../src/cli-client.mjs";
import {
  FREEBUFF_MODES,
  FREEBUFF_MODELS,
  DEFAULT_MODE_ID,
  DEFAULT_MODEL_ID,
  modeState,
  modelState,
  pickerLabelForModel,
  REASONING_BY_MODE,
} from "../src/catalog.mjs";
import { readDailyHours, toQuotaResponse } from "../src/usage.mjs";

const VERSION = "0.3.0";
const args = process.argv.slice(2);
const log = (message) => process.stderr.write(`[freebuff-acp] ${message}\n`);
const cacheFile = () => path.join(os.homedir(), ".t3", "freebuff-hours.json");

/** The hours the CLI last reported, kept so a later read has a recent value. */
let latestHours = null;

async function rememberHours(hours) {
  latestHours = hours;
  try {
    await fs.mkdir(path.dirname(cacheFile()), { recursive: true });
    await fs.writeFile(cacheFile(), `${JSON.stringify({ ...hours, checkedAt: new Date().toISOString() })}\n`);
  } catch {
    // The cache is a convenience; a read-only home must not break a turn.
  }
}

async function cachedHours() {
  if (latestHours) return latestHours;
  try {
    const raw = JSON.parse(await fs.readFile(cacheFile(), "utf8"));
    if (Number.isFinite(raw?.remaining) && Number.isFinite(raw?.limit)) {
      return { remaining: raw.remaining, limit: raw.limit };
    }
  } catch {
    // No previous reading.
  }
  return null;
}

if (args.includes("--help") || args.includes("-h")) {
  process.stdout.write(
    [
      "freebuff-acp — drive Freebuff from any ACP client",
      "",
      "  freebuff-acp                 ACP v1 server on stdin/stdout",
      "  freebuff-acp --doctor        report what the bridge can reach",
      "  freebuff-acp --serve-usage   HTTP quota source with Freebuff's daily hours",
      "",
      "Backend:",
      "  FREEBUFF_ACP_BACKEND         cli | desktop | auto (default: auto)",
      "",
      "Environment:",
      "  FREEBUFF_CLI_PATH            the Freebuff CLI (default: the downloaded one)",
      "  FREEBUFF_CONFIG_DIR          its config directory (default ~/.config/manicode)",
      "  FREEBUFF_ORCHESTRATOR_URL    Freebuff Desktop origin (default: discovery)",
      "  FREEBUFF_ACP_LAUNCH_ID       launch id the Desktop asks for",
      "  FREEBUFF_ACP_USAGE_PORT      port for --serve-usage (default 8791)",
      "",
    ].join("\n"),
  );
  process.exit(0);
}

if (args.includes("--doctor")) {
  const backend = process.env.FREEBUFF_ACP_BACKEND ?? "auto";
  const cli = await findCli();
  const report = { backend, cli };
  try {
    const cliSession = new FreebuffCli({ cwd: process.cwd(), log });
    await cliSession.ensureStarted();
    report.cliReady = true;
    report.cliFooter = cliSession.footer;
    report.cliHours = cliSession.hours;
    report.cliModels = await cliSession.listRows("/model");
    await cliSession.dispose();
  } catch (error) {
    report.cliReady = false;
    report.cliError = error instanceof Error ? error.message : String(error);
  }
  try {
    const desktop = await connect({ log });
    report.desktop = desktop.origin;
    report.desktopBalance = readDailyHours(await desktop.readBalance());
  } catch (error) {
    report.desktop = error instanceof Error ? error.message : String(error);
  }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exit(report.cliReady || typeof report.desktop === "object" ? 0 : 1);
}

/** The hours T3 reads: served while the bridge runs, and by `--serve-usage`. */
function startUsageServer(port = Number(process.env.FREEBUFF_ACP_USAGE_PORT ?? "8791")) {
  const server = http.createServer(async (request, response) => {
    if (request.method !== "GET" || !/^\/(usage|api\/usage)$/u.test(request.url ?? "")) {
      response.writeHead(404).end();
      return;
    }
    const hours = await cachedHours();
    if (!hours) {
      response.writeHead(503, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "Freebuff has not reported its daily allowance yet." }));
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify(
        toQuotaResponse({
          label: "Daily hours",
          limitHours: hours.limit,
          remainingHours: hours.remaining,
        }),
      ),
    );
  });
  server.on("error", (error) => log(`usage source on ${port} unavailable: ${error.message}`));
  server.listen(port, "127.0.0.1", () => log(`usage source listening on http://127.0.0.1:${port}/usage`));
  return server;
}

if (args.includes("--serve-usage")) {
  startUsageServer();
} else {
  const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
  const requested = process.env.FREEBUFF_ACP_BACKEND ?? "auto";

  /** One CLI child per ACP session, started on the first prompt and killed on exit. */
  function cliBackend() {
    const sessions = new Map();
    const applied = new Map();
    return {
      catalog: {
        models: modelState(DEFAULT_MODEL_ID),
        modes: modeState(DEFAULT_MODE_ID),
      },
      async createSession({ cwd }) {
        const id = `${cwd}#${sessions.size + 1}`;
        sessions.set(id, { cwd, cli: new FreebuffCli({ cwd, log, onHours: (hours) => void rememberHours(hours) }) });
        return id;
      },
      async prompt({ handle, text, modelId, modeId, signal, onText }) {
        const session = sessions.get(handle);
        if (!session) throw new FreebuffCliError(`Unknown Freebuff session ${handle}.`);
        await session.cli.ensureStarted();
        const selection = `${modelId ?? ""}|${modeId ?? ""}`;
        // The defaults are what the CLI already runs with; touching its pickers
        // for them would only add a way for the first prompt to go astray.
        const wantsModel = modelId && modelId !== DEFAULT_MODEL_ID;
        const wantsMode = modeId && modeId !== DEFAULT_MODE_ID;
        if (applied.get(handle) !== selection) {
          applied.set(handle, selection);
          const label = wantsModel ? pickerLabelForModel(modelId) : null;
          if (label) {
            const model = await session.cli.selectModel(label).catch((error) => ({ ok: false, reason: error.message }));
            if (!model.ok) {
              log(`could not select ${modelId}: ${model.reason ?? "unknown"} ${JSON.stringify(model.rows ?? [])}`);
              throw new FreebuffCliError(
                `Freebuff did not switch to ${label}: ${model.reason ?? "unknown"}. ` +
                  `Offered: ${(model.rows ?? []).join(", ") || "(none)"}.`,
              );
            }
          }
          // Reasoning is chosen per model in this CLI build; there is no
          // separate picker to drive, so the mode stays advisory.
        }
        return session.cli.prompt({ text, signal, onText });
      },
      async cancel(handle) {
        await sessions.get(handle)?.cli.dispose();
      },
      async dispose() {
        await Promise.all([...sessions.values()].map((session) => session.cli.dispose()));
        sessions.clear();
      },
    };
  }

  /** The Desktop build that publishes a handoff, for macOS and Linux installs. */
  function desktopBackend(desktop) {
    const threads = new Map();
    return {
      async createSession({ cwd }) {
        const threadId = await desktop.createThread(cwd);
        threads.set(threadId, threadId);
        return threadId;
      },
      async prompt({ handle, text, signal, onText }) {
        return desktop.prompt({ threadId: handle, text, signal, onText });
      },
      async cancel(handle) {
        await desktop.stop(handle).catch(() => undefined);
      },
      async dispose() {
        threads.clear();
      },
    };
  }

  async function chooseBackend() {
    if (requested === "cli") return cliBackend();
    // On Windows the Desktop app keeps its API to itself — the launch id reaches
    // its orchestrator on stdin and nowhere else — so the CLI is the only route.
    if (requested === "auto" && process.platform === "win32") {
      log("driving the Freebuff CLI (the Desktop app does not publish an API on Windows)");
      return cliBackend();
    }
    try {
      const desktop = await connect({ log });
      log(`driving Freebuff Desktop at ${desktop.origin}`);
      return desktopBackend(desktop);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (requested === "desktop") throw error;
      log(`Freebuff Desktop is not usable (${message}); driving the CLI instead`);
      return cliBackend();
    }
  }

  const backend = await chooseBackend().catch((error) => {
    log(error instanceof FreebuffUnavailableError ? error.message : String(error));
    return {
      catalog: { models: modelState(DEFAULT_MODEL_ID), modes: modeState(DEFAULT_MODE_ID) },
      async createSession() {
        throw new FreebuffUnavailableError("Freebuff is not reachable.");
      },
      async prompt() {
        throw new FreebuffUnavailableError("Freebuff is not reachable.");
      },
    };
  });

  // The usage row in T3 is read from a loopback source, so it is served for as
  // long as this provider session lives.
  startUsageServer();

  const server = createAcpServer({ backend, version: VERSION, notify: write, log });
  const lines = readline.createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    if (line.trim().length === 0) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error." } });
      return;
    }
    void server.handle(message).then((reply) => {
      if (reply) write(reply);
    });
  });
  // T3 Code closes the pipe when it drops the provider; the CLI goes with it.
  const shutdown = () => {
    void Promise.resolve(backend.dispose?.()).finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 1_500).unref();
  };
  lines.on("close", shutdown);
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  process.on("exit", () => {
    for (const session of server.sessions.values()) {
      void backend.cancel?.(session.handle);
    }
  });
  void FREEBUFF_MODELS;
  void FREEBUFF_MODES;
}
