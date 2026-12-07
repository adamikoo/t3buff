import { findDesktopCandidates } from "./discovery.mjs";

/**
 * A thin client for the routes Freebuff Desktop's own UI uses. The Desktop owns
 * the agent, the models, approvals and the daily-hours balance; this process
 * only asks it to open a thread, submit a prompt, and report when the turn ends.
 */

const REQUEST_TIMEOUT_MS = 15_000;
const POLL_MS = 700;
const TURN_DEADLINE_MS = 30 * 60_000;
const TEXT_LIMIT = 2_000_000;

export class FreebuffUnavailableError extends Error {
  constructor(message, { launchIdRequired = false } = {}) {
    super(message);
    this.name = "FreebuffUnavailableError";
    this.launchIdRequired = launchIdRequired;
  }
}

async function probe(url, launchId) {
  const headers = launchId ? { "x-freebuff-launch-id": launchId } : {};
  try {
    const response = await fetch(new URL("/api/projects", url), {
      headers,
      signal: AbortSignal.timeout(2_500),
    });
    return { ok: response.ok, status: response.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

export async function connect({ env = process.env, log = () => {} } = {}) {
  const candidates = await findDesktopCandidates(env);
  if (candidates.length === 0) {
    throw new FreebuffUnavailableError(
      "Freebuff Desktop is not running, or it did not publish a local connection file. Start Freebuff Desktop and open a project, then start the session again.",
    );
  }
  for (const candidate of candidates) {
    const result = await probe(candidate.url, candidate.launchId);
    if (result.ok) {
      log(`connected to ${candidate.url} via ${candidate.source}`);
      return new DesktopClient(candidate, log);
    }
    if (result.status === 401 || result.status === 403) {
      throw new FreebuffUnavailableError(
        `Freebuff Desktop is running at ${candidate.url} but refused the request (HTTP ${result.status}). The installed Desktop keeps its launch authorization private, so third-party agents can read nothing and write nothing. Restart Freebuff Desktop, or run this bridge on a build that publishes its handoff file.`,
        { launchIdRequired: true },
      );
    }
  }
  throw new FreebuffUnavailableError(
    "Freebuff Desktop is running but none of its local addresses answered. Restart it and try again.",
  );
}

export class DesktopClient {
  #url;
  #launchId;
  #log;

  constructor({ url, launchId }, log) {
    this.#url = url;
    this.#launchId = launchId;
    this.#log = log;
  }

  get origin() {
    return this.#url;
  }

  async #request(method, pathname, body) {
    const headers = { accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (this.#launchId) headers["x-freebuff-launch-id"] = this.#launchId;
    let response;
    try {
      response = await fetch(new URL(pathname, this.#url), {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new FreebuffUnavailableError(`Freebuff Desktop did not answer ${method} ${pathname}: ${error.message}`);
    }
    if (!response.ok) {
      const detail = await response
        .json()
        .then((payload) => payload?.error ?? payload?.message ?? null)
        .catch(() => null);
      const suffix = typeof detail === "string" ? `: ${detail}` : "";
      throw new FreebuffUnavailableError(
        `Freebuff Desktop returned HTTP ${response.status} for ${method} ${pathname}${suffix}`,
      );
    }
    return response.status === 204 ? null : response.json();
  }

  async createThread(projectPath) {
    const created = await this.#request("POST", "/api/threads", { projectPath });
    const id = created?.id ?? created?.thread?.id;
    if (typeof id !== "string" || id.length === 0) {
      throw new FreebuffUnavailableError("Freebuff Desktop did not return an id for the new thread.");
    }
    return id;
  }

  async sendMessage(threadId, text) {
    return this.#request("POST", `/api/thread/${encodeURIComponent(threadId)}/message`, { text });
  }

  async stop(threadId) {
    return this.#request("POST", `/api/thread/${encodeURIComponent(threadId)}/stop`, {});
  }

  async readThread(threadId) {
    const payload = await this.#request("GET", `/api/thread/${encodeURIComponent(threadId)}`);
    const thread = payload?.thread ?? payload ?? {};
    const messages = Array.isArray(payload?.messages)
      ? payload.messages
      : Array.isArray(thread.messages)
        ? thread.messages
        : [];
    return { thread, messages };
  }

  /** The token-level account state the Desktop renders its daily meter from. */
  async readBalance() {
    for (const pathname of ["/api/v1/freebuff/session", "/api/usage", "/api/account"]) {
      try {
        return await this.#request("GET", pathname);
      } catch {
        // Not every Desktop build proxies the session route; try the next one.
      }
    }
    return null;
  }

  /**
   * Submit a prompt and stream the assistant's text until the Desktop stops
   * reporting a running turn. The Desktop acknowledges a submission before any
   * work happens, so completion is proved by the turn state, never by the ack.
   */
  async prompt({ threadId, text, signal, onText }) {
    const before = await this.readThread(threadId).catch(() => ({ thread: {} }));
    const beforeFinishedAt = Number(before.thread?.lastTurnFinishedAt ?? 0);

    await this.sendMessage(threadId, text);
    const deadline = Date.now() + TURN_DEADLINE_MS;
    const emitted = new Map();
    let sawRunning = false;

    while (Date.now() < deadline) {
      if (signal?.aborted) return { stopReason: "cancelled" };
      await sleep(POLL_MS);
      if (signal?.aborted) return { stopReason: "cancelled" };

      let snapshot;
      try {
        snapshot = await this.readThread(threadId);
      } catch {
        continue;
      }
      const running = snapshot.thread?.turnState === "running";
      sawRunning ||= running;

      for (const chunk of newTextSince(snapshot.messages, emitted)) {
        onText(chunk);
      }

      const finishedAt = Number(snapshot.thread?.lastTurnFinishedAt ?? 0);
      const advanced = finishedAt > beforeFinishedAt;
      if (!running && (advanced || sawRunning)) {
        const outcome = snapshot.thread?.lastTurnOutcome;
        return { stopReason: outcome === "error" ? "refusal" : "end_turn" };
      }
      if (!running && !sawRunning && Date.now() - deadline + TURN_DEADLINE_MS > 60_000) {
        // Nothing ever started; report what the Desktop says instead of hanging.
        return { stopReason: "end_turn" };
      }
    }
    return { stopReason: "end_turn" };
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Read the visible text of one message, whichever shape the Desktop used. */
function messageText(message) {
  if (!message || typeof message !== "object") return "";
  const content = message.content ?? message.parts ?? message.text;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    let text = "";
    for (const part of content) {
      if (typeof part === "string") text += part;
      else if (part && typeof part.text === "string") text += part.text;
    }
    return text;
  }
  if (typeof message.text === "string") return message.text;
  return "";
}

function isAssistant(message) {
  const role = message?.role ?? message?.author ?? message?.type;
  return role === "assistant" || role === "agent" || role === "ai";
}

/** New assistant text only, so a re-read of the same thread never repeats itself. */
function* newTextSince(messages, emitted) {
  for (const [index, message] of messages.entries()) {
    if (!isAssistant(message)) continue;
    const id = typeof message.id === "string" ? message.id : `#${index}`;
    const text = messageText(message).slice(0, TEXT_LIMIT);
    const previous = emitted.get(id) ?? 0;
    if (text.length <= previous) continue;
    emitted.set(id, text.length);
    const delta = text.slice(previous);
    if (delta.length > 0) yield delta;
  }
}
