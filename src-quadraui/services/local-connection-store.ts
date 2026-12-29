// In-process `ConnectionStore` over the studio's own GPL app database
// (TypeORM + the `SavedConnection` entity), unmodified -- opened and
// migrated the same way (`common/appdb/Connection`, `migration/index`) as
// the Electron build, and (see `resolveDefaultDbPath` below) at the same
// real per-user path by default, though not literally the Electron build's
// own db file: this shell runs outside Electron, so there's no shared
// `userData` directory to point at -- the shim's own convention
// (`electron-shim.ts`) stands in for it.

import type { ConnectionDriver, ConnectionInput, ConnectionRecord, ConnectionStore, ConnectionSummary } from "./connection-store.ts";

const path = require("node:path");

require("../studio-runtime.ts");

// `class-validator` is a direct dependency of `apps/studio`, not of this
// package -- a bare `import("class-validator")` here would resolve from
// this file's own location (`src-quadraui/node_modules`, then the repo
// root's), finding nothing. Resolving it as `apps/studio` itself would
// (its own `node_modules`) and importing that resolved path sidesteps
// that, the same way `studio-runtime.ts`'s alias table sidesteps it for
// `@/`-prefixed specifiers.
const classValidatorPath = require.resolve("class-validator", { paths: [path.resolve(__dirname, "../../apps/studio")] });

// Only one appdb `DataSource` is ever open at a time: TypeORM's
// `BaseEntity` (what `SavedConnection` extends) binds its static
// `find`/`save`/... methods to whichever `DataSource` was initialized
// most recently, process-wide -- the same single-global-connection shape
// the real Electron main process uses. Switching `dbPath` (only tests do
// this, for a fresh temp file per case) disconnects the old one first so
// a stale binding can't serve a different store's rows.
let _appDb: { dbPath: string; ready: Promise<InstanceType<typeof import("@/common/appdb/Connection").default>> } | null = null;

async function ensureAppDb(dbPath: string) {
  if (_appDb && _appDb.dbPath === dbPath) return _appDb.ready;
  if (_appDb) await closeAppDb();
  // `entry` (not the module-level `_appDb`) is what the `catch` clears --
  // if a *later* call already replaced `_appDb` with a different path's
  // entry by the time this one rejects, that newer entry must survive.
  const entry: { dbPath: string; ready: Promise<InstanceType<typeof import("@/common/appdb/Connection").default>> } = { dbPath, ready: null as unknown as Promise<never> };
  entry.ready = (async () => {
    try {
      const Connection = (await import("@/common/appdb/Connection")).default;
      const Migration = (await import("@/migration/index")).default;
      const connection = new Connection(dbPath);
      await connection.connect();
      await new Migration(connection, process.env.NODE_ENV).run();
      return connection;
    } catch (err) {
      if (_appDb === entry) _appDb = null;
      throw err;
    }
  })();
  _appDb = entry;
  await entry.ready;
  return entry.ready;
}

/** Closes the currently-open appdb, if any. Exported for test teardown -- the real app never calls this; its one appdb stays open for the process lifetime. */
export async function closeAppDb(): Promise<void> {
  if (!_appDb) return;
  const current = _appDb;
  _appDb = null;
  const connection = await current.ready;
  await connection.disconnect();
}

type SavedConnectionRow = {
  id: number;
  name: string;
  connectionType: ConnectionDriver | null;
  host: string | null;
  port: number | null;
  username: string | null;
  defaultDatabase: string | null;
  ssl: boolean;
  password: string | null;
  rememberPassword: boolean;
  defaultPort: number | null;
  save(): Promise<unknown>;
  remove(): Promise<unknown>;
};

function toSummary(row: SavedConnectionRow): ConnectionSummary {
  return { id: row.id, name: row.name, driver: row.connectionType ?? "sqlite" };
}

function toRecord(row: SavedConnectionRow): ConnectionRecord {
  const summary = toSummary(row);
  if (summary.driver === "sqlite") {
    return { ...summary, rememberPassword: row.rememberPassword, path: row.defaultDatabase ?? "" };
  }
  return {
    ...summary,
    rememberPassword: row.rememberPassword,
    host: row.host ?? undefined,
    port: row.port ?? undefined,
    user: row.username ?? undefined,
    database: row.defaultDatabase ?? undefined,
    ssl: row.ssl,
    // `rememberPassword: false` has already cleared this column (the
    // model's own `maybeClearPasswords` hook, run on every save) -- read
    // straight through rather than re-deciding it here.
    password: row.password ?? undefined,
  };
}

function applyInput(row: SavedConnectionRow, input: ConnectionInput): void {
  row.name = input.name;
  row.connectionType = input.driver;
  row.rememberPassword = input.rememberPassword;
  if (input.driver === "sqlite") {
    row.defaultDatabase = input.path ?? "";
  } else {
    row.host = input.host ?? "localhost";
    row.port = input.port ?? row.defaultPort;
    row.username = input.user ?? null;
    row.defaultDatabase = input.database ?? null;
    row.ssl = input.ssl ?? false;
    row.password = input.password ?? null;
  }
}

/**
 * The real per-user data directory, resolved the same way the Electron
 * build's `e.app.getPath("userData")` would be -- via the shim that stands
 * in for it here (`electron-shim.ts`), not a literal of that convention,
 * so there's one place that knows it.
 */
function realUserDataDir(): string {
  return require("electron").app.getPath("userData");
}

/**
 * The default `dbPath` (and, as a side effect, encryption-key location)
 * this store falls back to when nothing explicit is given -- `main.ts`
 * calls `createLocalConnectionStore()` bare.
 *
 * `mainPlatformInfo()` only resolves `userDirectory`/`appDbPath` through
 * `e.app.getPath("userData")` (a real per-user directory) when `testMode`
 * is false. `studio-runtime.ts` forces `TEST_MODE=1` on every process that
 * loads this file -- including a plain `tsx main.ts` run -- for an
 * unrelated reason (it's also what points `resolveConfigDir()` at this
 * repo's own config files instead of the bundled Electron build's), so
 * `platformInfo.appDbPath` always comes back cwd-relative (`./tmp/app.db`)
 * here, never the real path; a different cwd means a different "saved
 * connections" list, and `common/encryption_key.ts` writes its key next to
 * it in the same throwaway `./tmp`.
 *
 * Patch the mutable `platformInfo` singleton with the real directory
 * instead, before anything reads it -- in particular `encryption_key.ts`,
 * which reads `platformInfo.userDirectory` once, at its own module-load
 * time. `model()` is the first place in this file, and (for a plain `tsx
 * main.ts` run, where the connections list loads before any DB connect
 * that would pull in `encryption_key.ts` via `azure.ts`/`token_cache.ts`)
 * in the whole process, that touches an appdb or platform_info module, so
 * this always lands first.
 */
export async function resolveDefaultDbPath(): Promise<string> {
  const platformInfo = (await import("@/common/platform_info")).default;
  if (platformInfo.testMode) {
    const realUserDirectory = realUserDataDir();
    platformInfo.userDirectory = realUserDirectory;
    platformInfo.appDbPath = path.join(realUserDirectory, "app.db");
  }
  return platformInfo.appDbPath;
}

/**
 * Opens (or reuses) the one appdb at `dbPath`, defaulting to the real
 * per-user one (`resolveDefaultDbPath`). Every local store calls this
 * before touching a model, so they all share one database.
 */
export async function openAppDb(dbPath?: string): Promise<void> {
  await ensureAppDb(dbPath ?? (await resolveDefaultDbPath()));
}

/** `dbPath` defaults to the real per-user app db (`resolveDefaultDbPath`); tests pass a temp file or `:memory:`. */
export function createLocalConnectionStore(dbPath?: string): ConnectionStore {
  async function model() {
    await openAppDb(dbPath);
    return (await import("@/common/appdb/models/saved_connection")).SavedConnection;
  }

  async function validate(row: SavedConnectionRow) {
    const { validate: classValidate } = await import(classValidatorPath);
    const errors = await classValidate(row);
    if (errors.length > 0) {
      throw new Error(errors.map((e) => Object.values(e.constraints ?? {}).join(", ")).join("; "));
    }
  }

  return {
    async list() {
      const SavedConnection = await model();
      const rows: SavedConnectionRow[] = await SavedConnection.find({ order: { name: "ASC" } });
      return rows.map(toSummary);
    },
    async get(id: number) {
      const SavedConnection = await model();
      const row: SavedConnectionRow | null = await SavedConnection.findOneBy({ id });
      return row ? toRecord(row) : null;
    },
    async save(input: ConnectionInput & { id?: number }) {
      const SavedConnection = await model();
      const row: SavedConnectionRow = input.id ? ((await SavedConnection.findOneBy({ id: input.id })) ?? new SavedConnection()) : new SavedConnection();
      applyInput(row, input);
      await validate(row);
      await row.save();
      return toRecord(row);
    },
    async remove(id: number) {
      const SavedConnection = await model();
      const row: SavedConnectionRow | null = await SavedConnection.findOneBy({ id });
      if (row) await row.remove();
    },
  };
}
