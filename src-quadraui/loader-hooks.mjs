// Node ESM resolver hook: beekeeper-studio's source uses bare-specifier
// path aliases (`@/...`, `@shared/...`, `@bksLogger`) that only exist
// because Vite/webpack rewrite them at bundle time. Running the source
// directly with Node (no bundler) needs the same rewrite done here instead.
//
// `@bksLogger` deliberately resolves to `lib/log/mainLogger.ts`, not the
// `rendererLogger.ts` that apps/studio's own vite.config.mjs aliases it to
// for the browser bundle — rendererLogger imports `electron-log/renderer`
// and reads `import.meta.env` (Vite-injected, not present under plain
// Node), neither of which applies to this single-process quadraui app.
// mainLogger.ts is the Electron-main-process-shaped one, which is exactly
// the context a single quadraui process collapses into.

import path from "node:path";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const EXTENSION_CANDIDATES = ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.js"];

/** Aliased specifiers arrive with no extension (`@shared/lib/dialects/models`,
 * mirroring the source's own extension-less relative imports) — unlike a
 * plain relative import, a rewritten absolute URL handed to `nextResolve`
 * does NOT get Node's own TS-aware extension probing, so this hook has to
 * do it itself. */
function resolveWithExtension(absPath) {
  for (const ext of EXTENSION_CANDIDATES) {
    if (fs.existsSync(absPath + ext) && fs.statSync(absPath + ext).isFile()) {
      return absPath + ext;
    }
  }
  return absPath;
}

const studioSrc = path.resolve(import.meta.dirname, "../apps/studio/src");

const ALIASES = [
  ["@shared/", path.join(studioSrc, "shared") + path.sep],
  ["@commercial/", path.resolve(studioSrc, "../src-commercial") + path.sep],
  ["@bksLogger", path.join(studioSrc, "lib/log/mainLogger.ts")],
  ["@/", studioSrc + path.sep],
];

const electronShimPath = path.join(import.meta.dirname, "electron-shim.ts");

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "electron") {
    return nextResolve(pathToFileURL(electronShimPath).href, context);
  }
  for (const [prefix, target] of ALIASES) {
    if (specifier === prefix || specifier.startsWith(prefix)) {
      const rest = specifier === prefix ? "" : specifier.slice(prefix.length);
      const resolved = specifier === prefix ? target : path.join(target, rest);
      return nextResolve(pathToFileURL(resolveWithExtension(resolved)).href, context);
    }
  }
  return nextResolve(specifier, context);
}
