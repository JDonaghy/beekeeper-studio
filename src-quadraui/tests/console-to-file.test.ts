// --tui mode sends console output to a log file so it can't draw over the
// screen. Checked in a child process, since the redirect replaces the
// process's own `console`.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("console output goes to the log file, not stdout or stderr", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bq-log-"));
  const logPath = path.join(dir, "tui.log");
  const script = `
    const { redirectConsoleToFile, tuiLogPath } = require(${JSON.stringify(path.join(__dirname, "../console-to-file.ts"))});
    redirectConsoleToFile(tuiLogPath());
    console.log("to-log"); console.error("to-err"); console.warn({ a: 1 });
  `;
  try {
    const r = spawnSync(process.execPath, ["--import", "tsx", "-e", script], {
      env: { ...process.env, BKS_QUADRAUI_LOG: logPath },
      encoding: "utf8",
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "");
    assert.equal(r.stderr, "");
    const log = fs.readFileSync(logPath, "utf8");
    assert.match(log, /to-log/);
    assert.match(log, /to-err/);
    assert.match(log, /a: 1/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
