import fs from "node:fs";
import path from "node:path";

/**
 * Stands in for the Freebuff CLI: draws a composer, takes a submitted prompt,
 * and writes the chat files the real client writes. It follows the same rules
 * the driver depends on (readiness text, bracketed paste, isComplete).
 */

const cwdIndex = process.argv.indexOf("--cwd");
const cwd = cwdIndex > 0 ? process.argv[cwdIndex + 1] : process.cwd();
const configDir = process.env.FREEBUFF_CONFIG_DIR ?? path.join(process.cwd(), ".config");
const chatsRoot = path.join(configDir, "projects", path.basename(cwd), "chats");

const draw = (body) => process.stdout.write(`\x1b[1;1H${body}\x1b[K`);
draw("\u2502 \u258d Enter a coding task or / for commands        \u2502");
process.stdout.write("\n1/5 hours remaining\n");

// The real client opens a chat directory as the session starts, before any
// prompt, so the driver can find it.
const chatDir = path.join(chatsRoot, new Date().toISOString().replace(/[:.]/g, "-"));
fs.mkdirSync(chatDir, { recursive: true });
fs.writeFileSync(path.join(chatDir, "log.jsonl"), "{\"level\":\"INFO\"}\n");

let messages = [];
let buffer = "";

function persist() {
  fs.writeFileSync(path.join(chatDir, "chat-messages.json"), JSON.stringify(messages));
}

function answer(text) {
  messages.push({ id: "user-1", variant: "user", content: text, blocks: [] });
  persist();
  const reply = { id: "ai-1", variant: "ai", content: "", blocks: [], isComplete: false };
  messages.push(reply);
  const chunks = ["Hel", "lo from Freebuff"];
  let index = 0;
  const timer = setInterval(() => {
    reply.blocks = [{ type: "text", content: chunks.slice(0, index + 1).join("") }];
    persist();
    index += 1;
    if (index >= chunks.length) {
      clearInterval(timer);
      reply.isComplete = true;
      persist();
      draw("\u2502 \u258d Enter a coding task or / for commands        \u2502");
      process.stdout.write("\n2/5 hours remaining\n");
    }
  }, 120);
}

function submit(raw) {
  const stripped = raw.replace(/\x1b\[[0-9;?]*[a-zA-Z]/gu, "").trim();
  if (stripped === "/model") {
    process.stdout.write(
      "\n\u2502 \u203a DeepSeek V4.1 Flash Fast \u2022 high \u00b7 Fastest          \u2502\n" +
        "\u2502   Muse Spark 1.3 \u2022 high \u00b7 Paid plan                    \u2502\n",
    );
    return;
  }
  if (stripped === "/reasoning") {
    process.stdout.write("\n\u2502 \u203a low \u2502\n\u2502   high \u2502\n\u2502   max \u2502\n");
    return;
  }
  if (stripped === "") return;
  // A bracketed paste carries the text between its markers.
  const paste = raw.match(/\x1b\[200~([\s\S]*?)\x1b\[201~/u);
  answer(paste ? paste[1] : stripped);
}

process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  // Every CR submits what was typed before it; keep the rest.
  while (buffer.includes("\r")) {
    const index = buffer.indexOf("\r");
    const typed = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    submit(typed);
  }
  if (buffer.length > 4096) buffer = "";
});
