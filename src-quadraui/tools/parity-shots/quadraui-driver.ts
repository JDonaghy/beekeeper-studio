// Screenshots the quadraui shell's native window on every parity screen
// into `parity/<screen>/quadraui.png`.
//
// Each screen is its own process: `scene.ts <screen>` drives a fresh shell to
// that screen in-process (by widget id and text, see `scenes.ts`) and only
// then opens the native window, so nothing here clicks at a pixel position.
// Every process runs on a throwaway `Xvfb` display sized to the window, with
// `HOME` pointed at a temp directory, so neither the operator's screen nor
// their real app db is touched.

import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startXvfb } from "./xvfb.ts";
import { placeWindow, sleep, waitForWindow } from "./window.ts";
import { captureWindow } from "./capture.ts";
import { SCREENS, SRC_QUADRAUI_DIR, WINDOW_HEIGHT, WINDOW_WIDTH, screenDir } from "./config.ts";

const NODE_BIN = process.execPath;
const TSX_CLI = path.join(SRC_QUADRAUI_DIR, "node_modules", "tsx", "dist", "cli.mjs");
const TSCONFIG_PATH = path.join(SRC_QUADRAUI_DIR, "..", "apps", "studio", "tsconfig.json");
const WINDOW_TITLE = "Beekeeper (quadraui)";

/** A blank (all one colour) 1280x800 PNG is about 3 KB; any real frame is far larger. */
const BLANK_PNG_MAX_BYTES = 8000;

/**
 * Captures until two consecutive frames are identical and not blank, so a
 * screenshot never lands before the window's first paint or mid-reflow.
 * A cold start (tsx compiling, appdb migrations) can take several seconds.
 */
async function captureSettled(display: string, windowId: string, outFile: string, timeoutMs = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let previous: Buffer | null = null;
  for (;;) {
    await captureWindow(display, windowId, outFile);
    const current = fs.readFileSync(outFile);
    if (current.length > BLANK_PNG_MAX_BYTES && previous && current.equals(previous)) return;
    if (Date.now() > deadline) throw new Error(`${outFile}: window never settled on a painted frame within ${timeoutMs}ms`);
    previous = current;
    await sleep(700);
  }
}

export async function captureQuadraui(log: (msg: string) => void): Promise<void> {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "parity-quadraui-home-"));
  const env = {
    ...process.env,
    HOME: homeDir,
    TSX_TSCONFIG_PATH: TSCONFIG_PATH,
    BKS_QUADRAUI_LOG: path.join(homeDir, "quadraui.log"),
  };
  const xvfb = await startXvfb(WINDOW_WIDTH, WINDOW_HEIGHT);
  try {
    for (const screen of SCREENS.filter((s) => s.quadraui)) {
      let child: ChildProcess | null = null;
      try {
        log(`Screen: ${screen.id}`);
        child = spawn(NODE_BIN, [TSX_CLI, "tools/parity-shots/scene.ts", screen.id], {
          cwd: SRC_QUADRAUI_DIR,
          env: { ...env, DISPLAY: xvfb.display },
          stdio: "ignore",
        });
        const windowId = await waitForWindow(xvfb.display, WINDOW_TITLE, 60000);
        await placeWindow(xvfb.display, windowId, WINDOW_WIDTH, WINDOW_HEIGHT);
        await captureSettled(xvfb.display, windowId, path.join(screenDir(screen.id), "quadraui.png"));
      } finally {
        if (child) {
          const exited = new Promise((resolve) => child!.once("exit", resolve));
          child.kill();
          await exited;
        }
      }
    }
  } finally {
    await xvfb.stop();
    fs.rmSync(homeDir, { recursive: true, force: true });
  }
}
