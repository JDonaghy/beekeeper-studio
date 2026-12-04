// A plain `require('electron')` under plain Node resolves to the real
// `electron` npm package, which — when NOT actually running inside the
// Electron binary — exports a bare string (the path to the downloaded
// Electron executable), not the API object. Anything that then reads
// `electron.app.isPackaged` (electron-log/main does, during its own
// module-load-time setup) crashes on `app` being undefined, not on
// `isPackaged` itself.
//
// This is second-order Electron coupling: `mainLogger.ts`'s own imports
// are Electron-free (`electron-log/main`, `path`, `./redact`), but
// `electron-log` itself reaches into a live Electron main process. A shim
// is the honest fix — not patching `mainLogger.ts`, not dropping it for a
// plain console logger, but supplying the one thing a single-process
// quadraui app genuinely doesn't have: a real Electron `app` singleton.
//
// Deliberately NOT a permissive "return a no-op for anything unknown"
// proxy: a first attempt at that made every unset property (ipcRenderer,
// ipcMain, contextBridge, ...) truthy, which wrongly satisfied Electron's
// own `if (electron.ipcRenderer)`-style capability checks (electron-log's
// preload script bootstraps real IPC listeners the moment that looks
// truthy) — breaking the exact feature-detection idiom Electron code
// relies on. Unset means undefined, full stop; grow this object with real
// fields only as a concrete error names the next one actually needed —
// same incremental, verified approach as the rest of this port.

const path = require("node:path");
const os = require("node:os");

const userDataDir = path.join(os.homedir(), ".beekeeper-quadraui");

const app = {
  isPackaged: false,
  runningUnderARM64Translation: false,
  getLocale(): string {
    return (
      process.env.LANG?.split(".")[0]?.replace("_", "-") ?? "en-US"
    );
  },
  getPath(name: string): string {
    return path.join(userDataDir, name);
  },
  getVersion(): string {
    return "0.0.0-quadraui";
  },
  getName(): string {
    return "beekeeper-quadraui";
  },
  getAppPath(): string {
    return process.cwd();
  },
  whenReady(): Promise<void> {
    return Promise.resolve();
  },
  on(): void {},
  once(): void {},
};

module.exports = { app };
