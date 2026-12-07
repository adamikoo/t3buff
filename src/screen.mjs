/**
 * A minimal terminal screen buffer.
 *
 * The Freebuff CLI is a full-screen TUI drawn with cursor-positioning escapes,
 * so its stdout is a stream of frames rather than lines. Reading what it shows
 * (the model picker's rows, the footer naming the current model) means applying
 * those escapes to a grid first. Only the sequences the CLI emits are handled;
 * everything else is dropped, never treated as text.
 */
export function createScreen({ rows = 64, cols = 240 } = {}) {
  const grid = Array.from({ length: rows }, () => Array(cols).fill(" "));
  let row = 0;
  let col = 0;
  let pending = "";

  const clamp = (value, max) => Math.max(0, Math.min(max, value));

  function put(character) {
    if (row < rows && col < cols) grid[row][col] = character;
    col += 1;
    if (col >= cols) {
      col = 0;
      row = clamp(row + 1, rows - 1);
    }
  }

  function eraseLine(mode) {
    if (row >= rows) return;
    const from = mode === 1 ? 0 : mode === 2 ? 0 : col;
    const to = mode === 1 ? col : cols - 1;
    for (let index = from; index <= to && index < cols; index += 1) grid[row][index] = " ";
  }

  function eraseDisplay(mode) {
    if (mode === 2 || mode === 3) {
      for (const line of grid) line.fill(" ");
      return;
    }
    eraseLine(0);
    const from = mode === 1 ? 0 : row + 1;
    const to = mode === 1 ? row - 1 : rows - 1;
    for (let index = Math.max(0, from); index <= to; index += 1) grid[index].fill(" ");
  }

  function applyCsi(raw) {
    const final = raw.at(-1);
    const params = raw
      .slice(0, -1)
      .replace(/^[?>=!]/, "")
      .split(";")
      .map((part) => (part === "" ? null : Number(part)));
    const first = params[0] ?? null;
    switch (final) {
      case "H":
      case "f":
        row = clamp((first ?? 1) - 1, rows - 1);
        col = clamp((params[1] ?? 1) - 1, cols - 1);
        return;
      case "A":
        row = clamp(row - (first ?? 1), rows - 1);
        return;
      case "B":
        row = clamp(row + (first ?? 1), rows - 1);
        return;
      case "C":
        col = clamp(col + (first ?? 1), cols - 1);
        return;
      case "D":
        col = clamp(col - (first ?? 1), cols - 1);
        return;
      case "G":
        col = clamp((first ?? 1) - 1, cols - 1);
        return;
      case "J":
        eraseDisplay(first ?? 0);
        return;
      case "K":
        eraseLine(first ?? 0);
        return;
      default:
        // SGR, modes, device reports and queries change no text.
        return;
    }
  }

  function feed(chunk) {
    pending += chunk;
    let index = 0;
    while (index < pending.length) {
      const character = pending[index];
      if (character === "\x1b") {
        const next = pending[index + 1];
        if (next === undefined) break;
        if (next === "[") {
          const end = pending.slice(index + 2).search(/[@-~]/);
          if (end < 0) break;
          applyCsi(pending.slice(index + 2, index + 2 + end + 1));
          index += 2 + end + 1;
          continue;
        }
        if (next === "]" || next === "P" || next === "_" || next === "^") {
          const bel = pending.indexOf("\x07", index + 2);
          const st = pending.indexOf("\x1b\\", index + 2);
          const ends = [bel, st].filter((value) => value >= 0);
          if (ends.length === 0) break;
          const end = Math.min(...ends);
          index = end + (end === bel ? 1 : 2);
          continue;
        }
        index += 2;
        continue;
      }
      if (character === "\r") {
        col = 0;
        index += 1;
        continue;
      }
      if (character === "\n") {
        row = clamp(row + 1, rows - 1);
        index += 1;
        continue;
      }
      if (character === "\b") {
        col = clamp(col - 1, cols - 1);
        index += 1;
        continue;
      }
      if (character === "\t") {
        col = clamp(col + 8, cols - 1);
        index += 1;
        continue;
      }
      if (character < " ") {
        index += 1;
        continue;
      }
      put(character);
      index += 1;
    }
    pending = pending.slice(index);
  }

  return {
    feed,
    get rowCount() {
      return rows;
    },
    /** The visible text, one line per row, trailing blanks removed. */
    text() {
      const lines = grid.map((line) => line.join("").replace(/\s+$/u, ""));
      while (lines.length > 0 && lines.at(-1) === "") lines.pop();
      return lines.join("\n");
    },
    /** The rows of one drawn frame, each trimmed, blanks dropped. */
    lines() {
      return this.text()
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
    },
  };
}
