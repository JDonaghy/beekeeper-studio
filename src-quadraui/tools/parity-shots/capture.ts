// Screenshots exactly the app window's own rectangle (position + size,
// from `xdotool getwindowgeometry`) off a given `DISPLAY`, cropping out
// anything else on that display -- see `capture.py`'s own doc for why
// that grab is a Python one-liner rather than a second window.ts helper.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import fs from "node:fs";

const execFileAsync = promisify(execFile);

async function windowGeometry(display: string, windowId: string): Promise<{ x: number; y: number; width: number; height: number }> {
  const { stdout } = await execFileAsync("xdotool", ["getwindowgeometry", "--shell", windowId], {
    env: { ...process.env, DISPLAY: display },
  });
  const vars: Record<string, string> = {};
  for (const line of stdout.trim().split("\n")) {
    const [key, value] = line.split("=");
    if (key) vars[key] = value;
  }
  return { x: Number(vars.X), y: Number(vars.Y), width: Number(vars.WIDTH), height: Number(vars.HEIGHT) };
}

export async function captureWindow(display: string, windowId: string, outFile: string): Promise<void> {
  const { x, y, width, height } = await windowGeometry(display, windowId);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  await execFileAsync("python3", [path.join(__dirname, "capture.py"), display, String(x), String(y), String(width), String(height), outFile]);
}
