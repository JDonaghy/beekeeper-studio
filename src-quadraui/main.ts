// Beekeeper's main workspace, built on @quadraui/node's `ShellApp`: a
// connection screen (saved connections, a per-driver form) up front, then
// -- once a connection succeeds -- the shell's own chrome takes over:
// an activity bar (`ui/shell.ts`'s panels -- Tables, Saved Queries, Run
// History, Settings), a sidebar body per panel (`ui/sidebar.ts`), a main
// area of query tabs (`ui/tabs.ts`: a toolbar -- Save, Run with a "Run
// current"/"Run selection" dropdown, Format -- over a SQL CodeEditor, over
// a results area with one result per statement, Ctrl+Enter or Run to
// execute), a status bar (connection name/type, row count, query time) and
// a menu bar (just the entries that already work: New Tab, Run, Quit,
// View > Toggle Sidebar, View > Theme).
//
// The theme applied is one of `ui/themes.generated.ts`'s `THEMES` --
// generated from Beekeeper's own `apps/studio/public/themes/*/style.css`
// by `tools/generate-themes.ts`, so this fork's palette tracks upstream.
// `DEFAULT_THEME_ID` ("default-dark") applies at startup, matching
// Beekeeper's own default theme.
//
// The UI reaches the database only through a `DbService`
// (`services/db.ts`) and saved connections only through a
// `ConnectionStore` (`services/connection-store.ts`). `node main.ts` uses
// the in-process implementations over the studio's real `SqliteClient`/
// `SavedConnection` (`services/local-db.ts`, `services/local-connection-
// store.ts`); tests and a future remote build pass their own.
//
//     tsx main.ts [--tui|--native]

import type { CellValue, ColumnInfo, DbService, DbSession, FilterClause, OrderByClause, TableInfo } from "./services/db.ts";
import type { ConnectionInput, ConnectionRecord, ConnectionStore, ConnectionSummary } from "./services/connection-store.ts";
import type { ColumnsByTable } from "./ui/sidebar.ts";
import type { ConnectionFormState } from "./ui/connections.ts";
import type { QueryTab, Tab, TableTab } from "./ui/types.ts";
import type { ThemeEntry } from "./ui/themes.generated.ts";

// Before anything that can load the studio's logger: see console-to-file.ts.
if (process.argv.includes("--tui")) {
  const { redirectConsoleToFile, tuiLogPath } = require("./console-to-file.ts");
  redirectConsoleToFile(tuiLogPath());
}

const { keyName, ShellApp, Text } = require("@quadraui/node/app");
const { renderEmptyPanel, renderSidebar } = require("./ui/sidebar.ts");
const { blankForm, DRIVERS, renderConnectionsScreen } = require("./ui/connections.ts");
const { toConnectionSpec } = require("./services/connection-store.ts");
const { createQueryTab, createTableTab, FILTER_OPERATORS, renderTabsArea, runMenuItems } = require("./ui/tabs.ts");
const { renderStatusBar } = require("./ui/statusbar.ts");
const { renderMenuBar } = require("./ui/menubar.ts");
const { BOTTOM_SETTINGS, PANEL_HISTORY, PANEL_QUERIES, PANEL_TABLES, shellConfig } = require("./ui/shell.ts");
const { DEFAULT_THEME_ID, THEMES } = require("./ui/themes.generated.ts") as { DEFAULT_THEME_ID: string; THEMES: ThemeEntry[] };
const { applyFonts } = require("./ui/fonts.ts");
const { posToOffset, splitStatements, statementAt } = require("./ui/sql-split.ts");
const { format: formatSql } = require("sql-formatter");

// tsx hooks plain `require()` of `.ts` files and can wrap CJS
// `module.exports` in `{ __esModule, default }`, so read the export from
// either shape.
const _native = require("./native.ts");
const createNativeServices = _native.createNativeServices ?? _native.default.createNativeServices;

class BeekeeperQuadraui {
  app: InstanceType<typeof ShellApp>;
  native: ReturnType<typeof createNativeServices>;

  status = "Not connected";
  /** `ConnectionSpec["client"]` of the live session, for the status bar's own type segment -- `null` before a connection succeeds. */
  connectionType: string | null = null;

  db: DbService;
  connectionStore: ConnectionStore;
  session: DbSession | null = null;

  /** `"connections"` until a connect succeeds, then `"workspace"` for the rest of the process -- there is no disconnect button yet. */
  screen: "connections" | "workspace" = "connections";
  connections: ConnectionSummary[] = [];
  selectedConnectionIndex: number | null = null;
  /** Saved connections connected to successfully this session, most recent first -- `ui/connections.ts`'s own Recent list. Session-only: there's no persisted "used connections" store yet. */
  recentConnections: ConnectionSummary[] = [];
  form: ConnectionFormState = blankForm();
  /** Resolves once the initial saved-connections list has loaded -- tests await this before driving the connections screen. */
  ready: Promise<void>;

  tables: TableInfo[] = [];
  expandedTables: Set<number> = new Set();
  columnsByTable: ColumnsByTable = new Map();
  /** Narrows the tables panel's tree to names containing this (case-insensitive) -- `ui/sidebar.ts`'s own filter box. */
  sidebarFilter = "";
  /** Which activity-bar panel (`ui/shell.ts`'s `PANEL_TABLES`/`PANEL_QUERIES`/`PANEL_HISTORY`) the sidebar is currently showing. */
  activePanel: string = PANEL_TABLES;
  /** The View > Toggle Sidebar menu's own flag -- `_sidebarView` also hides the dock outright on the connection screen, regardless of this. */
  sidebarVisible = true;

  tabs: Tab[] = [];
  activeTabIndex = 0;
  private _tabSeq = 0;
  private _tableTabSeq = 0;

  /** The id of whichever `ui/themes.generated.ts` entry is currently applied -- `DEFAULT_THEME_ID` until the View > Theme menu changes it. */
  themeId: string = DEFAULT_THEME_ID;

  // 30 rows (M1's default) is enough for three flat widgets but not for a
  // menu bar, sidebar/tabs and status bar stacked at once -- too short and
  // the engine's own layout squeezes rows into each other, so a click at a
  // button's reported position lands on the pane behind it instead.
  constructor(width = 100, height = 40, db?: DbService, connectionStore?: ConnectionStore) {
    this.db = db ?? require("./services/local-db.ts").createLocalDbService();
    this.connectionStore = connectionStore ?? require("./services/local-connection-store.ts").createLocalConnectionStore();
    this.app = new ShellApp(width, height, {
      view: () => this._view(),
      onEvent: (event: unknown) => this._onEditorKey(event),
      shell: {
        config: shellConfig(),
        titleBarView: () => renderMenuBar((id: string) => this._onMenuActivate(id), THEMES, this.themeId),
        statusBarView: () => this._statusBarView(),
        sidebarView: () => this._sidebarView(),
        onShellEvent: (event: unknown) => this._onShellEvent(event),
      },
    });
    this.native = createNativeServices(this.app.qui, this.app.actions);
    this._applyTheme(this.themeId);
    applyFonts(this.app.qui);
    this._newTab();
    this.ready = this._loadConnections();
  }

  /** Looks `id` up in `ui/themes.generated.ts`'s `THEMES` and pushes it onto the backend via `qui.setTheme` -- a no-op (bar the id update) for an id that isn't there, same "ignore, don't throw" contract `_onMenuActivate`'s other branches follow. */
  private _applyTheme(id: string): void {
    const theme = THEMES.find((t) => t.id === id);
    if (!theme) return;
    this.themeId = id;
    this.app.qui.setTheme(theme.theme);
  }

  // Most of these return their promise so the handlers that call them do
  // too: @quadraui/node awaits a promise returned from an `on*` callback
  // and re-renders when it settles, and `App.drain()` (used by the tests)
  // waits on exactly those promises.

  private _loadConnections(): Promise<void> {
    return this.connectionStore
      .list()
      .then((connections) => {
        this.connections = connections;
      })
      .catch((err: Error) => {
        this.status = `Loading connections failed: ${err.message}`;
      });
  }

  /** Builds the field set `ConnectionStore.save`/`toConnectionSpec` want out of the form's own always-every-driver-field state. */
  private _formToInput(): ConnectionInput {
    const driver = DRIVERS[this.form.driverIdx];
    if (driver === "sqlite") {
      return { name: this.form.name, driver, rememberPassword: this.form.rememberPassword, path: this.form.path };
    }
    return {
      name: this.form.name,
      driver,
      rememberPassword: this.form.rememberPassword,
      host: this.form.host,
      port: Number(this.form.port) || undefined,
      user: this.form.user,
      database: this.form.database,
      ssl: this.form.ssl,
      password: this.form.password,
    };
  }

  private _recordToForm(record: ConnectionRecord): ConnectionFormState {
    return {
      id: record.id,
      name: record.name,
      driverIdx: Math.max(DRIVERS.indexOf(record.driver), 0),
      path: record.path ?? "",
      host: record.host ?? "localhost",
      port: record.port != null ? String(record.port) : "5432",
      user: record.user ?? "",
      password: record.password ?? "",
      database: record.database ?? "",
      ssl: record.ssl ?? false,
      rememberPassword: record.rememberPassword,
    };
  }

  private _onFieldChange(patch: Partial<ConnectionFormState>): void {
    Object.assign(this.form, patch);
  }

  private _onSelectConnection(idx: number): Promise<void> | void {
    const summary = this.connections[idx];
    if (!summary) return;
    this.selectedConnectionIndex = idx;
    return this.connectionStore.get(summary.id).then((record) => {
      if (record) this.form = this._recordToForm(record);
    });
  }

  /** A click on `ui/connections.ts`'s Recent list -- re-selects the matching saved row, if it's still there (recent entries carry a saved connection's own id, see `_onConnectClick`). */
  private _onSelectRecent(idx: number): Promise<void> | void {
    const recent = this.recentConnections[idx];
    if (!recent) return;
    const savedIdx = this.connections.findIndex((c) => c.id === recent.id);
    if (savedIdx === -1) return;
    return this._onSelectConnection(savedIdx);
  }

  /** Pushes `summary` to the front of `recentConnections`, replacing (not duplicating) an earlier entry for the same connection and capping the list the way Beekeeper's own recent list isn't unbounded either. */
  private _recordRecent(summary: ConnectionSummary): void {
    const MAX_RECENT = 5;
    this.recentConnections = [summary, ...this.recentConnections.filter((c) => c.id !== summary.id)].slice(0, MAX_RECENT);
  }

  private _onNewConnection(): void {
    this.selectedConnectionIndex = null;
    this.form = blankForm();
  }

  private _onSaveConnection(): Promise<void> {
    return this.connectionStore
      .save({ ...this._formToInput(), id: this.form.id ?? undefined })
      .then((record) => {
        this.form = this._recordToForm(record);
        this.status = `Saved ${record.name}`;
        return this._loadConnections();
      })
      .then(() => {
        this.selectedConnectionIndex = this.connections.findIndex((c) => c.id === this.form.id);
      })
      .catch((err: Error) => {
        this.status = `Save failed: ${err.message}`;
      });
  }

  private _onRemoveConnection(): Promise<void> | void {
    if (this.form.id === null) return;
    return this.connectionStore
      .remove(this.form.id)
      .then(() => this._loadConnections())
      .then(() => {
        this.form = blankForm();
        this.selectedConnectionIndex = null;
        this.status = "Removed";
      })
      .catch((err: Error) => {
        this.status = `Remove failed: ${err.message}`;
      });
  }

  private _onConnectClick(): Promise<void> {
    this.status = "Connecting...";
    const spec = toConnectionSpec({ id: this.form.id ?? 0, ...this._formToInput() });
    return this.db
      .connect(spec)
      .then((session) => {
        this.session = session;
        this.screen = "workspace";
        this.connectionType = spec.client;
        this.status = `Connected: ${this.form.name || this.form.path || spec.client}`;
        if (this.form.id !== null) {
          this._recordRecent({ id: this.form.id, name: this.form.name, driver: DRIVERS[this.form.driverIdx] });
        }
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

  private _onTestConnection(): Promise<void> {
    this.status = "Testing...";
    const spec = toConnectionSpec({ id: this.form.id ?? 0, ...this._formToInput() });
    return this.db
      .connect(spec)
      .then((session) => session.close().catch(() => {}))
      .then(() => {
        this.status = "Test OK";
      })
      .catch((err: Error) => {
        this.status = `Test failed: ${err.message}`;
      });
  }

  private _onBrowse(): Promise<void> {
    return this.native.showFileOpenDialog({ title: "Choose SQLite database" }).then((path) => {
      if (path) this.form.path = path;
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
    // Both run concurrently (one DB round trip each, neither needs the
    // other's result), but bundled into the one promise this method
    // returns so `App.drain`'s own "wait for every pending callback"
    // tracks the column-info fetch too, not just the first page -- a
    // caller that awaits this (a headless test, `tools/parity-shots`'
    // own TUI dump) would otherwise see a render still showing
    // "(loading...)" after its own drain, since an un-awaited fire-and-
    // forget promise here never lands in `_pendingCallbacks` at all.
    return Promise.all([this._loadTableColumnInfo(tab), this._loadTablePage(tab, 0, tab.lastLimit)]).then(() => {});
  }

  private _tableTabById(tabId: string): TableTab | undefined {
    return this.tabs.find((t): t is TableTab => t.kind === "table" && t.id === tabId);
  }

  /** The column headers' own type/primary-key metadata (`ui/tabs.ts`'s `columnHeaderTitle`) -- fetched once, independent of `selectTop`'s own plain column-name list, which every page/sort/filter reload repopulates. */
  private _loadTableColumnInfo(tab: TableTab): Promise<void> | void {
    if (!this.session) return;
    return this.session
      .listColumns(tab.tableName, tab.schema)
      .then((columns: ColumnInfo[]) => {
        tab.columnInfo = columns;
      })
      .catch(() => {
        // Best-effort: the header just falls back to the bare column name (see `columnHeaderTitle`'s own doc). `_toggleTable` already surfaces a schema-load failure in the status bar for the same session.
      });
  }

  /**
   * `tab`'s own committed filter, in `DbService.selectTop`'s own shape --
   * `tab.rawFilter` verbatim in raw mode (`undefined` when blank, i.e. no
   * filter), or the builder's own *active* rows in builder mode: a row
   * with no column chosen yet, or no value yet bar a null-check operator
   * (the builder's own still-blank "Add filter" row, or the one default
   * row before a table's columns have even loaded), is dropped here
   * rather than sent on -- the same non-emptiness rule `common/utils.ts`'s
   * `normalizeFilters`/`checkEmptyFilters` apply, kept at this boundary so
   * every `DbService` (a future remote one included, not just this
   * fork's own `local-db.ts`) sees a clean filter, never a clause with an
   * unset `field`. `local-db.ts`'s own `normalizeFilters` still runs
   * server-side too, splitting an `in`/`not in` value into its list.
   */
  private _tableFilterClauses(tab: TableTab): FilterClause[] | string | undefined {
    if (tab.filterMode === "raw") return tab.rawFilter.trim() ? tab.rawFilter : undefined;
    const active = tab.builderFilters.filter((row) => {
      if (!row.field) return false;
      const nullOnly = FILTER_OPERATORS.find((o: { value: string; nullOnly?: boolean }) => o.value === row.type)?.nullOnly;
      return nullOnly || row.value.trim() !== "";
    });
    if (active.length === 0) return undefined;
    return active.map((row, i) => ({ field: row.field, type: row.type, value: row.value, op: i === 0 ? undefined : row.op }));
  }

  /**
   * Fetches rows `offset..offset+limit` of `tab`'s table (its current
   * filter and sort already folded in) and replaces its loaded window
   * with that page.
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
      .selectTop(tab.tableName, { offset, limit, orderBy, schema: tab.schema, filters: this._tableFilterClauses(tab) })
      .then((result) => {
        if (tab.loadSeq !== seq) return;
        tab.columns = result.columns;
        tab.rows = result.rows as CellValue[][];
        tab.windowStart = offset;
        tab.rowCount = result.totalRows ?? tab.rowCount;
        tab.loading = false;
        // The filter bar's own default row has no column chosen yet (there
        // was nothing to default it to before the first page's own
        // `columns` arrived) -- fills it in with the first real column, to
        // match the column `Select`'s own visual default (`renderFilterRow`'s
        // `colIdx` fallback) the moment there's a real one to commit.
        if (tab.builderFilters[0] && !tab.builderFilters[0].field && tab.columns[0]) tab.builderFilters[0].field = tab.columns[0];
      })
      .catch((err: Error) => {
        if (tab.loadSeq !== seq) return;
        tab.loading = false;
        this.status = `Load failed: ${err.message}`;
      });
  }

  /** The results `Table`'s own `items_window` asking for another slice -- the widget, not the shell, decides which rows it needs. */
  private _onTableRowsRequested(tabId: string, start: number, count: number): Promise<void> | void {
    const tab = this._tableTabById(tabId);
    if (!tab) return;
    return this._loadTablePage(tab, start, count);
  }

  /** A header click: re-sorts from the top, keeping the page size the table last asked for. */
  private _onTableSort(tabId: string, col: number, ascending: boolean): Promise<void> | void {
    const tab = this._tableTabById(tabId);
    if (!tab) return;
    tab.sortCol = col;
    tab.sortAscending = ascending;
    tab.windowStart = 0;
    tab.rows = [];
    // Remounts the results `Table` (see `TableTab.reloadSeq`'s own doc): the
    // viewport may be scrolled deep into the previous sort's rows, and a
    // same-id re-render with the window merely reset to the (now much
    // smaller) top slice leaves the widget showing nothing.
    tab.reloadSeq += 1;
    return this._loadTablePage(tab, 0, tab.lastLimit);
  }

  /** The filter bar's own raw/builder toggle. */
  private _onTableFilterModeToggle(tabId: string): void {
    const tab = this._tableTabById(tabId);
    if (!tab) return;
    tab.filterMode = tab.filterMode === "builder" ? "raw" : "builder";
  }

  private _onTableFilterFieldChange(tabId: string, rowIndex: number, field: string): void {
    const row = this._tableTabById(tabId)?.builderFilters[rowIndex];
    if (row) row.field = field;
  }

  /** An operator `Select` change -- also clears the row's own value for a null-check operator (`is`/`is not`), the same as `BuilderFilter.vue`'s own `maybeClearValue`. */
  private _onTableFilterOpChange(tabId: string, rowIndex: number, type: string): void {
    const row = this._tableTabById(tabId)?.builderFilters[rowIndex];
    if (!row) return;
    row.type = type;
    if (FILTER_OPERATORS.find((o: { value: string; nullOnly?: boolean }) => o.value === type)?.nullOnly) row.value = "";
  }

  private _onTableFilterConjChange(tabId: string, rowIndex: number, op: "AND" | "OR"): void {
    const row = this._tableTabById(tabId)?.builderFilters[rowIndex];
    if (row) row.op = op;
  }

  private _onTableFilterValueChange(tabId: string, rowIndex: number, value: string): void {
    const row = this._tableTabById(tabId)?.builderFilters[rowIndex];
    if (row) row.value = value;
  }

  /** The builder's own "Add filter" -- clones the last row's own field/operator, same as `RowFilterBuilder.vue`'s own `addFilter`. */
  private _onTableFilterAddRow(tabId: string): void {
    const tab = this._tableTabById(tabId);
    if (!tab) return;
    const last = tab.builderFilters[tab.builderFilters.length - 1];
    tab.builderFilters.push({ field: last?.field ?? tab.columns[0] ?? "", type: last?.type ?? "=", value: "", op: "AND" });
  }

  /** The builder's own per-row "Remove filter" -- never drops the last remaining row. */
  private _onTableFilterRemoveRow(tabId: string, rowIndex: number): void {
    const tab = this._tableTabById(tabId);
    if (!tab || tab.builderFilters.length <= 1) return;
    tab.builderFilters.splice(rowIndex, 1);
  }

  private _onTableFilterRawChange(tabId: string, value: string): void {
    const tab = this._tableTabById(tabId);
    if (tab) tab.rawFilter = value;
  }

  /** The filter bar's own Filter/submit button (and Enter in a value/raw field): re-browses from the top with the filter currently in `tab`'s own state. */
  private _onTableFilterApply(tabId: string): Promise<void> | void {
    const tab = this._tableTabById(tabId);
    if (!tab) return;
    tab.windowStart = 0;
    tab.rows = [];
    tab.reloadSeq += 1;
    return this._loadTablePage(tab, 0, tab.pageSize);
  }

  /** The paging footer's own page-size `Select` -- re-browses from the top at the newly chosen size. */
  private _onTablePageSizeChange(tabId: string, size: number): Promise<void> | void {
    const tab = this._tableTabById(tabId);
    if (!tab) return;
    tab.pageSize = size;
    tab.windowStart = 0;
    tab.rows = [];
    tab.reloadSeq += 1;
    return this._loadTablePage(tab, 0, size);
  }

  /**
   * The paging footer's own `<` button -- one `pageSize`-wide step back,
   * clamped at the top. Remounts the results `Table` (see `TableTab.
   * reloadSeq`'s own doc): the widget's own internal scroll position is
   * host-owned per widget id, keyed to the *previous* window: re-sending
   * the same id with a different `window.start` and no scroll event of
   * the widget's own in between paints a blank body (confirmed against
   * `@quadraui/node` 0.25.1; a `Table`'s own `window`/`RowsRequested`
   * contract never documents this). A fresh id sidesteps it, the same way
   * every other explicit (non-scroll) window move below does.
   */
  private _onTablePagePrev(tabId: string): Promise<void> | void {
    const tab = this._tableTabById(tabId);
    if (!tab || tab.windowStart === 0) return;
    const offset = Math.max(tab.windowStart - tab.pageSize, 0);
    tab.rows = [];
    tab.reloadSeq += 1;
    return this._loadTablePage(tab, offset, tab.pageSize);
  }

  /** The paging footer's own `>` button -- one `pageSize`-wide step forward, refusing to step past a known total (remounts; see `_onTablePagePrev`'s own doc). */
  private _onTablePageNext(tabId: string): Promise<void> | void {
    const tab = this._tableTabById(tabId);
    if (!tab) return;
    const offset = tab.windowStart + tab.pageSize;
    if (tab.rowCount !== null && offset >= tab.rowCount) return;
    tab.rows = [];
    tab.reloadSeq += 1;
    return this._loadTablePage(tab, offset, tab.pageSize);
  }

  /** The paging footer's own Refresh button: re-requests exactly the page currently loaded, not a reset to the top (remounts; see `_onTablePagePrev`'s own doc). */
  private _onTableRefresh(tabId: string): Promise<void> | void {
    const tab = this._tableTabById(tabId);
    if (!tab) return;
    tab.reloadSeq += 1;
    return this._loadTablePage(tab, tab.windowStart, tab.lastLimit);
  }

  private _newTab(): void {
    this._tabSeq += 1;
    const tab = createQueryTab(`tab:${this._tabSeq}`, `Query ${this._tabSeq}`);
    this.tabs.push(tab);
    this.activeTabIndex = this.tabs.length - 1;
  }

  /**
   * Runs `sql` against `tab`, filling its `results` (one entry per
   * statement `sql` turned out to hold -- `DbSession.query`'s own doc) or
   * its `error`, whichever the run actually produced. Every "Run"/"Run
   * current"/"Run selection" path funnels through this one method so they
   * all land in the same place in the tab's own state.
   */
  private _runSql(index: number, sql: string): Promise<void> {
    const tab = this.tabs[index];
    if (!tab || tab.kind !== "query") return Promise.resolve();
    if (!this.session) {
      this.status = "Not connected";
      return Promise.resolve();
    }
    if (!sql.trim()) {
      this.status = "Nothing to run";
      return Promise.resolve();
    }
    this.status = "Running...";
    const start = Date.now();
    return this.session
      .query(sql)
      .then((results) => {
        tab.queryMs = Date.now() - start;
        tab.error = null;
        tab.results = results.map((r) => ({ columns: r.columns, rows: r.rows as CellValue[][], rowCount: r.rowCount }));
        tab.activeResultIndex = 0;
        // Not "N row(s)" here too -- the status bar's own right side
        // already shows that for the active tab (see renderStatusBar).
        this.status = "Query OK";
      })
      .catch((err: Error) => {
        tab.queryMs = Date.now() - start;
        tab.error = err.message;
        tab.results = [];
        this.status = `Query failed: ${err.message}`;
      });
  }

  /** The toolbar's primary Run action, and the menu bar's/Ctrl+Enter's "run the whole buffer" twin. */
  private _runTab(index: number): Promise<void> {
    const tab = this.tabs[index];
    if (!tab || tab.kind !== "query") return Promise.resolve();
    return this._runSql(index, tab.doc.getText());
  }

  /** "Run current": the statement `ui/sql-split.ts`'s own naive splitter finds the cursor sitting inside. */
  private _runCurrentStatement(index: number): Promise<void> {
    const tab = this.tabs[index];
    if (!tab || tab.kind !== "query") return Promise.resolve();
    const text = tab.doc.getText();
    const statement = statementAt(splitStatements(text), posToOffset(text, tab.doc.getSelection().head));
    if (!statement) {
      this.status = "No statement to run";
      return Promise.resolve();
    }
    return this._runSql(index, statement.text);
  }

  /** "Run selection": the editor's own selected text, verbatim -- a collapsed selection (just a cursor) has nothing to run. */
  private _runSelection(index: number): Promise<void> {
    const tab = this.tabs[index];
    if (!tab || tab.kind !== "query") return Promise.resolve();
    const selection = tab.doc.getSelection();
    if (selection.anchor.line === selection.head.line && selection.anchor.col === selection.head.col) {
      this.status = "No selection to run";
      return Promise.resolve();
    }
    const text = tab.doc.getText();
    const from = posToOffset(text, selection.anchor);
    const to = posToOffset(text, selection.head);
    return this._runSql(index, text.slice(Math.min(from, to), Math.max(from, to)));
  }

  /** Formats `tab`'s whole buffer in place with `sql-formatter`, same as Beekeeper's own "Open Query Formatter" (the toolbar's Format button, rather than a modal, at this tier -- see `ui/tabs.ts`'s own doc on the toolbar's scope). */
  private _formatTab(index: number): void {
    const tab = this.tabs[index];
    if (!tab || tab.kind !== "query") return;
    try {
      tab.doc.setText(formatSql(tab.doc.getText(), { language: "sql" }));
    } catch (err) {
      this.status = `Format failed: ${(err as Error).message}`;
    }
  }

  /**
   * The toolbar's Save button. No saved-query store exists in this tier
   * yet (persistence is its own kind of I/O, needing its own `services/`
   * interface per the root CLAUDE.md) -- an honest placeholder, the same
   * convention `_onShellEvent`'s Settings branch follows, rather than a
   * fake save.
   */
  private _saveTab(_index: number): void {
    this.status = "Save (not wired yet)";
  }

  /** A query tab's toolbar: `${tabId}:save`/`${tabId}:run`/`${tabId}:format` -- the Save/Run `Group`'s and the Format `Group`'s own action children, `ui/tabs.ts`'s own `renderQueryToolbar` built (the chevron between them is a separate `MenuButton`, not one of these three, and goes through `onRunMenu` instead). */
  private _onToolbarAction(tabId: string, actionId: string): Promise<void> | void {
    const index = this.tabs.findIndex((t) => t.id === tabId);
    if (index === -1) return;
    if (actionId === `${tabId}:save`) return this._saveTab(index);
    if (actionId === `${tabId}:run`) return this._runTab(index);
    if (actionId === `${tabId}:format`) return this._formatTab(index);
  }

  /**
   * The Run button's own chevron (`MenuButton`): opens the "Run current"/
   * "Run selection" dropdown as a `"context_menu"` overlay -- a
   * `MenuButton`'s own `menu` field paints nothing on its own, see
   * `ui/tabs.ts`'s own doc on `renderQueryToolbar`. Each item's own id is
   * handled in `_onEditorKey`'s `ContextMenuItemActivated` branch once it's
   * picked.
   *
   * `ToolbarStrip.onMenu` (`ToolbarEvent::MenuRequested` on the wire) hands
   * back only the `MenuButton`'s own id, no position or rect, and
   * `QuiApp.widgetState` has no bounds lookup for any widget kind -- there
   * is no real anchor this method can compute from the data the library
   * gives it (see `ui/tabs.ts`'s own gap list; JDonaghy/quadraui#3647).
   * A `"context_menu"` overlay's `anchor` argument is mandatory --
   * `showOverlay` raises `InvalidDescriptorError` for `null` -- so
   * `{ x: 0, y: 0 }` is the only value this call can pass; it is a
   * known-wrong placeholder (the dropdown paints at the surface's
   * top-left, over the menu bar, not under the chevron), not a chosen
   * position, and should be replaced with a real anchor once the library
   * exposes one.
   */
  private _onRunMenu(tabId: string): void {
    this.app.actions.showOverlay(
      "context_menu",
      { items: runMenuItems(tabId) },
      // Placeholder anchor: `ToolbarStrip.onMenu` passes no rect, so the
      // dropdown opens at the surface's top-left, not under the chevron.
      // TODO(JDonaghy/quadraui#3647): pass the chevron's rect once onMenu carries it.
      { x: 0, y: 0 },
    );
  }

  /** A click on the results area's own per-statement tab strip (`ui/tabs.ts`'s `renderResultsArea`), for a multi-statement run. */
  private _onResultActivate(tabId: string, index: number): void {
    const tab = this.tabs.find((t) => t.id === tabId);
    if (!tab || tab.kind !== "query") return;
    tab.activeResultIndex = index;
  }

  private _onMenuActivate(itemId: string): Promise<void> | void {
    if (itemId === "menu:new-tab") this._newTab();
    else if (itemId === "menu:run") this._runTab(this.activeTabIndex);
    else if (itemId === "menu:quit") this.app.quit();
    else if (itemId === "menu:view:toggle-sidebar") this.sidebarVisible = !this.sidebarVisible;
    else if (itemId.startsWith("menu:theme:")) {
      // `qui.setTheme` raises `ReentrantCallError` called straight from a
      // handler (same rule `setFocus`/`setCursor` document) -- unlike
      // those two, `QuiAppActions` has no deferred-queue twin for it, so
      // this defers past the current dispatch itself, on a microtask
      // (the handler's own returned promise settles before this app's
      // render, same as everything else below that returns one).
      const id = itemId.slice("menu:theme:".length);
      return Promise.resolve().then(() => this._applyTheme(id));
    }
  }

  /** The Run dropdown's own "Run current"/"Run selection" picks -- see `_onRunMenu`'s own doc. `id` is `${tabId}:run-current`/`${tabId}:run-selection`; the tab is whichever one's id this prefixes. */
  private _onRunMenuPick(id: string): Promise<void> | void {
    const suffix = id.endsWith(":run-current") ? ":run-current" : id.endsWith(":run-selection") ? ":run-selection" : null;
    if (!suffix) return;
    const tabId = id.slice(0, -suffix.length);
    const index = this.tabs.findIndex((t) => t.id === tabId);
    if (index === -1) return;
    return suffix === ":run-current" ? this._runCurrentStatement(index) : this._runSelection(index);
  }

  // A `CodeEditor`'s keystrokes aren't routed through the typed dispatch
  // the way a focused `Tree`/`List`/`Table` row's are -- its own doc says
  // to forward every event from `onEvent` into the focused tab's
  // `Document.handleKey` instead. Ctrl+Enter is claimed here first, ahead
  // of the editor, as the keyboard twin of each tab's own Run button. A
  // `ContextMenuItemActivated` is the Run dropdown's own pick (see
  // `_onRunMenu`) -- a top-level event like this one regardless of what's
  // focused, since the overlay that produced it already closed by the time
  // it fires.
  // Some `UiEvent`s (`"ContextMenuDismissed"`, `"WindowClose"`, ...) arrive
  // as bare strings, so the object check comes before any `in` lookup.
  private _onEditorKey(event: unknown): boolean | void {
    if (event && typeof event === "object" && "ContextMenuItemActivated" in event) {
      return this._onRunMenuPick((event as { ContextMenuItemActivated: string }).ContextMenuItemActivated);
    }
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

  /**
   * The shell's own chrome events -- a panel switch from the activity bar,
   * or a click on the Settings item pinned to its bottom edge. Never a
   * sidebar show/hide or resize: those are `app.shell`'s own queued state
   * (`toggleSidebar`, ...), not something this app tracks back.
   */
  private _onShellEvent(event: unknown): void {
    const obj = event as Record<string, unknown>;
    if ("PanelChanged" in obj) {
      this.activePanel = (obj.PanelChanged as { panel_id: string }).panel_id;
    } else if ("BottomItemClicked" in obj && (obj.BottomItemClicked as { id: string }).id === BOTTOM_SETTINGS) {
      // No settings screen in this tier yet -- honest placeholder rather
      // than a fake form, the same convention `_onMenuActivate`'s default
      // branch below follows.
      this.status = "Settings (not wired yet)";
    }
  }

  /**
   * `ShellOptions.sidebarView` -- the dock itself is always hidden on the
   * connection screen (there is no table list yet, and
   * `renderConnectionsScreen` already shows its own status/form full-
   * width, the same as real Beekeeper's `ConnectionInterface`, which has
   * no `GlobalSidebar`/`CoreSidebar` of its own either); on the workspace
   * screen it follows `sidebarVisible` (the View > Toggle Sidebar menu's
   * own flag). `setSidebarVisible` is this app's own state pushed to the
   * dock every render, never the dock's own `toggleSidebar` -- the two
   * would otherwise fight: a render right after a user click would re-
   * force whatever this computed last, undoing the click it was
   * responding to.
   */
  private _sidebarView() {
    const visible = this.screen === "workspace" && this.sidebarVisible;
    this.app?.shell?.setSidebarVisible(visible);
    if (!visible) return Text("");
    if (this.activePanel === PANEL_QUERIES) return renderEmptyPanel("No saved queries yet.");
    if (this.activePanel === PANEL_HISTORY) return renderEmptyPanel("No query history yet.");
    return renderSidebar({
      tables: this.tables,
      expandedTables: this.expandedTables,
      columnsByTable: this.columnsByTable,
      filterQuery: this.sidebarFilter,
      onFilterChange: (value: string) => (this.sidebarFilter = value),
      onToggleExpand: (path: number[]) => this._toggleTable(path),
      onActivateTable: (path: number[]) => this._openTableTab(path),
    });
  }

  /** `ShellOptions.statusBarView` -- blank on the connection screen (same reasoning as `_sidebarView`), else the connection/row-count/timing bar. */
  private _statusBarView() {
    if (this.screen !== "workspace") return Text("");
    return renderStatusBar(this.status, this.tabs[this.activeTabIndex], this.connectionType);
  }

  private _view() {
    if (this.screen === "connections") {
      return renderConnectionsScreen({
        connections: this.connections,
        selectedIndex: this.selectedConnectionIndex,
        recent: this.recentConnections,
        form: this.form,
        status: this.status,
        onSelect: (idx: number) => this._onSelectConnection(idx),
        onSelectRecent: (idx: number) => this._onSelectRecent(idx),
        onFieldChange: (patch: Partial<ConnectionFormState>) => this._onFieldChange(patch),
        onBrowse: () => this._onBrowse(),
        onNew: () => this._onNewConnection(),
        onSave: () => this._onSaveConnection(),
        onRemove: () => this._onRemoveConnection(),
        onConnect: () => this._onConnectClick(),
        onTest: () => this._onTestConnection(),
      });
    }

    return renderTabsArea(this.tabs, this.activeTabIndex, {
      onActivate: (i: number) => (this.activeTabIndex = i),
      onNewTab: () => this._newTab(),
      onRowsRequested: (tabId: string, start: number, count: number) => this._onTableRowsRequested(tabId, start, count),
      onSort: (tabId: string, col: number, ascending: boolean) => this._onTableSort(tabId, col, ascending),
      onToolbarAction: (tabId: string, actionId: string) => this._onToolbarAction(tabId, actionId),
      onRunMenu: (tabId: string) => this._onRunMenu(tabId),
      onResultActivate: (tabId: string, index: number) => this._onResultActivate(tabId, index),
      onFilterModeToggle: (tabId: string) => this._onTableFilterModeToggle(tabId),
      onFilterFieldChange: (tabId: string, rowIndex: number, field: string) => this._onTableFilterFieldChange(tabId, rowIndex, field),
      onFilterOpChange: (tabId: string, rowIndex: number, type: string) => this._onTableFilterOpChange(tabId, rowIndex, type),
      onFilterConjChange: (tabId: string, rowIndex: number, op: "AND" | "OR") => this._onTableFilterConjChange(tabId, rowIndex, op),
      onFilterValueChange: (tabId: string, rowIndex: number, value: string) => this._onTableFilterValueChange(tabId, rowIndex, value),
      onFilterAddRow: (tabId: string) => this._onTableFilterAddRow(tabId),
      onFilterRemoveRow: (tabId: string, rowIndex: number) => this._onTableFilterRemoveRow(tabId, rowIndex),
      onFilterRawChange: (tabId: string, value: string) => this._onTableFilterRawChange(tabId, value),
      onFilterApply: (tabId: string) => this._onTableFilterApply(tabId),
      onPageSizeChange: (tabId: string, size: number) => this._onTablePageSizeChange(tabId, size),
      onPagePrev: (tabId: string) => this._onTablePagePrev(tabId),
      onPageNext: (tabId: string) => this._onTablePageNext(tabId),
      onRefresh: (tabId: string) => this._onTableRefresh(tabId),
    });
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
