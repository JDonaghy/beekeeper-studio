// Milestone 1: connect to a SQLite file, run a query, see real rows —
// three widgets (path field + Connect, query field + Run, results table),
// no Vue, no Electron. See the milestone scope discussion for what's
// deliberately out: no other DB driver, no file-picker dialog (blocked by
// quadraui#3239), no saved connections, no packaging.
//
// Now wired to the REAL `apps/studio/src/lib/db/clients/sqlite.ts`
// `SqliteClient`, unmodified — not a direct better-sqlite3 call anymore.
// That file (and its transitive deps) use Vite-only bare-specifier path
// aliases (`@/`, `@shared/`, `@bksLogger`) that only exist at bundle time;
// `loader-hooks.mjs` rewrites them for plain Node via the ESM `resolve`
// hook, registered below before anything imports through them. Those
// source files use `import`/`export`, so Node treats them as ES modules —
// hence `await import(...)` here rather than `require()`.
//
// Deliberately NOT using `src-commercial/backend/lib/db/client.ts`'s
// `createConnection` factory (keyed by `server.config.client` across every
// DB driver) — SqliteClient is constructed directly, since M1 is SQLite
// only and the commercial tree is out of scope.
//
//     node main.ts [--tui|--native]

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

const { App, Button, Column, Row, Table, Text, TextField } = require("@quadraui/node/app");

// tsx's registration above also hooks plain `require()` of `.ts` files and
// wraps CJS `module.exports` in `{ __esModule, default }`, so this can't
// destructure `createNativeServices` directly off the require() result
// the way it could before tsx was in the picture.
const _native = require("./native.ts");
const createNativeServices = _native.createNativeServices ?? _native.default.createNativeServices;

function cell(text: string) {
  return { spans: [{ text, fg: null, bg: null }] };
}

/** Minimal `IDbConnectionServer`/`IDbConnectionDatabase` shape `SqliteClient`
 * and `BasicDatabaseClient` actually read (`server.config.client`,
 * `server.config.readOnlyMode`, `server.config.options.createDatabaseFile`,
 * `server.db[...]` in `disconnect()`, `database.database`/`.connecting`/
 * `.connected`) — read from the source directly rather than guessed. */
async function makeSqliteClient(dbPath: string) {
  const { SqliteClient } = await import("@/lib/db/clients/sqlite.ts");
  const server = {
    config: { client: "sqlite", readOnlyMode: false, options: {} },
    db: {},
  };
  const database = { database: dbPath, connecting: false, connected: false };
  return new SqliteClient(server, database);
}

class BeekeeperQuadraui {
  app: InstanceType<typeof App>;
  native: ReturnType<typeof createNativeServices>;

  dbPath = "";
  query = "select sqlite_version() as version;";
  status = "Not connected";

  client: Awaited<ReturnType<typeof makeSqliteClient>> | null = null;
  columns: string[] = [];
  rows: unknown[][] = [];

  constructor(width = 100, height = 30) {
    this.app = new App(width, height, { view: () => this._view() });
    this.native = createNativeServices(this.app.qui);
  }

  // Both fire-and-forget: `SqliteClient.connect()`/`.executeQuery()` are
  // real async methods now, but Button's `onClick`/TextField's `onSubmit`
  // are typed `() => void` — same pattern as the framework's own
  // `sample_app.ts` (`_confirmDelete`'s `.then()`), relying on the next
  // render pass to pick up the mutated `status`/`columns`/`rows`.
  private _connect(): void {
    this.status = "Connecting...";
    makeSqliteClient(this.dbPath)
      .then(async (client) => {
        await client.connect();
        this.client = client;
        this.status = `Connected: ${this.dbPath}`;
      })
      .catch((err: Error) => {
        this.client = null;
        this.status = `Connect failed: ${err.message}`;
      });
  }

  private _run(): void {
    if (!this.client) {
      this.status = "Not connected";
      return;
    }
    this.status = "Running...";
    this.client
      .executeQuery(this.query)
      .then((results: Array<{ fields: { name: string }[]; rows: Record<string, unknown>[]; rowCount: number | null }>) => {
        const result = results[0];
        if (!result) {
          this.columns = [];
          this.rows = [];
          this.status = "No result";
          return;
        }
        this.columns = result.fields.map((f) => f.name);
        this.rows = result.rows.map((row) => this.columns.map((c) => row[c]));
        this.status = `${result.rowCount ?? this.rows.length} row(s)`;
      })
      .catch((err: Error) => {
        this.status = `Query failed: ${err.message}`;
      });
  }

  private _view() {
    const connectRow = Row([
      TextField(this.dbPath, {
        id: "db:path",
        placeholder: "/path/to/database.sqlite",
        onChange: (v: string) => (this.dbPath = v),
        onSubmit: () => this._connect(),
      }),
      Button("Connect", { id: "db:connect", onClick: () => this._connect() }),
    ]);

    const queryRow = Row([
      TextField(this.query, {
        id: "query:text",
        onChange: (v: string) => (this.query = v),
        onSubmit: () => this._run(),
      }),
      Button("Run", { id: "query:run", onClick: () => this._run() }),
    ]);

    const tableColumns = this.columns.length
      ? this.columns.map((title) => ({ title }))
      : [{ title: "(no results yet)" }];
    const tableRows = this.rows.map((row) => ({
      cells: row.map((v) => cell(v === null || v === undefined ? "NULL" : String(v))),
    }));

    const results = Table(tableColumns, tableRows, { id: "results:table", hasFocus: true });

    return Column([connectRow, queryRow, results, Text(this.status)]);
  }
}

if (require.main === module) {
  const bq = new BeekeeperQuadraui();
  const args = new Set(process.argv.slice(2));
  if (args.has("--tui")) {
    bq.app.runTui();
  } else if (args.has("--native")) {
    bq.app.runNative("Beekeeper (quadraui)");
  } else {
    bq.app.step();
    console.log(bq.app.screen());
  }
}

module.exports = { BeekeeperQuadraui };
