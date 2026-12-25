// In --tui mode stdout is the screen, so anything printed to it draws over
// the UI. The studio's logger (electron-log, loaded through `@bksLogger` the
// first time a local service touches studio code) keeps the `console.*`
// functions it finds when it loads, and the config loader logs the whole
// default/system/user config through it. Pointing `console` at a log file
// before that happens sends all of it to the file instead.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const METHODS = ["log", "info", "warn", "error", "debug", "trace", "dir"] as const;

/** Where TUI-mode logs go: `$BKS_QUADRAUI_LOG`, else `<tmpdir>/beekeeper-quadraui.log`. */
function tuiLogPath(): string {
  return process.env.BKS_QUADRAUI_LOG || path.join(os.tmpdir(), "beekeeper-quadraui.log");
}

/** Replaces every `console` output method with one that appends to `logPath`. */
function redirectConsoleToFile(logPath: string): void {
  const out = fs.createWriteStream(logPath, { flags: "a" });
  const fileConsole = new console.Console({ stdout: out, stderr: out });
  for (const m of METHODS) {
    (console as any)[m] = fileConsole[m].bind(fileConsole);
  }
}

module.exports = { redirectConsoleToFile, tuiLogPath };
