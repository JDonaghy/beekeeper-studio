// In-process `ConnectionStore` over the studio's own GPL app database
// (TypeORM + the `SavedConnection` entity), unmodified -- the same app db
// the Electron build keeps saved connections in, opened and migrated the
// same way (`common/appdb/Connection`, `migration/index`).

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
  const ready = (async () => {
    const Connection = (await import("@/common/appdb/Connection")).default;
    const Migration = (await import("@/migration/index")).default;
    const connection = new Connection(dbPath);
    await connection.connect();
    await new Migration(connection, process.env.NODE_ENV).run();
    return connection;
  })();
  _appDb = { dbPath, ready };
  await ready;
  return ready;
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

/** `dbPath` defaults to the same path the Electron build resolves (`platformInfo.appDbPath`); tests pass a temp file. */
export function createLocalConnectionStore(dbPath?: string): ConnectionStore {
  async function model() {
    const resolvedPath = dbPath ?? (await import("@/common/platform_info")).default.appDbPath;
    await ensureAppDb(resolvedPath);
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
