// Drives the upstream Electron app through the same screens, screenshotting
// each into `parity/<screen>/electron.png`.
//
// Unlike `quadraui-driver.ts`, this does not click through fixed pixel
// coordinates: this script has no way to tune or verify them against the
// real Vue app's own layout (see the README's "Known limitations" --
// `apps/studio` does not build in every environment this tool runs in,
// and CLAUDE.md rules out changing it to make capturing easier). Instead
// it automates only what is generic and keyboard-driven (launching the
// app, isolating its profile directory, sizing/placing its window, Quick
// Search's documented `Ctrl+P` accelerator -- see `apps/studio/src/
// common/menus/MenuItems.ts`'s `quickSearch` entry) and pauses for a
// human to drive the rest: get the fixture connected, the query run, the
// table opened, exactly the "or document a manual step" this tool's
// issue calls for.

import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { placeWindow, pressKey, sleep, waitForWindow } from "./window.ts";
import { captureWindow } from "./capture.ts";
import { FIXTURE_DB_PATH, REPO_ROOT, WINDOW_HEIGHT, WINDOW_WIDTH, type ScreenId, screenDir } from "./config.ts";

const WINDOW_TITLE = "Beekeeper Studio";

function waitForEnter(prompt: string): Promise<void> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(`${prompt}\nPress Enter when ready... `, () => { rl.close(); resolve(); }));
}

/**
 * Three of these five screens need a human driving the app (see this
 * file's own doc), so -- unlike `quadraui-driver.ts`, which runs
 * headless on its own throwaway `Xvfb` -- this runs on `display` (your
 * real `DISPLAY` by default): the window actually appears on your screen
 * for you to click through.
 */
export async function captureElectron(log: (msg: string) => void, display = process.env.DISPLAY): Promise<void> {
  if (!display) throw new Error("No DISPLAY set, and the Electron capture needs a real, visible display to drive by hand.");
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "parity-electron-home-"));
  const env = { ...process.env, HOME: profileDir, XDG_CONFIG_HOME: path.join(profileDir, ".config") };

  let child: ChildProcess | null = null;
  try {
    log(`Starting \`pnpm -F beekeeper-studio electron:serve\` on ${display} (this builds the dev bundle first -- can take a few minutes)...`);
    child = spawn("pnpm", ["-F", "beekeeper-studio", "electron:serve"], {
      cwd: REPO_ROOT,
      env: { ...env, DISPLAY: display },
      stdio: "inherit",
    });

    const windowId = await waitForWindow(display, WINDOW_TITLE, 10 * 60 * 1000);
    await placeWindow(display, windowId, WINDOW_WIDTH, WINDOW_HEIGHT);
    await sleep(500);

    const shoot = (id: ScreenId) => captureWindow(display, windowId, path.join(screenDir(id), "electron.png"));

    await waitForEnter(
      `Open "${FIXTURE_DB_PATH}" as a new SQLite connection, but do not connect yet, for the connections screen.`,
    );
    log("Screen: connections");
    await shoot("connections");

    await waitForEnter(
      "Connect, expand the `customers` table in the sidebar, and run `select * from customers` in a query tab so its results show.",
    );
    log("Screen: workspace");
    await shoot("workspace");

    await waitForEnter("Open the `customers` table from the sidebar as its own tab.");
    log("Screen: table-tab");
    await shoot("table-tab");

    log("Opening quick search (Ctrl+P)...");
    await pressKey(display, windowId, "ctrl+p");
    await sleep(500);
    log("Screen: quick-search");
    await shoot("quick-search");
    await pressKey(display, windowId, "Escape");

    await waitForEnter("Right-click the `customers` row in the sidebar so its context menu is open.");
    log("Screen: context-menu");
    await shoot("context-menu");
  } finally {
    child?.kill();
    fs.rmSync(profileDir, { recursive: true, force: true });
  }
}
