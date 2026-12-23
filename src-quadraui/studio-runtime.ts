// Lets plain Node load the studio's own source, unbundled. Requiring this
// module installs, once per process: the Electron-only globals that source
// reads, tsx's TypeScript transform, the Vite path aliases (`@/`,
// `@shared/`, `@bksLogger`) for both `require()` and `import()`, and the
// `electron` shim.
//
// Only the local service implementations require it. The UI never does, so
// a build that talks to a remote service carries none of this.

const Module = require("node:module");
const { register } = Module;
const { pathToFileURL } = require("node:url");
const fs = require("node:fs");
const path = require("node:path");

// `process.resourcesPath` is an Electron-injected field (the packaged
// app's extra_resources dir) with no plain-Node equivalent;
// `mainPlatformInfo.ts` reads it unconditionally once `TEST_MODE`/
// `isPackaged` push it down that branch. Not a real resources dir for
// this app yet — just enough of a string for `path.resolve()` not to
// throw on `undefined`.
if (!(process as any).resourcesPath) {
  (process as any).resourcesPath = path.join(__dirname, "extra_resources");
}

// `platformInfo.testMode` (gated on this env var) is also what makes
// `resolveConfigDir()` in `common/bksConfig/mainBksConfig.ts` point at the
// package root (where `default.config.ini`/`system.config.ini` actually
// live) instead of `src/common/` (where they'd live if this were the real
// bundled dev build, which copies them there) — load-bearing for config
// loading to find real files, not an artifact of testing specifically.
if (!process.env.TEST_MODE) {
  process.env.TEST_MODE = "1";
}

// tsx's loader does a REAL TypeScript transform (parameter properties,
// enums, etc.), not just erasure — beekeeper-studio's own source hits
// syntax Node's native strip-only mode rejects ("TypeScript parameter
// property is not supported in strip-only mode"). `tsx/esm` itself refuses
// in-process `module.register()` ("must be loaded with --import"); its own
// `esm/api` entry is the sanctioned in-process alternative.
require("tsx/esm/api").register();
// tsx's CJS-side patch handles extension-less relative requires nested
// inside tsx-transformed files (e.g. `./models` resolving to `models.ts`)
// — the alias-rewriting patch below only covers the `@/`-style prefixes,
// not every plain relative import in the dependency tree.
require("tsx/cjs");

// `loader-hooks.mjs` rewrites `@/`/`@shared/`/`@bksLogger` for the ESM
// `import()` path. But tsx transforms these ESM source files to CJS
// output, so Node loads them via `require()` under the hood — and their
// OWN nested `@shared/...`-style imports become plain CJS `require()`
// calls, which the ESM resolve hook never sees. Same alias table, applied
// to `Module._resolveFilename` directly, covers that path too.
const studioSrc = path.resolve(__dirname, "../apps/studio/src");
const CJS_ALIASES = [
  ["@shared/", path.join(studioSrc, "shared") + path.sep],
  ["@commercial/", path.resolve(studioSrc, "../src-commercial") + path.sep],
  ["@bksLogger", path.join(studioSrc, "lib/log/mainLogger.ts")],
  ["@/", studioSrc + path.sep],
];
const EXTENSION_CANDIDATES = ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.js"];
function resolveWithExtension(absPath: string): string {
  for (const ext of EXTENSION_CANDIDATES) {
    if (fs.existsSync(absPath + ext) && fs.statSync(absPath + ext).isFile()) return absPath + ext;
  }
  return absPath;
}
const electronShimPath = path.join(__dirname, "electron-shim.ts");
const origResolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request: string, ...rest: unknown[]) {
  if (request === "electron") {
    return origResolveFilename.call(this, electronShimPath, ...rest);
  }
  for (const [prefix, target] of CJS_ALIASES) {
    if (request === prefix || request.startsWith(prefix)) {
      const restPath = request === prefix ? "" : request.slice(prefix.length);
      const resolved = request === prefix ? target : path.join(target, restPath);
      return origResolveFilename.call(this, resolveWithExtension(resolved), ...rest);
    }
  }
  return origResolveFilename.call(this, request, ...rest);
};

register("./loader-hooks.mjs", pathToFileURL(__filename));

module.exports = {};
