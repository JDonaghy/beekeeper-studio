// Beekeeper's main workspace, built from @quadraui/node widgets: a left
// sidebar (the connected database's tables/views, M1's connect field
// before a connection), a main area of query tabs (a SQL CodeEditor over
// a results Table, Ctrl+Enter or Run to execute), a status bar
// (connection/error text, row count, query time) and a menu bar (just
// the entries that already work: New Tab, Run, Quit).
//
// The UI reaches the database only through a `DbService`
// (`services/db.ts`). `node main.ts` uses the in-process implementation
// over the studio's real `SqliteClient` (`services/local-db.ts`); tests and
// a future remote build pass their own.
//
//     tsx main.ts [--tui|--native]

import type { CellValue, ColumnInfo, DbService, DbSession, TableInfo } from "./services/db.ts";
import type { ColumnsByTable } from "./ui/sidebar.ts";
import type { QueryTab } from "./ui/types.ts";

const { App, Column, keyName, Split } = require("@quadraui/node/app");
const { renderSidebar } = require("./ui/sidebar.ts");
const { createQueryTab, renderTabsArea } = require("./ui/tabs.ts");
const { renderStatusBar } = require("./ui/statusbar.ts");
const { renderMenuBar } = require("./ui/menubar.ts");

// tsx hooks plain `require()` of `.ts` files and can wrap CJS
// `module.exports` in `{ __esModule, default }`, so read the export from
// either shape.
const _native = require("./native.ts");
const createNativeServices = _native.createNativeServices ?? _native.default.createNativeServices;

class BeekeeperQuadraui {
  app: InstanceType<typeof App>;
  native: ReturnType<typeof createNativeServices>;

  dbPath = "";
  status = "Not connected";

  db: DbService;
  session: DbSession | null = null;

  tables: TableInfo[] = [];
  expandedTables: Set<number> = new Set();
  columnsByTable: ColumnsByTable = new Map();

  tabs: QueryTab[] = [];
  activeTabIndex = 0;
  private _tabSeq = 0;

  // 30 rows (M1's default) is enough for three flat widgets but not for a
  // menu bar, sidebar/tabs and status bar stacked at once -- too short and
  // the engine's own layout squeezes rows into each other, so a click at a
  // button's reported position lands on the pane behind it instead.
  constructor(width = 100, height = 40, db?: DbService) {
    this.db = db ?? require("./services/local-db.ts").createLocalDbService();
    this.app = new App(width, height, {
      view: () => this._view(),
      onEvent: (event: unknown) => this._onEditorKey(event),
    });
    this.native = createNativeServices(this.app.qui);
    this._newTab();
  }

  // Both return their promise so the handlers that call them do too:
  // @quadraui/node awaits a promise returned from an `on*` callback and
  // re-renders when it settles, and `App.drain()` (used by the tests)
  // waits on exactly those promises.
  private _connect(): Promise<void> {
    this.status = "Connecting...";
    const previous = this.session;
    this.session = null;
    this.tables = [];
    this.expandedTables.clear();
    this.columnsByTable.clear();
    return (previous ? previous.close().catch(() => {}) : Promise.resolve())
      .then(() => this.db.connect({ client: "sqlite", path: this.dbPath }))
      .then((session) => {
        this.session = session;
        this.status = `Connected: ${this.dbPath}`;
        return session
          .listTables()
          .then((tables) => {
            this.tables = tables;
          })
          .catch((err: Error) => {
            this.status = `Schema failed: ${err.message}`;
          });
      })
      .catch((err: Error) => {
        this.status = `Connect failed: ${err.message}`;
      });
  }

  private _toggleTable(path: number[]): Promise<void> | void {
    const i = path[0];
    if (this.expandedTables.has(i)) {
      this.expandedTables.delete(i);
      return;
    }
    this.expandedTables.add(i);
    if (this.columnsByTable.has(i) || !this.session) return;
    const table = this.tables[i];
    this.columnsByTable.set(i, "loading");
    return this.session
      .listColumns(table.name, table.schema)
      .then((columns: ColumnInfo[]) => {
        this.columnsByTable.set(i, columns);
      })
      .catch((err: Error) => {
        this.columnsByTable.set(i, []);
        this.status = `Schema failed: ${err.message}`;
      });
  }

  private _newTab(): void {
    this._tabSeq += 1;
    const tab = createQueryTab(`tab:${this._tabSeq}`, `Query ${this._tabSeq}`);
    this.tabs.push(tab);
    this.activeTabIndex = this.tabs.length - 1;
  }

  private _runTab(index: number): Promise<void> {
    const tab = this.tabs[index];
    if (!tab) return Promise.resolve();
    if (!this.session) {
      this.status = "Not connected";
      return Promise.resolve();
    }
    this.status = "Running...";
    const sql = tab.doc.getText();
    const start = Date.now();
    return this.session
      .query(sql)
      .then((results) => {
        const result = results[0];
        tab.queryMs = Date.now() - start;
        if (!result) {
          tab.columns = [];
          tab.rows = [];
          tab.rowCount = 0;
          this.status = "No result";
          return;
        }
        tab.columns = result.columns;
        tab.rows = result.rows as CellValue[][];
        tab.rowCount = result.rowCount;
        // Not "N row(s)" here too -- the status bar's own right side
        // already shows that for the active tab (see renderStatusBar).
        this.status = "Query OK";
      })
      .catch((err: Error) => {
        this.status = `Query failed: ${err.message}`;
      });
  }

  private _onMenuActivate(itemId: string): void {
    if (itemId === "menu:new-tab") this._newTab();
    else if (itemId === "menu:run") this._runTab(this.activeTabIndex);
    else if (itemId === "menu:quit") this.app.quit();
  }

  // A `CodeEditor`'s keystrokes aren't routed through the typed dispatch
  // the way a focused `Tree`/`List`/`Table` row's are -- its own doc says
  // to forward every event from `onEvent` into the focused tab's
  // `Document.handleKey` instead. Ctrl+Enter is claimed here first, ahead
  // of the editor, as the keyboard twin of each tab's own Run button.
  private _onEditorKey(event: unknown): boolean | void {
    const focusedId = this.app._focusedId as string | null;
    if (!focusedId) return;
    const index = this.tabs.findIndex((tab) => `${tab.id}:editor` === focusedId);
    if (index === -1) return;
    const keyPressed = (event as { KeyPressed?: { modifiers?: { ctrl?: boolean } } }).KeyPressed;
    if (keyPressed?.modifiers?.ctrl && keyName(event) === "Enter") {
      this._runTab(index);
      return true;
    }
    this.tabs[index].doc.handleKey(event);
    return true;
  }

  private _view() {
    const sidebar = renderSidebar({
      connected: this.session !== null,
      dbPath: this.dbPath,
      onPathChange: (v: string) => (this.dbPath = v),
      onConnect: () => this._connect(),
      tables: this.tables,
      expandedTables: this.expandedTables,
      columnsByTable: this.columnsByTable,
      onToggleExpand: (path: number[]) => this._toggleTable(path),
    });

    const mainArea = renderTabsArea(this.tabs, this.activeTabIndex, {
      onActivate: (i: number) => (this.activeTabIndex = i),
      onRun: (i: number) => this._runTab(i),
      onNewTab: () => this._newTab(),
    });

    const body = Split(sidebar, mainArea, {
      id: "workspace:split",
      orientation: "horizontal",
      ratio: 0.25,
      size: "EqualShare",
    });

    return Column([
      renderMenuBar((id: string) => this._onMenuActivate(id)),
      body,
      renderStatusBar(this.status, this.tabs[this.activeTabIndex]),
    ]);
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
