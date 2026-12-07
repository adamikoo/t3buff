import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * Adds (or refreshes) one provider instance in the installed T3 Code settings.
 * T3 Code must be closed: it owns that file while it runs. The previous file is
 * kept beside it, and nothing else in it is touched.
 */

const settingsPath = path.join(os.homedir(), ".t3", "userdata", "settings.json");
const bridgeEntry = path.resolve(import.meta.dirname, "..", "bin", "freebuff-acp.mjs");
const instanceId = process.argv[2] ?? "freebuff";
const nodePath = process.execPath;

const settings = JSON.parse(await fs.readFile(settingsPath, "utf8"));
const backupPath = `${settingsPath}.backup-${new Date().toISOString().replaceAll(":", "-")}`;
await fs.writeFile(backupPath, `${JSON.stringify(settings, null, 2)}\n`);

settings.providerInstances = {
  ...(settings.providerInstances ?? {}),
  [instanceId]: {
    driver: "acpRegistry",
    displayName: "Freebuff",
    enabled: true,
    config: {
      source: "local",
      agentId: "freebuff",
      commandPath: nodePath,
      commandArgs: [bridgeEntry],
      distribution: "auto",
    },
  },
};

const temporaryPath = `${settingsPath}.tmp`;
await fs.writeFile(temporaryPath, `${JSON.stringify(settings, null, 2)}\n`);
JSON.parse(await fs.readFile(temporaryPath, "utf8"));
await fs.rename(temporaryPath, settingsPath);

process.stdout.write(`added provider instance "${instanceId}" to ${settingsPath}\nbackup: ${backupPath}\n`);
