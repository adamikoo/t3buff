import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

export function createLogger(options = {}) {
  const levelName = (options.level ?? process.env.FREEBUFF_ACP_LOG_LEVEL ?? "info").toLowerCase();
  const threshold = LEVELS[levelName] ?? LEVELS.info;
  const file = options.file ?? path.join(os.homedir(), ".t3", "freebuff-bridge.log");
  let stream = null;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    stream = fs.createWriteStream(file, { flags: "a" });
  } catch {
    stream = null;
  }
  const write = (level, message) => {
    if ((LEVELS[level] ?? LEVELS.info) < threshold) return;
    const line = `${new Date().toISOString()} ${level.toUpperCase()} ${message}\n`;
    process.stderr.write(`[freebuff-acp] ${message}\n`);
    if (stream) {
      try { stream.write(line); } catch { /* ignore */ }
    }
  };
  return {
    debug: (m) => write("debug", m),
    info: (m) => write("info", m),
    warn: (m) => write("warn", m),
    error: (m) => write("error", m),
    close: () => { try { stream?.end(); } catch { /* ignore */ } },
  };
}