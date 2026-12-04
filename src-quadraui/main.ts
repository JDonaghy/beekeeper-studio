// Milestone 1: connect to a SQLite file, run a query, see real rows —
// three widgets (path field + Connect, query field + Run, results table),
// no Vue, no Electron. See the milestone scope discussion for what's
// deliberately out: no other DB driver, no file-picker dialog (blocked by
// quadraui#3239), no saved connections, no packaging.
//
// Reuse boundary, stated plainly: this talks to better-sqlite3 directly,
// NOT Beekeeper's own `lib/db/clients/sqlite.ts` `SqliteClient` yet. That
// file needs `apps/studio`'s tsconfig path aliases (`@/`, `@shared/`,
// `@bksLogger`) resolved and a full `pnpm install` of the workspace (which
// pulls in every DB driver's native deps, including several that don't
// prebuild cleanly) — a deliberate separate step, not done here. Swapping
// this module's `connect`/`runQuery` for the real `SqliteClient` is the
// next concrete increment once that's sorted; the widget tree below
// doesn't change shape when that happens, only `_connect`/`_run` do.
//
//     node main.ts [--tui|--native]

const { App, Button, Column, Row, Table, Text, TextField } = require("@quadraui/node/app");
const Database = require("better-sqlite3");

const { createNativeServices } = require("./native.ts");

function cell(text: string) {
  return { spans: [{ text, fg: null, bg: null }] };
}

class BeekeeperQuadraui {
  app: InstanceType<typeof App>;
  native: ReturnType<typeof createNativeServices>;

  dbPath = "";
  query = "select sqlite_version() as version;";
  status = "Not connected";

  db: InstanceType<typeof Database> | null = null;
  columns: string[] = [];
  rows: unknown[][] = [];

  constructor(width = 100, height = 30) {
    this.app = new App(width, height, { view: () => this._view() });
    this.native = createNativeServices(this.app.qui);
  }

  private _connect(): void {
    try {
      this.db?.close();
      this.db = new Database(this.dbPath, { readonly: false, fileMustExist: true });
      this.status = `Connected: ${this.dbPath}`;
    } catch (err) {
      this.db = null;
      this.status = `Connect failed: ${(err as Error).message}`;
    }
  }

  private _run(): void {
    if (!this.db) {
      this.status = "Not connected";
      return;
    }
    try {
      const stmt = this.db.prepare(this.query);
      if (stmt.reader) {
        const colInfo = stmt.columns();
        this.columns = colInfo.map((c: { name: string }) => c.name);
        const rawRows = stmt.all() as Record<string, unknown>[];
        this.rows = rawRows.map((r) => this.columns.map((c) => r[c]));
        this.status = `${this.rows.length} row(s)`;
      } else {
        const info = stmt.run();
        this.columns = ["changes", "lastInsertRowid"];
        this.rows = [[info.changes, info.lastInsertRowid]];
        this.status = `OK (${info.changes} row(s) changed)`;
      }
    } catch (err) {
      this.status = `Query failed: ${(err as Error).message}`;
    }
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
