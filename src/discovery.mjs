import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * Freebuff Desktop runs a local orchestrator on 127.0.0.1 and answers only when
 * asked with the launch id it was started with. Three sources can carry that
 * pair, in order: explicit environment, a handoff file, and readiness metadata.
 * A log-line port is the last resort and grants reads only.
 */

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function isLoopbackUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

function home() {
  return os.homedir();
}

function handoffFiles(env) {
  const files = [];
  if (env.FREEBUFF_ACP_HANDOFF_FILE) files.push(env.FREEBUFF_ACP_HANDOFF_FILE);
  if (env.LOCALAPPDATA) files.push(path.join(env.LOCALAPPDATA, "Freebuff", "mcp-connection.json"));
  if (env.APPDATA) files.push(path.join(env.APPDATA, "Freebuff", "mcp-handoff.json"));
  files.push(path.join(home(), ".config", "freebuff-desktop", "mcp-handoff.json"));
  return files;
}

function readinessFiles(env) {
  const files = [
    path.join(home(), ".config", "freebuff-desktop", "orchestrator.json"),
    path.join(home(), ".config", "freebuff-desktop", "readiness.json"),
  ];
  if (env.APPDATA) {
    files.push(path.join(env.APPDATA, "Freebuff", "orchestrator.json"));
    files.push(path.join(env.APPDATA, "Freebuff", "readiness.json"));
  }
  files.push(path.join(home(), "Library", "Application Support", "Freebuff", "orchestrator.json"));
  files.push(path.join(home(), ".config", "Freebuff", "orchestrator.json"));
  return files;
}

function logFiles(env) {
  const files = [];
  if (env.APPDATA) files.push(path.join(env.APPDATA, "Freebuff", "logs", "orchestrator-stderr.log"));
  files.push(path.join(home(), ".config", "Freebuff", "logs", "orchestrator-stderr.log"));
  return files;
}

async function readJson(file) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > 64 * 1024) return null;
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return null;
  }
}

function originFromRecord(record) {
  if (!record || typeof record !== "object") return null;
  const url = typeof record.url === "string" ? record.url : null;
  const port = Number(record.port);
  if (url && isLoopbackUrl(url)) return url.replace(/\/+$/, "");
  if (Number.isInteger(port) && port > 0 && port < 65536) return `http://127.0.0.1:${port}`;
  return null;
}

async function portFromLogs(env) {
  for (const file of logFiles(env)) {
    try {
      const text = await fs.readFile(file, "utf8");
      const matches = [...text.matchAll(/127\.0\.0\.1:(\d{2,5})/gu)];
      const last = matches.at(-1);
      if (last) return `http://127.0.0.1:${last[1]}`;
    } catch {
      // The Desktop may not have logged yet; try the next location.
    }
  }
  return null;
}

/**
 * Every candidate, best first. The launch id is optional: without it the
 * Desktop answers reads for builds that publish a read-only handoff, and
 * rejects writes with a message this bridge surfaces verbatim.
 */
export async function findDesktopCandidates(env = process.env) {
  const candidates = [];
  const push = (candidate) => {
    if (!candidate?.url) return;
    if (candidates.some((existing) => existing.url === candidate.url)) return;
    candidates.push(candidate);
  };

  const explicitUrl = env.FREEBUFF_ORCHESTRATOR_URL?.trim();
  if (explicitUrl && isLoopbackUrl(explicitUrl)) {
    push({
      url: explicitUrl.replace(/\/+$/, ""),
      launchId: env.FREEBUFF_ACP_LAUNCH_ID?.trim() || env.FREEBUFF_LAUNCH_ID?.trim() || undefined,
      source: "explicit",
    });
  }

  for (const file of handoffFiles(env)) {
    const record = await readJson(file);
    const url = originFromRecord(record);
    if (!url) continue;
    const launchId = typeof record.launchId === "string" && record.launchId.trim() ? record.launchId.trim() : undefined;
    push({ url, launchId, source: "handoff" });
  }

  for (const file of readinessFiles(env)) {
    const record = await readJson(file);
    const url = originFromRecord(record);
    if (!url) continue;
    const launchId =
      typeof record.launchId === "string" && record.launchId.trim() ? record.launchId.trim() : undefined;
    push({ url, launchId, source: "readiness" });
  }

  const logged = await portFromLogs(env);
  if (logged) push({ url: logged, source: "log" });

  return candidates;
}
