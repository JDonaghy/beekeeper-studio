// Milestone 1: connect to a SQLite file, run a query, see real rows —
// three widgets (path field + Connect, query field + Run, results table),
// no Vue, no Electron. See the milestone scope discussion for what's
// deliberately out: no other DB driver, no file-picker dialog (blocked by
// quadraui#3239), no saved connections, no packaging.
//
// The UI reaches the database only through a `DbService`
// (`services/db.ts`). `node main.ts` uses the in-process implementation
// over the studio's real `SqliteClient` (`services/local-db.ts`); tests and
// a future remote build pass their own.
//
//     tsx main.ts [--tui|--native]

import type { CellValue, DbService, DbSession } from "./services/db.ts";

const { App, Button, Column, Row, Table, Text, TextField } = require("@quadraui/node/app");

// tsx hooks plain `require()` of `.ts` files and can wrap CJS
// `module.exports` in `{ __esModule, default }`, so read the export from
// either shape.
const _native = require("./native.ts");
const createNativeServices = _native.createNativeServices ?? _native.default.createNativeServices;

function cell(text: string) {
  return { spans: [{ text, fg: null, bg: null }] };
}

class BeekeeperQuadraui {
  app: InstanceType<typeof App>;
  native: ReturnType<typeof createNativeServices>;

  dbPath = "";
  query = "select sqlite_version() as version;";
  status = "Not connected";

  db: DbService;
  session: DbSession | null = null;
  columns: string[] = [];
  rows: CellValue[][] = [];

  constructor(width = 100, height = 30, db?: DbService) {
    this.db = db ?? require("./services/local-db.ts").createLocalDbService();
    this.app = new App(width, height, { view: () => this._view() });
    this.native = createNativeServices(this.app.qui);
  }

  // Both return their promise so the handlers that call them do too:
  // @quadraui/node awaits a promise returned from an `on*` callback and
  // re-renders when it settles, and `App.drain()` (used by the tests)
  // waits on exactly those promises.
  private _connect(): Promise<void> {
    this.status = "Connecting...";
    const previous = this.session;
    this.session = null;
    return (previous ? previous.close().catch(() => {}) : Promise.resolve())
      .then(() => this.db.connect({ client: "sqlite", path: this.dbPath }))
      .then((session) => {
        this.session = session;
        this.status = `Connected: ${this.dbPath}`;
      })
      .catch((err: Error) => {
        this.status = `Connect failed: ${err.message}`;
      });
  }

  private _run(): Promise<void> {
    if (!this.session) {
      this.status = "Not connected";
      return Promise.resolve();
    }
    this.status = "Running...";
    return this.session
      .query(this.query)
      .then((results) => {
        const result = results[0];
        if (!result) {
          this.columns = [];
          this.rows = [];
          this.status = "No result";
          return;
        }
        this.columns = result.columns;
        this.rows = result.rows;
        this.status = `${result.rowCount} row(s)`;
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
      cells: row.map((v) => cell(v === null ? "NULL" : String(v))),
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
