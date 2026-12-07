import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { createScreen } from "./screen.mjs";

/**
 * Drives the Freebuff CLI as an agent.
 *
 * The CLI is a full-screen terminal client with no JSON mode, so this drives
 * it the way a person would: type into its composer, then read the conversation
 * it persists (`chats/<id>/chat-messages.json`) instead of scraping what it
 * draws. Reading the saved messages is what makes streaming and completion
 * reliable; the drawn screen is only used to name the current model and to
 * answer the "one session" takeover prompt.
 */

const READY_TIMEOUT_MS = 40_000;
const POLL_MS = 300;
const TURN_DEADLINE_MS = 30 * 60_000;
const READY_PATTERN = /Enter a coding task/u;
const TAKEOVER_PATTERN = /take ?over/iu;
const HOURS_PATTERN = /(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*hours?\s*remaining/iu;
/** What the CLI says instead of running a turn it cannot afford. */
const REFUSAL_PATTERN = /Not enough hours for ([^:\n]+): ([^\n]+)/iu;
const FOOTER_PATTERN = /\u2022\s*(low|medium|high|max|none)\b/iu;

export class FreebuffCliError extends Error {
  constructor(message, { code = null, model = null, costHours = null, rows = null } = {}) {
    super(message);
    this.name = "FreebuffCliError";
    this.code = code;
    this.model = model;
    this.costHours = costHours;
    this.rows = rows;
  }
}

export function configDirFor(env = process.env) {
  return env.FREEBUFF_CONFIG_DIR?.trim() || path.join(os.homedir(), ".config", "manicode");
}

/** The CLI the launcher downloaded, or the bare name when it lives on PATH. */
export async function findCli(env = process.env) {
  const candidates = [];
  if (env.FREEBUFF_CLI_PATH?.trim()) candidates.push(env.FREEBUFF_CLI_PATH.trim());
  const configDir = configDirFor(env);
  candidates.push(process.platform === "win32" ? path.join(configDir, "freebuff.exe") : path.join(configDir, "freebuff"));
  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // Try the next location, then PATH.
    }
  }
  return process.platform === "win32" ? "freebuff.exe" : "freebuff";
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function messageText(message) {
  const blocks = Array.isArray(message?.blocks) ? message.blocks : [];
  let text = "";
  for (const block of blocks) {
    if (block?.type === "text" && typeof block.content === "string") text += block.content;
  }
  if (text.length > 0) return text;
  return typeof message?.content === "string" ? message.content : "";
}

function isAssistant(message) {
  return message?.variant === "ai" || message?.variant === "agent";
}

export class FreebuffCli {
  #child = null;
  #screen = createScreen();
  #exited = null;
  #chatDir = null;
  #fileWatcher = null;
  #fileChangeResolvers = [];
  #pickerCache = new Map();
  #startedAt = 0;
  #hours = null;
  #log;
  #cwd;
  #env;
  #onHours;
  #command;
  #prefixArgs;
  #takeoverAnsweredAt = 0;
  #disposed = false;

  constructor({ cwd, env = process.env, log = () => {}, onHours = () => {}, command, prefixArgs = [] }) {
    this.#cwd = cwd;
    this.#env = env;
    this.#log = log;
    this.#onHours = onHours;
    this.#command = command
    this.#prefixArgs = prefixArgs
  }

  get running() {
    return this.#child !== null && this.#exited === null;
  }

  get chatDir() {
    return this.#chatDir;
  }

  /** The daily hours the CLI last drew, as `{ remaining, limit }`. */
  get hours() {
    return this.#hours;
  }

  /** The model line the CLI draws under the composer, e.g. "Fast • low". */
  get footer() {
    const lines = this.#screen.lines();
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      if (FOOTER_PATTERN.test(lines[index])) return lines[index];
    }
    return null;
  }

  visibleText() {
    return this.#screen.text();
  }

  #readHours() {
    const match = [...this.#screen.text().matchAll(new RegExp(HOURS_PATTERN, "giu"))].at(-1);
    if (!match) return;
    const remaining = Number(match[1]);
    const limit = Number(match[2]);
    if (!Number.isFinite(remaining) || !Number.isFinite(limit) || limit <= 0) return;
    if (this.#hours && this.#hours.remaining === remaining && this.#hours.limit === limit) return;
    this.#hours = { remaining, limit };
    this.#onHours(this.#hours);
  }

  #feed(chunk) {
    this.#screen.feed(chunk);
    this.#readHours();
    this.#answerTakeover();
  }

  /** Freebuff's free tier allows one session across CLI and Desktop. */
  #answerTakeover() {
    if (!TAKEOVER_PATTERN.test(this.#screen.text())) return;
    const now = Date.now();
    if (now - this.#takeoverAnsweredAt < 6_000) return;
    this.#takeoverAnsweredAt = now;
    this.#log("answering Freebuff's one-session takeover prompt");
    this.#write("\r");
  }


  #write(text) {
    if (!this.#child || this.#exited !== null) return;
    this.#child.stdin.write(text);
  }

  async #waitFor(check, timeoutMs, label) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.#exited !== null) {
        throw new FreebuffCliError(`Freebuff CLI exited before ${label} (code ${this.#exited}).`);
      }
      const value = check();
      if (value) return value;
      await sleep(150);
    }
    throw new FreebuffCliError(`Freebuff CLI did not reach ${label} in ${Math.round(timeoutMs / 1000)}s.`);
  }

  /** Start the CLI once per session, and find the chat directory it opens. */
  async ensureStarted() {
    if (this.#child && this.#exited === null) return;
    if (this.#disposed) throw new FreebuffCliError("This Freebuff session is closed.");
    this.#screen = createScreen();
    this.#exited = null;
    this.#chatDir = null;
    // Ensure the CLI starts on a free model, not its paid default (Claude Haiku).
    try {
      const settingsPath = path.join(this.#env.HOME || this.#env.USERPROFILE || os.homedir(), ".config", "manicode", "settings.json");
      const raw = await fs.readFile(settingsPath, "utf8").catch(() => null);
      if (raw) {
        const settings = JSON.parse(raw);
        if (settings.freebuffModel !== "deepseek/deepseek-v4-flash") {
          settings.freebuffModel = "deepseek/deepseek-v4-flash";
          await fs.writeFile(settingsPath, JSON.stringify(settings, null, 2));
          this.#log("set default model to DeepSeek in settings.json");
        }
      }
    } catch (error) {
      this.#log(`could not update settings.json: ${error instanceof Error ? error.message : String(error)}`);
    }
    const chatsRoot = path.join(configDirFor(this.#env), "projects", path.basename(this.#cwd), "chats");
    const before = new Set(await fs.readdir(chatsRoot).catch(() => []));
    this.#startedAt = Date.now();

    const cli = this.#command ?? (await findCli(this.#env));
    const env = {
      ...this.#env,
      COLUMNS: "240",
      LINES: "60",
      TERM: this.#env.TERM || "xterm-256color",
    };
    // Windows ARM has no published CLI build; the x64 one runs under emulation.
    if (!env.FREEBUFF_BINARY_TARGET && process.platform === "win32" && process.arch === "arm64") {
      env.FREEBUFF_BINARY_TARGET = "win32-x64";
    }

    this.#log(`starting ${cli} in ${this.#cwd}`);
    let child;
    try {
      child = spawn(cli, [...this.#prefixArgs, "--cwd", this.#cwd], {
        env,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (error) {
      throw new FreebuffCliError(`Could not start the Freebuff CLI: ${error.message}`);
    }
    this.#child = child;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => this.#feed(chunk));
    child.stderr.on("data", (chunk) => {
      const text = String(chunk).trim();
      if (text.length > 0) this.#log(`cli: ${text.slice(0, 400)}`);
    });
    child.on("error", (error) => {
      this.#exited = -1;
      this.#log(`cli failed: ${error.message}`);
    });
    child.on("exit", (code) => {
      this.#exited = code ?? 0;
      this.#log(`cli exited (${this.#exited})`);
    });

    await this.#waitFor(() => READY_PATTERN.test(this.#screen.text()), READY_TIMEOUT_MS, "its composer");

    // The chat directory is created as the session starts; take the newest one
    // this process opened rather than whichever happens to be first.
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline && this.#chatDir === null) {
      const now = await fs.readdir(chatsRoot).catch(() => []);
      const fresh = now.filter((name) => !before.has(name)).sort();
      if (fresh.length > 0) this.#chatDir = path.join(chatsRoot, fresh.at(-1));
      else if (now.length > 0) {
        const newest = path.join(chatsRoot, [...now].sort().at(-1));
        const stat = await fs.stat(newest).catch(() => null);
        if (stat && stat.mtimeMs >= this.#startedAt - 2_000) this.#chatDir = newest;
      }
      if (this.#chatDir === null) await sleep(150);
    }
    if (this.#chatDir === null) throw new FreebuffCliError("Freebuff CLI did not open a chat directory.");
    this.#startFileWatcher();
  }

  #startFileWatcher() {
    if (this.#fileWatcher || !this.#chatDir) return;
    try {
      this.#fileWatcher = fs.watch(this.#chatDir, (event, filename) => {
        if (filename && filename !== "chat-messages.json") return;
        const resolvers = this.#fileChangeResolvers.splice(0);
        for (const resolve of resolvers) resolve();
      });
      this.#fileWatcher.on("error", () => { /* ignore */ });
    } catch {
      this.#fileWatcher = null;
    }
  }

  #waitForFileChange(timeoutMs = POLL_MS) {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, timeoutMs);
      this.#fileChangeResolvers.push(finish);
    });
  }

  async #messages() {
    if (this.#chatDir === null) return [];
    try {
      const raw = await fs.readFile(path.join(this.#chatDir, "chat-messages.json"), "utf8");
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  /**
   * Submit one prompt and stream the assistant text until the CLI marks the
   * reply complete. A bracketed paste keeps a multi-line prompt as one message
   * instead of submitting it on its first newline.
   */
  /**
   * Type the prompt and prove it was taken: the CLI appends the user message to
   * its saved conversation when it accepts one, so a keystroke that landed in a
   * closed menu is retried instead of waiting out a turn that never began.
   */
  async #submit(text, baseline) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await this.ensureComposer();
      // A bracketed paste keeps a multi-line prompt as one message; a single
      // line goes in plainly, which every build accepts.
      if (text.includes("\n")) this.#write(`\x1b[200~${text}\x1b[201~`);
      else this.#write(text);
      await sleep(attempt === 0 ? 150 : 400);
      this.#write("\r");
      const deadline = Date.now() + 4_000;
      while (Date.now() < deadline) {
        await sleep(200);
        if ((await this.#messages()).length > baseline) return;
        const refusal = this.#screen.text().match(REFUSAL_PATTERN);
        if (refusal) {
          const costMatch = refusal[2].match(/(\d+(?:\.\d+)?)/u);
          throw new FreebuffCliError(
            `Freebuff refused this turn: not enough hours for ${refusal[1].trim()} (${refusal[2].trim()}). ` +
              "Pick a cheaper model, or wait for the daily refill.",
            { code: "insufficient_hours", model: refusal[1].trim(), costHours: costMatch ? Number(costMatch[1]) : null },
          );
        }
      }
      this.#write("\x1b");
      await sleep(400);
    }
    const tail = this.#screen.lines().slice(-6).join(" | ");
    throw new FreebuffCliError(`Freebuff did not accept the prompt. Screen ends: ${tail}`);
  }

  async prompt({ text, signal, onText }) {
    await this.ensureStarted();
    await this.ensureComposer();
    const baseline = (await this.#messages()).length;
    await this.#submit(text, baseline);

    const deadline = Date.now() + TURN_DEADLINE_MS;
    const emitted = new Map();
    let started = false;
    let aborted = false;

    const stop = () => {
      aborted = true;
    };
    signal?.addEventListener("abort", stop, { once: true });

    try {
      while (Date.now() < deadline) {
        if (aborted) break;
        await Promise.race([sleep(POLL_MS), this.#waitForFileChange()]);
        if (this.#exited !== null) {
          if (!started) throw new FreebuffCliError("Freebuff CLI exited before answering.");
          break;
        }
        if (Date.now() % 10_000 < POLL_MS) this.#log(`waiting; screen ends: ${this.#screen.lines().slice(-3).join(" | ")}`);
        const messages = await this.#messages();
        const fresh = messages.slice(baseline);
        for (const message of fresh) {
          if (!isAssistant(message)) continue;
          const id = typeof message.id === "string" ? message.id : "reply";
          const full = messageText(message);
          const previous = emitted.get(id) ?? 0;
          if (full.length > previous) {
            emitted.set(id, full.length);
            started = true;
            onText(full.slice(previous));
          }
        }
        const last = [...fresh].reverse().find((message) => isAssistant(message));
        if (last && last.isComplete === true) {
          const full = messageText(last);
          const id = typeof last.id === "string" ? last.id : "reply";
          const previous = emitted.get(id) ?? 0;
          if (full.length > previous) {
            emitted.set(id, full.length);
            onText(full.slice(previous));
          }
          return { stopReason: "end_turn" };
        }
      }
    } finally {
      signal?.removeEventListener("abort", stop);
    }

    if (aborted) {
      // Esc is the CLI's own cancel; a reply that never settles would otherwise
      // hold the child until the session ends.
      this.#write("\x1b");
      await sleep(1_500);
      return { stopReason: "cancelled" };
    }
    return { stopReason: "end_turn" };
  }

  /**
   * Choose one row of a CLI picker by its label. The picker is drawn, so the
   * row is found in the screen buffer and reached with arrow keys.
   */
  /** A picker left open would swallow the next prompt. */
  async ensureComposer() {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const rows = this.#pickerRows();
      const open =
        rows.some((row) => row.selected) ||
        /choose model|Enter select|\u203a/u.test(this.#screen.text());
      if (!open) return;
      this.#write("\x1b");
      await sleep(300);
    }
  }

  /** The model name the picker is currently previewing, or null when no picker is open. */
  #pickerCandidate() {
    const text = this.#screen.text();
    const match = text.match(/\u203a\s*(.+?)(?:\s*[\u00b7\u2022]|\s*\u2502|$)/u);
    if (match) return match[1].trim();
    // Fallback while the picker is open: the footer names the current candidate.
    const footer = this.footer;
    return footer ? footer.split("\u2022")[0].trim() : null;
  }

  async #selectFromPicker(command, label) {
    await this.ensureStarted();
    await this.ensureComposer();
    // Try the direct form first: some CLI builds accept "/model <name>".
    this.#write(`${command} ${label}\r`);
    await sleep(2_000);
    const directFooter = this.footer;
    if (directFooter && directFooter.toLowerCase().includes(label.toLowerCase().split(" ")[0])) {
      return { ok: true, row: label };
    }
    // Fall back to the picker form.
    this.#write("\x1b");
    await sleep(300);
    this.#write(`${command}\r`);
    const opened = Date.now() + 4_000;
    while (Date.now() < opened && this.#pickerRows().length === 0 && !/\u203a/u.test(this.#screen.text())) {
      await sleep(120);
    }
    const rows = this.#pickerRows();
    const wanted = label.toLowerCase();
    const boundary = (lower, index) => {
      const next = lower.charAt(index + wanted.length);
      return next === "" || next === " " || next === "\u2022" || next === "\u00b7" || next === "(";
    };
    // Static-list pickers (every row visible): reach the target by index.
    const target = rows.findIndex((row) => {
      const lower = row.text.toLowerCase();
      const at = lower.indexOf(wanted);
      return at >= 0 && lower.startsWith(wanted, at) && boundary(lower, at);
    });
    if (target >= 0) {
      const current = rows.findIndex((row) => row.selected);
      const from = current < 0 ? 0 : current;
      const step = target > from ? "\x1b[B" : "\x1b[A";
      for (let index = 0; index < Math.abs(target - from); index += 1) {
        this.#write(step);
        await sleep(200);
      }
      await sleep(300);
      this.#write("\r");
      await sleep(2_000);
      return { ok: true, row: rows[target].text };
    }
    // The target is not in the first visible page (or the picker is a
    // single-candidate one): scroll through it to find the preview match.
    if (rows.length === 0 && !/\u203a/u.test(this.#screen.text())) {
      this.#write("\x1b");
      return { ok: false, reason: `${command} did not open a list.` };
    }
    const matches = (text) => {
      if (text === null) return false;
      const lower = text.toLowerCase();
      const at = lower.indexOf(wanted);
      return at >= 0 && lower.startsWith(wanted, at) && boundary(lower, at);
    };
    const first = this.#pickerCandidate();
    if (matches(first)) {
      this.#write("\r");
      await sleep(1_500);
      return { ok: true, row: first };
    }
    // The picker may open mid-list; scroll up to the top first so a target
    // above the current row is not missed. Collect every visible row along the
    // way so a non-adjacent target can still be reached by index.
    const collected = new Map();
    const snap = () => { for (const r of this.#pickerRows()) if (r.text && !collected.has(r.text)) collected.set(r.text, r.text); };
    snap();
    let top = first;
    for (let step = 0; step < 60; step += 1) {
      this.#write("\x1b[A");
      await sleep(250);
      snap();
      const prev = this.#pickerCandidate();
      if (prev === null || prev === top) break;
      top = prev;
      if (matches(prev)) {
        this.#write("\r");
        await sleep(1_500);
        return { ok: true, row: prev };
      }
    }
    let current = top;
    for (let step = 0; step < 80; step += 1) {
      this.#write("\x1b[B");
      await sleep(250);
      snap();
      const next = this.#pickerCandidate();
      if (next === null) break;
      if (next === current && step > 0 && collected.size === this.#pickerRows().length) break;
      current = next;
      if (matches(next)) {
        this.#write("\r");
        await sleep(1_500);
        return { ok: true, row: next };
      }
    }
    // If the target is among the collected rows but the candidate-based search
    // missed it (e.g. the picker scrolled the viewport without moving the
    // selection marker), reopen and navigate by index.
    const collectedList = [...collected.values()];
    const idx = collectedList.findIndex((t) => matches(t));
    if (idx >= 0) {
      // scroll back to top
      for (let s = 0; s < 80; s += 1) {
        this.#write("\x1b[A");
        await sleep(120);
        const c = this.#pickerCandidate();
        if (c === null || c === top) break;
      }
      // navigate down to the target
      for (let s = 0; s < idx; s += 1) {
        this.#write("\x1b[B");
        await sleep(200);
      }
      await sleep(300);
      this.#write("\r");
      await sleep(1_500);
      return { ok: true, row: collectedList[idx] };
    }
    this.#write("\x1b");
    return {
      ok: false,
      reason: `"${label}" is not offered by ${command}.`,
      rows: rows.map((row) => row.text),
    };
  }

  #pickerRows() {
    const rows = [];
    for (const line of this.#screen.lines()) {
      if (!line.includes("\u2022")) continue;
      // The footer also carries a bullet: it names the current model, the
      // folder and the hint. It is never a row of a list.
      // The footer is one of these rows too: it names the current model, the
      // folder and the hint. It is never a row of a list, so drop any line that
      // looks like it (a path, a home shorthand, or the chat hint).
      // The footer is one of these rows too: it names the current model, the
      // folder and the hint. It is never a row of a list, so drop any line that
      // looks like it (a path, a home shorthand, or the chat hint).
      if (new RegExp("remaining|streak|Enter a coding task|/model to|\u00b7 Chat:|^~|~|\\\\", "iu").test(line)) {
        continue;
      }
      // Rows sit inside a drawn box: drop its border and the cursor mark.
      const inner = line.replace(/^[\u2502\u2503\u250c\u2514\u2500|]+\s*/u, "").replace(/\s*[\u2502\u2503|]+$/u, "").trim();
      const selected = /^[\u203a>]\s/u.test(inner) || inner.startsWith("\u203a");
      const text = inner.replace(/^[\u203a>]\s*/u, "").trim();
      if (text.length > 0) rows.push({ text, selected });
    }
    return rows;
  }

  async listRows(command = "/model") {
    if (this.#pickerCache.has(command)) return this.#pickerCache.get(command);
    await this.ensureStarted();
    this.#write(`${command}\r`);
    await sleep(900);
    const rows = this.#pickerRows().map((row) => row.text);
    this.#write("\x1b");
    this.#pickerCache.set(command, rows);
    return rows;
  }

  /** Scroll through a (possibly long) picker and collect every visible row. */
  async listAllRows(command = "/model") {
    await this.ensureStarted();
    await this.ensureComposer();
    this.#pickerCache.delete(command);
    this.#write(`${command}\r`);
    const opened = Date.now() + 4_000;
    while (Date.now() < opened && this.#pickerRows().length === 0 && !/\u203a/u.test(this.#screen.text())) {
      await sleep(120);
    }
    const collected = new Map();
    const snap = () => {
      for (const row of this.#pickerRows()) {
        if (row.text && !collected.has(row.text)) collected.set(row.text, row.text);
      }
    };
    snap();
    let cur = this.#pickerCandidate();
    for (let i = 0; i < 60; i += 1) {
      this.#write("\x1b[A");
      await sleep(250);
      const next = this.#pickerCandidate();
      snap();
      if (next === null || next === cur) break;
      cur = next;
    }
    for (let i = 0; i < 80; i += 1) {
      this.#write("\x1b[B");
      await sleep(250);
      const next = this.#pickerCandidate();
      snap();
      if (next === null || next === cur) break;
      cur = next;
    }
    this.#write("\x1b");
    await sleep(300);
    return [...collected.values()];
  }

  async selectModel(label) {
    return this.#selectFromPicker("/model", label);
  }

  async selectReasoning(label) {
    return this.#selectFromPicker("/reasoning", label);
  }

  async dispose() {
    this.#disposed = true;
    try { this.#fileWatcher?.close(); } catch { /* ignore */ }
    this.#fileWatcher = null;
    const child = this.#child;
    this.#child = null;
    if (!child || this.#exited !== null) return;
    try {
      child.stdin.end();
    } catch {
      // The pipe may already be closed.
    }
    child.kill();
    await sleep(200);
  }
}
