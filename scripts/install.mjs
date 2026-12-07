#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * Installs (or repairs) the Freebuff provider in T3 Code.
 *
 * Everything it writes lives outside T3's install directory — the bridge in
 * %LOCALAPPDATA%\FreebuffForT3 and the provider in ~/.t3/userdata/settings.json
 * — so a T3 update replaces its own files and leaves this alone. If an update
 * ever does drop the entry, running this again puts it back; every step is
 * idempotent and the previous settings file is kept beside the new one.
 */

const nodeMajor = Number(process.versions.node.split(".")[0]);
if (!Number.isFinite(nodeMajor) || nodeMajor < 20) {
  console.error(`Freebuff needs Node.js 20 or newer (found ${process.versions.node}). Install it from https://nodejs.org and re-run.`);
  process.exit(1);
}

const sourceRoot = path.resolve(import.meta.dirname, "..");
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const option = (name, fallback) => {
  const index = argv.indexOf(name);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
};

const INSTANCE_ID = option("--instance", "freebuff");
const USAGE_SOURCE_ID = "freebuff-hours";
const USAGE_URL = `http://127.0.0.1:${option("--usage-port", "8791")}/usage`;
const COPY_ENTRIES = ["bin", "src", "scripts", "patches", "freebuff-logo.png", "package.json", "README.md"];

const home = os.homedir();
const installDir = path.resolve(
  option("--dir", path.join(process.env.LOCALAPPDATA ?? path.join(home, ".local", "share"), "FreebuffForT3")),
);
const settingsPath = path.resolve(option("--settings", path.join(home, ".t3", "userdata", "settings.json")));
const t3Path = option("--t3", null);
const t3SourcePath = option("--patch-t3", null);
const entryPath = path.join(installDir, "bin", "freebuff-acp.mjs");
const manifestPath = path.join(installDir, "install.json");
const quiet = flag("--quiet") || flag("--silent");

const say = (message) => {
  if (!quiet) process.stdout.write(`${message}\n`);
};
const fail = (message) => {
  process.stderr.write(`error: ${message}\n`);
  process.exit(1);
};

async function exists(target) {
  return fs.stat(target).then(
    () => true,
    () => false,
  );
}

async function readJson(file) {
  return JSON.parse(await fs.readFile(file, "utf8"));
}

async function walkFiles(root, base = root, out = []) {
  for (const item of await fs.readdir(root, { withFileTypes: true })) {
    const full = path.join(root, item.name);
    if (item.isDirectory()) await walkFiles(full, base, out);
    else if (item.isFile()) out.push(path.relative(base, full));
  }
  return out;
}

/** One digest over the shipped files, so a stale copy is visible. */
async function treeDigest(root) {
  const files = [];
  for (const entry of COPY_ENTRIES) {
    const full = path.join(root, entry);
    if (!(await exists(full))) continue;
    const stat = await fs.stat(full);
    if (stat.isDirectory()) {
      for (const file of await walkFiles(full)) files.push(path.join(entry, file));
    } else files.push(entry);
  }
  files.sort();
  const hash = crypto.createHash("sha256");
  for (const relative of files) {
    hash.update(relative);
    hash.update("\0");
    hash.update(await fs.readFile(path.join(root, relative)));
    hash.update("\0");
  }
  return { digest: hash.digest("hex"), files: files.length };
}

function resolveNode() {
  const explicit = option("--node", null);
  if (explicit) return explicit;
  if (process.env.FREEBUFF_ACP_NODE) return process.env.FREEBUFF_ACP_NODE;
  return process.execPath;
}

function t3Running() {
  if (process.platform !== "win32") return false;
  try {
    const out = execFileSync("tasklist", ["/NH", "/FO", "CSV"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return /T3 Code/iu.test(out);
  } catch {
    return false;
  }
}

async function copyBridge() {
  await fs.mkdir(installDir, { recursive: true });
  for (const entry of COPY_ENTRIES) {
    const from = path.join(sourceRoot, entry);
    if (!(await exists(from))) continue;
    // Run from the installed copy, source and destination are the same tree.
    if (path.resolve(from) === path.resolve(path.join(installDir, entry))) continue;
    await fs.cp(from, path.join(installDir, entry), { recursive: true, force: true });
  }
  const { digest, files } = await treeDigest(installDir);
  const pkg = await readJson(path.join(installDir, "package.json"));
  await fs.writeFile(
    manifestPath,
    `${JSON.stringify(
      {
        version: pkg.version,
        installedAt: new Date().toISOString(),
        source: sourceRoot,
        t3Code: t3Path,
        digest,
        files,
      },
      null,
      2,
    )}\n`,
  );
  return digest;
}

async function writeSettings(update) {
  const raw = await fs.readFile(settingsPath, "utf8").catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  const settings = raw === null ? {} : JSON.parse(raw);
  await fs.mkdir(path.dirname(settingsPath), { recursive: true });
  if (raw !== null) {
    const backup = `${settingsPath}.backup-${new Date().toISOString().replaceAll(":", "-")}`;
    await fs.writeFile(backup, raw);
    say(`settings backup: ${backup}`);
  }
  update(settings);
  const temporary = `${settingsPath}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(settings, null, 2)}\n`);
  JSON.parse(await fs.readFile(temporary, "utf8"));
  await fs.rename(temporary, settingsPath);
}

function registerProvider(settings) {
  settings.providerInstances = {
    ...(settings.providerInstances ?? {}),
    [INSTANCE_ID]: {
      driver: "acpRegistry",
      displayName: "Freebuff",
      enabled: true,
      config: {
        source: "local",
        agentId: "freebuff",
        commandPath: resolveNode(),
        commandArgs: [entryPath],
        distribution: "auto",
      },
    },
  };
  settings.usageLimitSources = {
    ...(settings.usageLimitSources ?? {}),
    [USAGE_SOURCE_ID]: {
      kind: "http",
      label: "Freebuff hours",
      url: USAGE_URL,
      enabled: true,
    },
  };
}

async function status() {
  const problems = [];
  const notes = [];
  if (!(await exists(entryPath))) problems.push(`bridge missing at ${entryPath}`);
  let manifest = null;
  if (await exists(manifestPath)) manifest = await readJson(manifestPath);
  if (manifest) {
    const current = await treeDigest(sourceRoot).catch(() => null);
    if (current && manifest.digest !== current.digest) {
      notes.push("installed copy differs from this installer's files (run again to refresh)");
    }
  } else if (await exists(entryPath)) {
    notes.push("no install manifest; run again to record one");
  }
  let instance;
  try {
    const settings = await readJson(settingsPath);
    instance = settings.providerInstances?.[INSTANCE_ID];
    const source = settings.usageLimitSources?.[USAGE_SOURCE_ID];
    if (!source) notes.push("hours source not registered");
    else if (source.url !== USAGE_URL) problems.push(`hours source points at ${source.url}`);
  } catch (error) {
    problems.push(`cannot read ${settingsPath}: ${error.message}`);
  }
  if (instance === undefined) {
    problems.push(`provider instance "${INSTANCE_ID}" is not in settings`);
  } else {
    if (instance.driver !== "acpRegistry") problems.push(`driver is ${instance.driver}`);
    const config = instance.config ?? {};
    if (config.source !== "local") problems.push("instance is not a local ACP command");
    if (config.commandArgs?.[0] !== entryPath) {
      problems.push(`bridge path is ${config.commandArgs?.[0] ?? "(none)"}, expected ${entryPath}`);
    }
    if (!(await exists(config.commandPath ?? ""))) {
      problems.push(`node executable ${config.commandPath} is missing`);
    }
    if (instance.enabled === false) notes.push("provider instance is disabled in T3 settings");
  }
  if (t3Path && !(await exists(t3Path))) notes.push(`T3 Code is not at ${t3Path}`);
  return { problems, notes, installDir, settingsPath, version: manifest?.version ?? null };
}

if (flag("--verify")) {
  const result = await status();
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exit(result.problems.length === 0 ? 0 : 1);
}

if (flag("--uninstall")) {
  await writeSettings((settings) => {
    if (settings.providerInstances) delete settings.providerInstances[INSTANCE_ID];
    if (settings.usageLimitSources) delete settings.usageLimitSources[USAGE_SOURCE_ID];
  });
  say(`removed the ${INSTANCE_ID} provider from ${settingsPath}`);
  say(`the bridge is still at ${installDir} (delete that folder to remove it)`);
  process.exit(0);
}

if (t3Running()) {
  say("! T3 Code is running. Close it before installing, or it may write its own copy of settings on quit.");
}

const digest = await copyBridge();

// Optionally apply the T3 source patch (hours rendering + Freebuff logo) so the
// logo shows up without a manual `git apply`. Only works against a T3 source
// checkout; a packaged T3 install has no source to patch.
if (t3SourcePath) {
  // The argument must be a T3 source checkout, not the patch file itself.
  const stat = await fs.stat(t3SourcePath).catch(() => null);
  if (!stat || !stat.isDirectory()) {
    say(`! --patch-t3 expects a T3 source checkout folder, got: ${t3SourcePath}`);
    say("  pass the folder that contains apps/web/public, not the .patch file");
    say("  (the patch file is shipped beside this installer as t3code-freebuff.patch)");
  } else {
  const patchFile = path.join(installDir, "patches", "t3code-freebuff.patch");
  const logoFile = path.join(installDir, "patches", "..", "..", "t3code", "apps", "web", "public", "freebuff-logo.png");
  // fall back to the bridge's own logo copy if present
  const logoCandidates = [
    path.join(sourceRoot, "..", "t3code", "apps", "web", "public", "freebuff-logo.png"),
    path.join(installDir, "freebuff-logo.png"),
  ];
  let logoSrc = null;
  for (const candidate of logoCandidates) {
    if (await exists(candidate)) { logoSrc = candidate; break; }
  }
  // also look in the installed bridge root
  if (!logoSrc) {
    const found = path.join(installDir, "freebuff-logo.png");
    if (await exists(found)) logoSrc = found;
  }
  try {
    execFileSync("git", ["-C", t3SourcePath, "apply", "--check", patchFile], { stdio: "pipe" });
    execFileSync("git", ["-C", t3SourcePath, "apply", patchFile], { stdio: "pipe" });
    say(`applied Freebuff logo/hours patch in ${t3SourcePath}`);
  } catch (error) {
    say(`! could not apply the patch in ${t3SourcePath}: ${error.message}`);
    say("  (it may already be applied, or the checkout differs; run `git apply` manually)");
  }
  if (logoSrc) {
    const logoDest = path.join(t3SourcePath, "apps", "web", "public", "freebuff-logo.png");
    await fs.mkdir(path.dirname(logoDest), { recursive: true });
    await fs.copyFile(logoSrc, logoDest);
    say(`copied freebuff-logo.png to ${logoDest}`);
  } else {
    say("! freebuff-logo.png not found next to the installer; copy it manually to apps/web/public/");
  }
  say("next: rebuild T3 Code (bun run build) so the logo and hours rendering take effect");
  }
}

await writeSettings(registerProvider);

const result = await status();
if (result.problems.length > 0) fail(result.problems.join("; "));
say(`installed Freebuff ${result.version ?? ""} into ${installDir}`);
say(`registered provider "${INSTANCE_ID}" in ${settingsPath}`);
say(`hours source: ${USAGE_URL}`);
say("next: start T3 Code, pick Freebuff, and send a prompt (the CLI starts then).");
void digest;
