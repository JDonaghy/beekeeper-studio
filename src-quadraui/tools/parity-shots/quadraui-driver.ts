// Drives `tsx main.ts --native` through the screens `config.ts`'s
// `SCREENS` marks `quadraui: true` for, screenshotting each into
// `parity/<screen>/quadraui.png`.
//
// Coordinates below are pixel positions tuned against this shell's own
// render at `WINDOW_WIDTH`x`WINDOW_HEIGHT` with exactly one saved
// connection (the seeded fixture) and one table (`customers`) in the
// fixture db -- both held fixed by `seed-connection.ts` and
// `test-data/parity/build-fixture.mjs` so these stay valid run to run.
// A UI change that moves the connections list, the SQL editor, or the
// sidebar's first row will need these re-tuned; there is no id-based
// alternative from outside the process the way `tests/*.test.ts`'s
// in-process `harness(bq.app)` gets (see `tui-dump.ts`, which uses
// exactly that instead of pixel coordinates).

import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startXvfb } from "./xvfb.ts";
import { click, doubleClick, placeWindow, pressKey, sleep, typeText, waitForWindow } from "./window.ts";
import { captureWindow } from "./capture.ts";
import { FIXTURE_DB_PATH, SCREENS, SRC_QUADRAUI_DIR, WINDOW_HEIGHT, WINDOW_WIDTH, type ScreenId, screenDir } from "./config.ts";

const NODE_BIN = process.execPath;
const TSX_CLI = path.join(SRC_QUADRAUI_DIR, "node_modules", "tsx", "dist", "cli.mjs");
const TSCONFIG_PATH = path.join(SRC_QUADRAUI_DIR, "..", "apps", "studio", "tsconfig.json");

function runTsx(args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(NODE_BIN, [TSX_CLI, ...args], { cwd: SRC_QUADRAUI_DIR, env, stdio: "inherit" });
    child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`tsx ${args.join(" ")} exited ${code}`))));
    child.once("error", reject);
  });
}

function spawnTsx(args: string[], env: NodeJS.ProcessEnv): ChildProcess {
  return spawn(NODE_BIN, [TSX_CLI, ...args], { cwd: SRC_QUADRAUI_DIR, env, stdio: "ignore" });
}

export async function captureQuadraui(log: (msg: string) => void): Promise<void> {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "parity-quadraui-home-"));
  const env = { ...process.env, HOME: homeDir, TSX_TSCONFIG_PATH: TSCONFIG_PATH };

  log("Seeding a saved connection to the fixture db...");
  await runTsx(["tools/parity-shots/seed-connection.ts", "Parity Fixture", FIXTURE_DB_PATH], env);

  const xvfb = await startXvfb(WINDOW_WIDTH, WINDOW_HEIGHT);
  let child: ChildProcess | null = null;
  try {
    log(`Starting quadraui native app on ${xvfb.display}...`);
    child = spawnTsx(["main.ts", "--native"], { ...env, DISPLAY: xvfb.display });

    const windowId = await waitForWindow(xvfb.display, "Beekeeper (quadraui)");
    await placeWindow(xvfb.display, windowId, WINDOW_WIDTH, WINDOW_HEIGHT);
    // The window exists (and is sized/placed) well before the first real
    // paint lands -- this app's own startup walks ~90 appdb migrations
    // first (see the "Checking migration ..." log lines), which can
    // comfortably outlast a short fixed wait on a loaded machine. A
    // screenshot or click here too early hits a still-black window, or a
    // still-default (not yet selected) form.
    await sleep(3000);

    const shoot = (id: ScreenId) => captureWindow(xvfb.display, windowId, path.join(screenDir(id), "quadraui.png"));

    log("Screen: connections");
    await shoot("connections");

    log("Connecting to the fixture...");
    await click(xvfb.display, windowId, 50, 11); // the seeded "Parity Fixture" row
    await click(xvfb.display, windowId, 1172, 450); // Connect button
    await sleep(1000);

    log("Running a query...");
    await click(xvfb.display, windowId, 400, 120); // the SQL editor
    await typeText(xvfb.display, windowId, "select * from customers");
    await pressKey(xvfb.display, windowId, "ctrl+Return");
    await sleep(500);

    log("Expanding the sidebar table...");
    await click(xvfb.display, windowId, 10, 41); // "customers" row's expand chevron

    log("Screen: workspace");
    await shoot("workspace");

    log("Opening the table tab...");
    await doubleClick(xvfb.display, windowId, 50, 41); // the "customers" row itself
    await sleep(500);

    log("Screen: table-tab");
    await shoot("table-tab");

    const unimplemented = SCREENS.filter((s) => !s.quadraui).map((s) => s.id);
    if (unimplemented.length) {
      log(`Skipping (not implemented in quadraui yet): ${unimplemented.join(", ")}`);
    }
  } finally {
    child?.kill();
    await xvfb.stop();
    fs.rmSync(homeDir, { recursive: true, force: true });
  }
}
