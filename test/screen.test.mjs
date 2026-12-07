import assert from "node:assert/strict";
import test from "node:test";

import { createScreen } from "../src/screen.mjs";

test("cursor positioning overwrites the same row", () => {
  const screen = createScreen();
  screen.feed("\x1b[2;1Hfirst\x1b[2;1Hsecond");
  assert.equal(screen.text().split("\n")[1], "second");
});

test("erase line clears the rest of the row", () => {
  const screen = createScreen();
  screen.feed("\x1b[1;1Hold text\x1b[1;1H\x1b[Knew");
  assert.equal(screen.text(), "new");
});

test("erase display clears the whole screen", () => {
  const screen = createScreen();
  screen.feed("noise\x1b[2Jfresh");
  assert.equal(screen.text().trim(), "fresh");
});

test("OSC sequences and SGR are not drawn", () => {
  const screen = createScreen();
  screen.feed("\x1b]0;title\x07\x1b[31mred\x1b[0m");
  assert.equal(screen.text(), "red");
});

test("a partial escape sequence is held until it completes", () => {
  const screen = createScreen();
  screen.feed("\x1b[1;1Hone\x1b[2");
  screen.feed(";1Htwo");
  assert.deepEqual(screen.text().split("\n"), ["one", "two"]);
});

test("pickers show their rows through the buffer", () => {
  const screen = createScreen();
  screen.feed("\x1b[1;1H\u203a DeepSeek V4.1 Flash Fast \u2022 high\n  Muse Spark 1.3 \u2022 high\n1/5 hours remaining");
  const lines = screen.lines();
  assert.ok(lines[0].startsWith("\u203a"));
  assert.match(screen.text(), /1\/5 hours remaining/u);
});
