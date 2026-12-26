// Thin wrappers over `xdotool`, the one piece of window control every
// screen driver needs: find the app's window on a given `DISPLAY`, size
// and place it, and send it clicks/keystrokes. Works with no window
// manager running (`xvfb.ts`'s displays have none) -- `xdotool` talks to
// X directly for all of these, it only needs a real WM for
// `windowactivate`, which nothing here calls.
//
// Click/type timing: `--delay 150` between synthetic keystrokes (and a
// short sleep after each click) is tuned against this shell's own native
// backend, which polls for input on a fixed timer (`NATIVE_INPUT_POLL_MS`
// in `@quadraui/node`) rather than queuing it -- faster input drops
// characters instead of queuing them. Electron/Chromium's own input
// queue has no such limit, but the same delay is cheap insurance there
// too.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const KEY_DELAY_MS = 150;

async function xdotool(display: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("xdotool", args, { env: { ...process.env, DISPLAY: display } });
  return stdout;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** `xdotool search --name` takes a POSIX regex, not a literal string -- escapes `title`'s own metacharacters (parens, in "Beekeeper (quadraui)") so a literal window title always matches itself. */
function escapeForRegex(title: string): string {
  return title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Polls `xdotool search` for a window whose title is (or contains) `title`, returning its id. */
export async function waitForWindow(display: string, title: string, timeoutMs = 20000): Promise<string> {
  const pattern = escapeForRegex(title);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const out = await xdotool(display, ["search", "--name", pattern]);
      const id = out.trim().split("\n").find(Boolean);
      if (id) return id;
    } catch {
      // `xdotool search` exits non-zero when nothing matches yet.
    }
    if (Date.now() > deadline) throw new Error(`No window titled "${title}" on ${display} within ${timeoutMs}ms`);
    await sleep(300);
  }
}

export async function placeWindow(display: string, windowId: string, width: number, height: number): Promise<void> {
  await xdotool(display, ["windowsize", windowId, String(width), String(height)]);
  await xdotool(display, ["windowmove", windowId, "0", "0"]);
  await xdotool(display, ["windowfocus", windowId]);
}

export async function click(display: string, windowId: string, x: number, y: number, button = 1): Promise<void> {
  await xdotool(display, ["mousemove", "--window", windowId, String(x), String(y), "click", String(button)]);
  await sleep(700);
}

export async function doubleClick(display: string, windowId: string, x: number, y: number): Promise<void> {
  await xdotool(display, [
    "mousemove",
    "--window",
    windowId,
    String(x),
    String(y),
    "click",
    "--repeat",
    "2",
    "--delay",
    "120",
    "1",
  ]);
  await sleep(300);
}

export async function typeText(display: string, windowId: string, text: string): Promise<void> {
  await xdotool(display, ["type", "--window", windowId, "--delay", String(KEY_DELAY_MS), text]);
  await sleep(300);
}

export async function pressKey(display: string, windowId: string, key: string): Promise<void> {
  await xdotool(display, ["key", "--window", windowId, key]);
  await sleep(300);
}
