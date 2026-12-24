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

import type { CellValue, ColumnInfo, DbService, DbSession, OrderByClause, TableInfo } from "./services/db.ts";
import type { ColumnsByTable } from "./ui/sidebar.ts";
import type { QueryTab, Tab, TableTab } from "./ui/types.ts";

const { App, Column, keyName, Split } = require("@quadraui/node/app");
const { renderSidebar } = require("./ui/sidebar.ts");
const { createQueryTab, createTableTab, renderTabsArea } = require("./ui/tabs.ts");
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

  tabs: Tab[] = [];
  activeTabIndex = 0;
  private _tabSeq = 0;
  private _tableTabSeq = 0;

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

  // Enter/double-click on a table row in the sidebar (`path.length === 1` --
  // a column row's own path is longer and is left to `_toggleTable`
  // above). Reuses an already-open tab for the same table/schema rather
  // than opening a second one, the same "reveal if open" rule every other
  // editor's tree follows.
  private _openTableTab(path: number[]): Promise<void> | void {
    if (path.length !== 1 || !this.session) return;
    const table = this.tables[path[0]];
    if (!table) return;
    const existing = this.tabs.findIndex(
      (t): t is TableTab => t.kind === "table" && t.tableName === table.name && t.schema === table.schema,
    );
    if (existing !== -1) {
      this.activeTabIndex = existing;
      return;
    }
    this._tableTabSeq += 1;
    const tab = createTableTab(`table:${this._tableTabSeq}`, table.name, table.schema);
    this.tabs.push(tab);
    this.activeTabIndex = this.tabs.length - 1;
    return this._loadTablePage(tab, 0, tab.lastLimit);
  }

  /**
   * Fetches rows `offset..offset+limit` of `tab`'s table and replaces its
   * loaded window with that page.
   *
   * Nothing serialises these calls -- a header click can fire a new
   * request while an older one (say, the initial unsorted page) is still
   * in flight, and network/driver timing gives no guarantee the older one
   * resolves first. `tab.loadSeq` is bumped before the request goes out
   * and captured here as `seq`; the `.then`/`.catch` below only apply a
   * reply if `tab.loadSeq` still equals `seq`, i.e. nothing newer has
   * started since. A stale reply is silently dropped instead of
   * overwriting the current page.
   */
  private _loadTablePage(tab: TableTab, offset: number, limit: number): Promise<void> {
    if (!this.session) return Promise.resolve();
    const orderBy: OrderByClause[] | undefined =
      tab.sortCol !== null && tab.columns[tab.sortCol] !== undefined
        ? [{ column: tab.columns[tab.sortCol], direction: tab.sortAscending ? "ASC" : "DESC" }]
        : undefined;
    tab.loading = true;
    tab.lastLimit = limit;
    tab.loadSeq += 1;
    const seq = tab.loadSeq;
    return this.session
      .selectTop(tab.tableName, { offset, limit, orderBy, schema: tab.schema })
      .then((result) => {
        if (tab.loadSeq !== seq) return;
        tab.columns = result.columns;
        tab.rows = result.rows as CellValue[][];
        tab.windowStart = offset;
        tab.rowCount = result.totalRows ?? tab.rowCount;
        tab.loading = false;
      })
      .catch((err: Error) => {
        if (tab.loadSeq !== seq) return;
        tab.loading = false;
        this.status = `Load failed: ${err.message}`;
      });
  }

  /** The results `Table`'s own `items_window` asking for another slice -- the widget, not the shell, decides which rows it needs. */
  private _onTableRowsRequested(tabId: string, start: number, count: number): Promise<void> | void {
    const tab = this.tabs.find((t): t is TableTab => t.kind === "table" && t.id === tabId);
    if (!tab) return;
    return this._loadTablePage(tab, start, count);
  }

  /** A header click: re-sorts from the top, keeping the page size the table last asked for. */
  private _onTableSort(tabId: string, col: number, ascending: boolean): Promise<void> | void {
    const tab = this.tabs.find((t): t is TableTab => t.kind === "table" && t.id === tabId);
    if (!tab) return;
    tab.sortCol = col;
    tab.sortAscending = ascending;
    tab.windowStart = 0;
    tab.rows = [];
    // Remounts the results `Table` (see `TableTab.sortSeq`'s own doc): the
    // viewport may be scrolled deep into the previous sort's rows, and a
    // same-id re-render with the window merely reset to the (now much
    // smaller) top slice leaves the widget showing nothing.
    tab.sortSeq += 1;
    return this._loadTablePage(tab, 0, tab.lastLimit);
  }

  private _newTab(): void {
    this._tabSeq += 1;
    const tab = createQueryTab(`tab:${this._tabSeq}`, `Query ${this._tabSeq}`);
    this.tabs.push(tab);
    this.activeTabIndex = this.tabs.length - 1;
  }

  private _runTab(index: number): Promise<void> {
    const tab = this.tabs[index];
    if (!tab || tab.kind !== "query") return Promise.resolve();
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
    const index = this.tabs.findIndex((tab) => tab.kind === "query" && `${tab.id}:editor` === focusedId);
    if (index === -1) return;
    const tab = this.tabs[index] as QueryTab;
    const keyPressed = (event as { KeyPressed?: { modifiers?: { ctrl?: boolean } } }).KeyPressed;
    if (keyPressed?.modifiers?.ctrl && keyName(event) === "Enter") {
      this._runTab(index);
      return true;
    }
    tab.doc.handleKey(event);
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
      onActivateTable: (path: number[]) => this._openTableTab(path),
    });

    const mainArea = renderTabsArea(this.tabs, this.activeTabIndex, {
      onActivate: (i: number) => (this.activeTabIndex = i),
      onRun: (i: number) => this._runTab(i),
      onNewTab: () => this._newTab(),
      onRowsRequested: (tabId: string, start: number, count: number) => this._onTableRowsRequested(tabId, start, count),
      onSort: (tabId: string, col: number, ascending: boolean) => this._onTableSort(tabId, col, ascending),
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
