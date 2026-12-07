import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function modelCacheFile() {
  return path.join(os.homedir(), ".t3", "freebuff-models.json");
}

export async function loadCachedModels() {
  try {
    const raw = JSON.parse(await fs.readFile(modelCacheFile(), "utf8"));
    if (!Array.isArray(raw?.models) || raw.models.length === 0) return null;
    if (typeof raw.checkedAt !== "string" || !Number.isFinite(Date.parse(raw.checkedAt))) return null;
    if (Date.now() - Date.parse(raw.checkedAt) > MAX_AGE_MS) return null;
    return raw.models;
  } catch {
    return null;
  }
}

export async function saveCachedModels(models) {
  try {
    await fs.mkdir(path.dirname(modelCacheFile()), { recursive: true });
    await fs.writeFile(modelCacheFile(), `${JSON.stringify({ models, checkedAt: new Date().toISOString() })}\n`);
  } catch {
    // best effort
  }
}