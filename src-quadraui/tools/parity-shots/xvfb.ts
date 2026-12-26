// Starts/stops a throwaway `Xvfb` display sized exactly to the apps'
// window (see `config.ts`'s `WINDOW_WIDTH`/`WINDOW_HEIGHT`), so capturing
// never touches whatever is actually on the operator's real screen and
// never has to fight other windows for the one it wants. No window
// manager runs on it -- `window.ts`'s `xdotool`-based resize/move talks
// to X directly and does not need one, and the fixed, un-decorated
// geometry an app gets by default under a WM-less display is exactly
// what a reproducible screenshot wants anyway.

import { type ChildProcess, spawn } from "node:child_process";
import net from "node:net";

export interface XvfbHandle {
  display: string;
  process: ChildProcess;
  stop(): Promise<void>;
}

async function isDisplayFree(displayNumber: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socketPath = `/tmp/.X11-unix/X${displayNumber}`;
    const socket = net.connect(socketPath);
    socket.once("connect", () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("error", () => resolve(true));
  });
}

async function pickFreeDisplayNumber(): Promise<number> {
  for (let n = 90; n < 200; n++) {
    if (await isDisplayFree(n)) return n;
  }
  throw new Error("No free X display number found in :90-:199");
}

export async function startXvfb(width: number, height: number): Promise<XvfbHandle> {
  const displayNumber = await pickFreeDisplayNumber();
  const display = `:${displayNumber}`;
  const proc = spawn("Xvfb", [display, "-screen", "0", `${width}x${height}x24`, "-nolisten", "tcp"], {
    stdio: "ignore",
  });
  const exitBeforeReady = new Promise<never>((_, reject) => {
    proc.once("exit", (code) => reject(new Error(`Xvfb ${display} exited early with code ${code}`)));
  });
  const ready = new Promise<void>((resolve) => {
    // No readiness event to wait on; the socket file appearing is the
    // real signal, but a short fixed wait is simpler and Xvfb is fast.
    setTimeout(resolve, 500);
  });
  await Promise.race([ready, exitBeforeReady]);

  return {
    display,
    process: proc,
    async stop() {
      proc.kill();
      await new Promise<void>((resolve) => {
        if (proc.exitCode !== null || proc.signalCode !== null) {
          resolve();
          return;
        }
        proc.once("exit", () => resolve());
      });
    },
  };
}
