// Beekeeper's main workspace, built on @quadraui/node's `ShellApp`: a
// connection screen (saved connections, a per-driver form) up front, then
// -- once a connection succeeds -- the shell's own chrome takes over:
// an activity bar (`ui/shell.ts`'s panels -- Tables, Saved Queries, Run
// History, Settings), a sidebar body per panel (`ui/sidebar.ts` for the
// tables, `ui/query-panels.ts` for saved queries and run history), a main
// area of query tabs (`ui/tabs.ts`: a toolbar -- Save, Run with a "Run
// current"/"Run selection" dropdown, Format -- over a SQL CodeEditor, over
// a results area with one result per statement, Ctrl+Enter or Run to
// execute) and table tabs (a filtered, sorted, paged grid whose rows can
// be added, cloned and deleted and whose cells edited in place, then
// applied together or reset:
// `ui/table-edits.ts`, `_onTable*`), a status bar (connection name/type,
// row count, query time) and
// a menu bar (just the entries that already work: New Tab, Run, Quit,
// View > Toggle Sidebar, View > Theme, View > Confirm Before Closing
// Unsaved Tabs).
//
// Four overlays sit on top of that chrome:
// - Quick Search (Ctrl+P, `ui/quicksearch.ts`) swaps the whole body for a
//   table/view finder (`_openQuickSearch`/`_onQuickSearchConfirm`);
// - toasts (`_pushToast`) surface on a successful connect, a saved
//   connection and a non-fatal query error, each auto-dismissing on a
//   tick-driven timer (`_onTick`);
// - the lost-connection dialog (`_showLostConnectionDialog`, built on
//   `App.confirm`) offers Reconnect/Disconnect instead of a toast when a
//   query fails because the driver's own connection dropped
//   (`isConnectionLostError`) -- that needs a decision, not just a notice;
// - a dialog asks for a query's name the first time it is saved
//   (`_askName`, built on `App.showDialog`);
// - closing the window or File > Quit with unsaved tabs asks "Close this
//   window?" first (`_onWindowClose`), unless the user turned that off;
// - a right-click opens a `"context_menu"` overlay on a sidebar table row
//   (Open/Copy Name/Pin/Hide/Rename/Drop/Refresh, `_onSidebarContextMenu`), on a saved query
//   (Open/Rename/Delete) or a history row (Remove), on a results
//   row, query tab or table tab alike (Copy Value/Copy Row, and on a
//   table tab also Set as NULL and Add/Clone/Delete row,
//   `_onResultContextMenu`), and on
//   a tab strip entry (Close/Close
//   Others/Close All/Close Tabs to Right/Duplicate, `_onTabContextMenu`)
//   -- `_contextMenuTarget` carries which row/tab a picked item applies
//   to, since every menu below uses fixed item ids (see `ui/sidebar.ts`/
//   `ui/tabs.ts`'s own doc on why).
//
// The theme applied is one of `ui/themes.generated.ts`'s `THEMES` --
// generated from Beekeeper's own `apps/studio/public/themes/*/style.css`
// by `tools/generate-themes.ts`, so this fork's palette tracks upstream.
// `DEFAULT_THEME_ID` ("default-dark") applies at startup, matching
// Beekeeper's own default theme.
//
// The UI reaches the database only through a `DbService`
// (`services/db.ts`), saved connections only through a `ConnectionStore`
// (`services/connection-store.ts`), and saved queries and run history only
// through a `QueryStore` (`services/query-store.ts`). `node main.ts` uses
// the in-process implementations over the studio's real `SqliteClient`
// and app database models (`services/local-db.ts`, `services/local-
// connection-store.ts`, `services/local-query-store.ts`); tests and a
// future remote build pass their own.
//
//     tsx main.ts [--tui|--native]

import type { CellValue, ColumnInfo, ConnectionSpec, CreateTableRequest, DbService, DbSession, ExportJob, FilterClause, NewTableDefaults, OrderByClause, TableInfo } from "./services/db.ts";
import type { ExportFormState } from "./ui/export-dialog.ts";
import type { ConnectionInput, ConnectionRecord, ConnectionStore, ConnectionSummary } from "./services/connection-store.ts";
import type { HistoryEntry, QueryStore, SavedQuery } from "./services/query-store.ts";
import type { Pin, PinScope, PinStore } from "./services/pin-store.ts";
import type { HiddenEntity, HiddenStore } from "./services/hidden-store.ts";
import type { SettingsStore } from "./services/settings-store.ts";
import type { CellEditState } from "@quadraui/node/wire";
import type { Loadable } from "./ui/query-panels.ts";
import type { ColumnsByTable } from "./ui/sidebar.ts";
import type { ConnectionFormState, Driver } from "./ui/connections.ts";
import type { Appearance } from "./ui/settings.ts";
import type { NewTableTab, QueryResultSet, QueryTab, StructurePill, StructureTab, Tab, TableTab } from "./ui/types.ts";
import type { MenuRect } from "./ui/tabs.ts";
import type { ThemeEntry } from "./ui/themes.generated.ts";

// Before anything that can load the studio's logger: see console-to-file.ts.
if (process.argv.includes("--tui")) {
  const { redirectConsoleToFile, tuiLogPath } = require("./console-to-file.ts");
  redirectConsoleToFile(tuiLogPath());
}

const { Button, Checkbox, Column, Component, keyInfo, keyName, Row, ShellApp, Text, TextField } = require("@quadraui/node/app");
const { getCurrentCtx } = require("@quadraui/node");
const { renderSidebar, sidebarTableMenuItems } = require("./ui/sidebar.ts");
const { pinMatches } = require("./services/pin-store.ts");
const { createMemoryPinStore } = require("./services/memory-pin-store.ts");
const { hiddenMatches } = require("./services/hidden-store.ts");
const { createMemoryHiddenStore } = require("./services/memory-hidden-store.ts");
const { createMemorySettingsStore } = require("./services/memory-settings-store.ts");
const { APPEARANCE, DONT_CONFIRM_WINDOW_CLOSE, THEME_ID } = require("./services/settings-store.ts");
const { HISTORY_CONTEXT_MENU_ITEMS, renderHistoryPanel, renderSavedQueriesPanel, SAVED_QUERY_CONTEXT_MENU_ITEMS } = require("./ui/query-panels.ts");
const { ALL_DRIVER_TILES, blankForm, DEFAULT_PORTS, DRIVERS, isSupportedDriver, renderConnectionsScreen } = require("./ui/connections.ts");
const { toConnectionSpec } = require("./services/connection-store.ts");
const {
  createQueryTab,
  createTableTab,
  FILTER_OPERATORS,
  renderTabsArea,
  resultContextMenuItems,
  tabIsDirty,
  runMenuItems,
  tabContextMenuItems,
  tableRowContextMenuItems,
} = require("./ui/tabs.ts");
const {
  addRow,
  buildTableChanges,
  cellEditable,
  cellEditText,
  cloneRow,
  deleteRow,
  displayRowValues,
  editingDisabledReason,
  emptyPendingChanges,
  pendingCount,
  setCell,
  setCellNull,
  tableOffsetFor,
} = require("./ui/table-edits.ts");
const { cell } = require("./ui/util.ts");
const {
  addNewTableColumn,
  applyNewTableDefaults,
  buildCreateRequest,
  createNewTableTab,
  isNewTableToggle,
  newTableCellEditText,
  qualifiedName,
  removeNewTableColumn,
  setNewTableCell,
  toggleNewTableCell,
} = require("./ui/new-table.ts");
const {
  addKey,
  buildIndexRequest,
  buildRelationRequest,
  emptyPendingIndexes,
  emptyPendingRelations,
  isKeyPill,
  isUniqueCell,
  keyCanDrop,
  keyCellEditable,
  keyCellEditText,
  keyPendingCount,
  keyRows,
  setKeyCell,
  toggleKeyDrop,
  toggleKeyUnique,
} = require("./ui/structure-keys.ts");
const { createStructureTab } = require("./ui/structure.ts");
const { createSettingsTab, resolveThemeId, splitThemeId, toAppearance } = require("./ui/settings.ts");
const {
  addStructureColumn,
  buildAlterRequest,
  setStructureCell,
  structureCanDrop,
  structureCellEditable,
  structureCellEditText,
  structurePendingCount,
  structureRows,
  toggleStructureDrop,
  toggleStructureNullable,
  emptyPendingStructure,
} = require("./ui/structure-edits.ts");
const { exportDialogSize, exportDialogTitle, exportRequest, newExportForm, renderExportDialog } = require("./ui/export-dialog.ts");
const { DOWNLOAD_FORMATS, clipboardContents, downloadContents, downloadFileName, downloadMenuItems, downloadTitle, parseDownloadItem } = require("./ui/result-download.ts");

/**
 * A context menu's anchor for a toolbar menu button: the button's rect, so the
 * menu opens under it, or above it when there is no room below, and never
 * covers it. The rect is one cell taller at each end because quadraui places
 * the menu's items against the anchor and paints its border ring one cell
 * outside them, which would otherwise land on the button's own row
 * (JDonaghy/quadraui#4165; drop the extra cells once it ships).
 */
function menuAnchor(rect: MenuRect): { x: number; y: number; width: number; height: number } {
  return { x: rect.x, y: rect.y - 1, width: rect.width, height: rect.height + 2 };
}
const { QUICK_SEARCH_ID, renderQuickSearch } = require("./ui/quicksearch.ts");
const { renderStatusBar } = require("./ui/statusbar.ts");
const { renderMenuBar } = require("./ui/menubar.ts");
const { BOTTOM_SETTINGS, PANEL_HISTORY, PANEL_QUERIES, PANEL_TABLES, shellConfig } = require("./ui/shell.ts");
const { DEFAULT_THEME_ID, THEMES } = require("./ui/themes.generated.ts") as { DEFAULT_THEME_ID: string; THEMES: ThemeEntry[] };
const { applyFonts } = require("./ui/fonts.ts");
const { posToOffset, splitStatements, statementAt } = require("./ui/sql-split.ts");
const { format: formatSql } = require("sql-formatter");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// tsx hooks plain `require()` of `.ts` files and can wrap CJS
// `module.exports` in `{ __esModule, default }`, so read the export from
// either shape.
const _native = require("./native.ts");
const createNativeServices = _native.createNativeServices ?? _native.default.createNativeServices;

/** `onTick`'s own cadence, in seconds -- `@quadraui/node/examples/db_client_app.ts`'s own `DB_TICK_INTERVAL`. */
const TOAST_TICK_INTERVAL = 0.1;
/** Ticks a toast stays up before auto-dismissing (~2.4s) -- the same constant that example uses for its own toast. */
/** The most rows the Hidden Entities dialog shows at once; the rest follow as these are unhidden. */
const HIDDEN_DIALOG_MAX_ROWS = 10;

const TOAST_TICKS = 24;
/** The single toast id every `_pushToast` call shows -- a newer toast replaces whichever one is still open and restarts its countdown, same convention the example above follows. */
const TOAST_ID = "toast";

/** One button on a toast: `ToastActionClicked` reports its `id`. */
interface ToastAction {
  id: string;
  label: string;
  primary?: boolean;
}

/** The Export dialog's first Output Directory, as Beekeeper starts in the downloads folder: `~/Downloads` when it exists, else the home directory. */
function defaultExportDirectory(): string {
  const downloads = path.join(os.homedir(), "Downloads");
  return fs.existsSync(downloads) ? downloads : os.homedir();
}

/**
 * Whether `message` (a failed query's own `Error.message`) reads like the
 * driver's connection dropped out from under it, rather than an ordinary
 * SQL/syntax failure -- `_runSql`'s own trigger for the lost-connection
 * dialog instead of a plain toast. Matches common Node driver disconnect
 * wording (`pg`'s own "Connection terminated"/"terminating connection", a
 * bare socket error code, a client that's already closed) rather than any
 * one driver's exact string.
 *
 * Not exhaustive: `DbSession.query`'s own rejection (`services/db.ts`)
 * carries only a plain `Error`, no structured "this was a connection
 * drop" flag, so a driver whose wording isn't covered here still only
 * gets the ordinary query-error toast instead of the reconnect dialog.
 */
function isConnectionLostError(message: string): boolean {
  return /ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|connection terminated|terminating connection|connection is closed|connection is not open|server closed the connection|connection lost/i.test(
    message,
  );
}

/**
 * Which row a context menu's fixed-id items (`SIDEBAR_TABLE_CONTEXT_MENU_
 * ITEMS`/`resultContextMenuItems`) apply to -- stashed by `_onSidebar
 * ContextMenu`/`_onResultContextMenu` when the menu opens and read back
 * by `_onSidebarContextPick`/`_onResultContextPick` once a
 * `ContextMenuItemActivated` reply names which item was picked, since
 * that reply carries only the item's id, never which row's menu it came
 * from.
 */
type ContextMenuTarget =
  | { kind: "sidebar-table"; index: number }
  | { kind: "result-row"; tabId: string; /** A multi-statement query tab's own `QueryTab.results` index, or `-1` for a table tab's grid (one grid per tab, no "which result" concept of its own). */ resultIndex: number; rowIdx: number; /** The right-clicked column's index into the result's columns, `null` on the row numbers. */ col: number | null }
  | { kind: "structure-row"; tabId: string; row: number }
  | { kind: "new-table-row"; tabId: string; row: number }
  | { kind: "tab"; index: number }
  | { kind: "saved-query"; id: number }
  | { kind: "history"; id: number };

/**
 * `App.showDialog` walks its content again on every render, but only calls
 * a `Component`'s `view()` again, never a plain builder. Wrapping the
 * builder in one keeps a dialog's fields in step with the state they edit.
 */
class DialogView extends Component {
  private readonly build: () => unknown;

  constructor(build: () => unknown) {
    super();
    this.build = build;
  }

  view() {
    return this.build();
  }
}

class BeekeeperQuadraui {
  app: InstanceType<typeof ShellApp>;
  native: ReturnType<typeof createNativeServices>;

  status = "Not connected";
  /** `ConnectionSpec["client"]` of the live session, for the status bar's own type segment -- `null` before a connection succeeds. */
  connectionType: string | null = null;
  /** The open connection's display name (its saved name, else its path or driver), for the status bar; `null` when disconnected. */
  connectionName: string | null = null;

  db: DbService;
  connectionStore: ConnectionStore;
  queryStore: QueryStore;
  /** Where a saved connection's pins are kept. */
  pinStore: PinStore;
  /** Where a saved connection's hidden entities are kept. */
  hiddenStore: HiddenStore;
  /** Where user settings are read from and saved. */
  settingsStore: SettingsStore;
  /** Whether closing the window with unsaved tabs asks first: Beekeeper's "Confirm Before Closing Unsaved Tabs", the inverse of its `dontConfirmWindowClose` setting. */
  confirmWindowClose = true;
  /** Where an unsaved connection's pins are kept: in memory, fresh on each connect, so they last until it disconnects, as in Beekeeper. */
  private _sessionPins: PinStore = createMemoryPinStore();
  /** Where an unsaved connection's hidden entities are kept, likewise. */
  private _sessionHidden: HiddenStore = createMemoryHiddenStore();
  session: DbSession | null = null;
  /** The live session's own `ConnectionSpec`, set by `_onConnectClick` on success -- what `_reconnect` (the lost-connection dialog's own Reconnect) opens a fresh session against. `null` before the first successful connect. */
  private _connectionSpec: ConnectionSpec | null = null;

  /** `"connections"` until a connect succeeds, then `"workspace"` for the rest of the process -- the lost-connection dialog's own Disconnect (`_disconnectToConnectionsScreen`) is the only way back; there is no disconnect button on the workspace chrome itself. */
  screen: "connections" | "workspace" = "connections";
  connections: ConnectionSummary[] = [];
  selectedConnectionIndex: number | null = null;
  /** The connection screen's sidebar Filter text (`ui/connections.ts`). */
  connectionFilter = "";
  /** Saved connections connected to successfully this session, most recent first -- `ui/connections.ts`'s own Recent list. Session-only: there's no persisted "used connections" store yet. */
  recentConnections: ConnectionSummary[] = [];
  form: ConnectionFormState = blankForm();
  /** Resolves once the initial saved-connections list and settings have loaded -- tests await this before driving the connections screen. */
  ready: Promise<void>;

  tables: TableInfo[] = [];
  expandedTables: Set<number> = new Set();
  columnsByTable: ColumnsByTable = new Map();
  /** The open database's pins, in position order (`ui/sidebar.ts`'s Pinned list). */
  pins: Pin[] = [];
  /** The open database's hidden entities, which the Entities list leaves out. */
  hidden: HiddenEntity[] = [];
  /** The Pinned list's expanded rows, by table index. */
  expandedPins: Set<number> = new Set();
  /** Narrows the tables panel's tree to names containing this (case-insensitive) -- `ui/sidebar.ts`'s own filter box. */
  sidebarFilter = "";
  /** The open connection's saved id, or `null` when it isn't a saved connection: run history is kept per saved connection, so an unsaved one records none, as in Beekeeper. */
  connectionId: number | null = null;
  /** The Saved Queries panel's rows; loaded on connect and after every change. */
  savedQueries: Loadable<SavedQuery> = { state: "loading" };
  /** The Saved Queries panel's filter text. */
  savedFilter = "";
  /** The Run History panel's rows, every connection's; `ui/query-panels.ts` narrows them to the open one unless `historyShowAll`. */
  history: Loadable<HistoryEntry> = { state: "loading" };
  historyShowAll = false;

  /** Which activity-bar panel (`ui/shell.ts`'s `PANEL_TABLES`/`PANEL_QUERIES`/`PANEL_HISTORY`) the sidebar is currently showing. */
  activePanel: string = PANEL_TABLES;
  /** The View > Toggle Sidebar menu's own flag -- `_sidebarView` also hides the dock outright on the connection screen, regardless of this. */
  sidebarVisible = true;

  tabs: Tab[] = [];
  activeTabIndex = 0;
  private _tabSeq = 0;
  private _tableTabSeq = 0;
  private _structureTabSeq = 0;
  private _newTableSeq = 0;

  /** Quick Search's own open/closed flag (`ui/quicksearch.ts`) -- `_view` swaps the whole body for it while open, the same shape Settings/Palette already use upstream. */
  quickSearchOpen = false;
  quickSearchQuery = "";
  quickSearchSelectedIdx = 0;

  /** Ticks left before the open toast auto-dismisses; `0` when none is showing -- `_onTick`'s own countdown, `_pushToast`'s own reset. */
  private toastTicksLeft = 0;

  /** See `ContextMenuTarget`'s own doc. */
  private _contextMenuTarget: ContextMenuTarget | null = null;

  /** Whether `_confirmClose`'s dialog is open; further closes are ignored until it answers. */
  private _closeConfirmOpen = false;

  /** Whether the "Close this window?" dialog is open; further window closes are ignored until it answers. */
  private _windowCloseOpen = false;

  /**
   * Whether the last render was on a terminal's cell grid. The render
   * context only exists during a render, so a dialog opened from a click or
   * a menu pick reads this instead.
   */
  private _compact = true;

  /** The Export dialog's fields while it is open, else `null`. */
  exportForm: ExportFormState | null = null;
  /** The Export dialog's Output Directory: the last one chosen, as Beekeeper remembers it. */
  exportDirectory: string = defaultExportDirectory();
  /** Running exports by toast id: the job, the table's name and the file it writes. */
  exports = new Map<string, { job: ExportJob; name: string; filePath: string; hidden: boolean }>();
  private _exportSeq = 0;

  /** The id of whichever `ui/themes.generated.ts` entry is currently applied -- `DEFAULT_THEME_ID` until the View > Theme menu changes it. */
  themeId: string = DEFAULT_THEME_ID;
  /** Beekeeper's `themeId` and `appearance` settings: the family, and whether it follows the OS. `themeId` above is what they resolve to. */
  themeFamily = "default";
  appearance: Appearance = "dark";

  // 30 rows (M1's default) is enough for three flat widgets but not for a
  // menu bar, sidebar/tabs and status bar stacked at once -- too short and
  // the engine's own layout squeezes rows into each other, so a click at a
  // button's reported position lands on the pane behind it instead.
  // `queryStore` defaults to the real app database only when the
  // connection store does too. A caller that injects its own connection
  // store (every test does) gets an in-memory query store unless it passes
  // one, so a headless run never writes queries into the user's own app db.
  // `pinStore` and `settingsStore` follow the same rule.
  constructor(
    width = 100,
    height = 40,
    db?: DbService,
    connectionStore?: ConnectionStore,
    queryStore?: QueryStore,
    pinStore?: PinStore,
    settingsStore?: SettingsStore,
    hiddenStore?: HiddenStore,
  ) {
    this.db = db ?? require("./services/local-db.ts").createLocalDbService();
    this.connectionStore = connectionStore ?? require("./services/local-connection-store.ts").createLocalConnectionStore();
    this.queryStore =
      queryStore ??
      (connectionStore
        ? require("./services/memory-query-store.ts").createMemoryQueryStore()
        : require("./services/local-query-store.ts").createLocalQueryStore());
    this.pinStore = pinStore ?? (connectionStore ? createMemoryPinStore() : require("./services/local-pin-store.ts").createLocalPinStore());
    this.hiddenStore =
      hiddenStore ?? (connectionStore ? createMemoryHiddenStore() : require("./services/local-hidden-store.ts").createLocalHiddenStore());
    this.settingsStore =
      settingsStore ?? (connectionStore ? createMemorySettingsStore() : require("./services/local-settings-store.ts").createLocalSettingsStore());
    this.app = new ShellApp(width, height, {
      view: () => this._view(),
      onEvent: (event: unknown) => this._onEditorKey(event),
      onWindowClose: () => this._onWindowClose(),
      onTick: () => this._onTick(),
      tickInterval: TOAST_TICK_INTERVAL,
      shell: {
        config: shellConfig(),
        titleBarView: () => renderMenuBar((id: string) => this._onMenuActivate(id), THEMES, this.themeId, this.confirmWindowClose, this.session !== null),
        statusBarView: () => this._statusBarView(),
        sidebarView: () => this._sidebarView(),
        onShellEvent: (event: unknown) => this._onShellEvent(event),
      },
    });
    this.native = createNativeServices(this.app.qui, this.app.actions);
    this._applyTheme(this.themeId);
    applyFonts(this.app.qui);
    this._newTab();
    this.ready = Promise.all([this._loadConnections(), this._loadSettings()]).then(() => undefined);
  }

  /** Looks `id` up in `ui/themes.generated.ts`'s `THEMES` and pushes it onto the backend via `qui.setTheme` -- a no-op (bar the id update) for an id that isn't there, same "ignore, don't throw" contract `_onMenuActivate`'s other branches follow. */
  private _applyTheme(id: string): void {
    const theme = THEMES.find((t) => t.id === id);
    if (!theme) return;
    this.themeId = id;
    this.app.qui.setTheme(theme.theme);
  }

  /**
   * Beekeeper's own notifications: connected, a connection saved, a
   * non-fatal query error (see `_runSql`'s own catch for when a query
   * error is *not* "non-fatal" -- a dropped connection opens the
   * reconnect dialog instead, never a toast). Each call replaces
   * whichever toast is still open (the same fixed `TOAST_ID` every call
   * uses) and restarts its countdown; `_onTick` ends it once that
   * countdown reaches zero.
   */
  private _pushToast(title: string, severity: "Info" | "Success" | "Warning" | "Error", actions: ToastAction[] = []): void {
    this.app.actions.showOverlay("toast", { id: TOAST_ID, title, severity, actions }, null);
    this.toastTicksLeft = TOAST_TICKS;
  }

  /** `ShellApp`'s own `onTick`, every `TOAST_TICK_INTERVAL` -- the open toast's own countdown; nothing else in this shell is tick-driven yet. */
  private _onTick(): void {
    if (this.toastTicksLeft > 0) {
      this.toastTicksLeft -= 1;
      if (this.toastTicksLeft === 0) this.app.actions.dismissOverlay(TOAST_ID);
    }
  }

  // Most of these return their promise so the handlers that call them do
  // too: @quadraui/node awaits a promise returned from an `on*` callback
  // and re-renders when it settles, and `App.drain()` (used by the tests)
  // waits on exactly those promises.

  /** Reads the settings the shell uses; a store that fails keeps the defaults. */
  private async _loadSettings(): Promise<void> {
    try {
      this.confirmWindowClose = !(await this.settingsStore.getBool(DONT_CONFIRM_WINDOW_CLOSE, false));
    } catch {
      // Keeps the default.
    }
    try {
      const family = await this.settingsStore.getString(THEME_ID, this.themeFamily);
      const appearance = toAppearance(await this.settingsStore.getString(APPEARANCE, this.appearance));
      this.themeFamily = family;
      this.appearance = appearance;
      this._applyTheme(resolveThemeId(THEMES, family, appearance, this._systemDark()));
    } catch {
      // Keeps the default theme.
    }
  }

  /** Whether the OS prefers a dark appearance. The headless backend reads `$COLORFGBG` and raises without it; that reads as dark, the fork's default. */
  private _systemDark(): boolean {
    try {
      return !!(this.app.qui.systemTheme() as { dark?: boolean }).dark;
    } catch {
      return true;
    }
  }

  /**
   * Settings > Theme and Appearance, and View > Theme: the theme a family
   * and appearance stand for is applied (deferred past the current dispatch,
   * as `_applyTheme`'s caller must) and both are saved as Beekeeper's
   * `themeId` and `appearance`.
   */
  private _chooseTheme(family: string, appearance: Appearance): Promise<void> {
    this.themeFamily = family;
    this.appearance = appearance;
    const id = resolveThemeId(THEMES, family, appearance, this._systemDark());
    return Promise.resolve()
      .then(() => this._applyTheme(id))
      .then(() => Promise.all([this.settingsStore.setString(THEME_ID, family), this.settingsStore.setString(APPEARANCE, appearance)]))
      .then(() => undefined)
      .catch((err: Error) => {
        this.status = `Settings Error: ${err.message}`;
        this._pushToast(this.status, "Error");
      });
  }

  /** The activity bar's Settings item: opens the Settings tab, or shows the one already open. */
  private _openSettingsTab(): void {
    const existing = this.tabs.findIndex((t) => t.kind === "settings");
    if (existing !== -1) {
      this.activeTabIndex = existing;
      return;
    }
    this.tabs.push(createSettingsTab());
    this.activeTabIndex = this.tabs.length - 1;
  }

  /** View > Confirm Before Closing Unsaved Tabs, and the close dialog's "Don't show this again": saved as Beekeeper's `dontConfirmWindowClose`. */
  private _setConfirmWindowClose(enabled: boolean): Promise<void> {
    this.confirmWindowClose = enabled;
    return this.settingsStore.setBool(DONT_CONFIRM_WINDOW_CLOSE, !enabled).catch((err: Error) => {
      this.status = `Settings Error: ${err.message}`;
      this._pushToast(this.status, "Error");
    });
  }

  /**
   * The window's close control (and File > Quit, through `_quit`). With
   * unsaved tabs and the confirm turned on, it keeps the window open and
   * asks "Close this window?", as Beekeeper's `CoreTabs.handleWindowClose`
   * does; Close Window then quits. Returns whether the close was vetoed.
   */
  private _onWindowClose(): boolean {
    if (this._windowCloseOpen) return true;
    const unsaved = this.tabs.filter(tabIsDirty).length;
    if (!this.confirmWindowClose || unsaved === 0) return false;
    this._showWindowCloseDialog(unsaved);
    return true;
  }

  /** File > Quit: quits now unless `_onWindowClose` asks first. */
  private _quit(): void {
    if (!this._onWindowClose()) this.app.quit();
  }

  /** Beekeeper's "Close this window?" dialog: the unsaved count, a "Don't show this again" checkbox, and Cancel/Close Window. */
  private _showWindowCloseDialog(unsaved: number): void {
    let dontAskAgain = false;
    const compact = this._compact;
    const message = `You have ${unsaved} unsaved ${unsaved === 1 ? "tab" : "tabs"}. Are you sure?`;
    // Layout pixels: a terminal row is 16 and a column 8.
    const [line, check, gap] = compact ? [16, 16, 16] : [20, 26, 12];
    const content = () =>
      Column(
        [
          Text(message, { size: line }),
          Row(
            [
              Checkbox(dontAskAgain, { id: "window-close:dont-ask", size: compact ? 32 : 24, onChange: (value: boolean) => (dontAskAgain = value) }),
              Text("Don't show this again", { size: "1fr", valign: "Center" }),
            ],
            { size: check, gap: 8 },
          ),
        ],
        { gap },
      );
    this._windowCloseOpen = true;
    this.app.showDialog(new DialogView(content), {
      title: "Close this window?",
      buttons: [
        { id: "cancel", label: "Cancel", is_cancel: true },
        { id: "close", label: "Close Window", is_default: true },
      ],
      onClose: (id: string) => {
        this._windowCloseOpen = false;
        if (id !== "close") return;
        const saved = dontAskAgain ? this._setConfirmWindowClose(false) : Promise.resolve();
        return saved.then(() => this.app.quit());
      },
      width: compact ? 50 : 420,
      height: compact ? 3 : line + gap + check,
    });
  }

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
      port: record.port != null ? String(record.port) : String(DEFAULT_PORTS[record.driver as Driver] ?? 5432),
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

  /** A Connection Type pick: switches the form for a driver `DbService` connects, refuses any other with a status note. */
  private _onDriverChange(driver: string): void {
    if (isSupportedDriver(driver)) {
      // A port nobody has changed follows the switch: Postgres' 5432 becomes MySQL's 3306. The blank form starts on SQLite with 5432 in it, so any driver's default counts as unchanged.
      const untouched = this.form.port === "" || Object.values(DEFAULT_PORTS).some((p) => p !== null && String(p) === this.form.port);
      const next = DEFAULT_PORTS[driver as Driver];
      if (untouched && next !== null) this.form.port = String(next);
      this.form.driverIdx = DRIVERS.indexOf(driver);
      return;
    }
    const label = ALL_DRIVER_TILES.find((d: { value: string }) => d.value === driver)?.label ?? driver;
    this.status = `${label} isn't supported yet`;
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
        this._pushToast(this.status, "Success");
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
        this._connectionSpec = spec;
        this.screen = "workspace";
        this.connectionType = spec.client;
        this.connectionName = this.form.name || this.form.path || spec.client;
        this.connectionId = this.form.id;
        this.status = `Connected: ${this.connectionName}`;
        this._pushToast(this.status, "Success");
        if (this.form.id !== null) {
          this._recordRecent({ id: this.form.id, name: this.form.name, driver: DRIVERS[this.form.driverIdx] });
        }
        const tables = session
          .listTables()
          .then((tables) => {
            this.tables = tables;
          })
          .catch((err: Error) => {
            this.status = `Schema failed: ${err.message}`;
          });
        this._sessionPins = createMemoryPinStore();
        this._sessionHidden = createMemoryHiddenStore();
        return Promise.all([tables, this._loadSavedQueries(), this._loadHistory(), this._loadPins(), this._loadHidden()]).then(() => {});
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

  /**
   * `LostConnectionModal.vue`'s own Reconnect/Disconnect dialog, opened
   * by `_runSql`'s catch once `isConnectionLostError` says a query
   * failed because the driver's own connection dropped. `App.confirm` is
   * the queued, callback-safe form of a `"message_dialog"` overlay --
   * safe to call from inside `_runSql`'s own `.catch`, itself already
   * running inside a node callback's returned promise chain.
   */
  private _showLostConnectionDialog(message: string): Promise<void> {
    return this.app
      .confirm(
        "Lost Connection",
        `${message} Would you like to reconnect?`,
        [
          { id: "reconnect", label: "Reconnect", is_default: true },
          { id: "disconnect", label: "Disconnect", is_cancel: true },
        ],
        "error",
      )
      .then((id: string) => (id === "reconnect" ? this._reconnect() : this._disconnectToConnectionsScreen()));
  }

  /**
   * The lost-connection dialog's own Reconnect: a fresh `DbService.connect`
   * against the same `ConnectionSpec` the live session opened with. The
   * old session is already dead (that's why the dialog is open), but
   * closes it best-effort first anyway, in case its driver left the pool
   * half-open rather than fully releasing it.
   */
  private _reconnect(): Promise<void> {
    if (!this._connectionSpec) return Promise.resolve();
    this.status = "Reconnecting...";
    const oldSession = this.session;
    const closingOld = oldSession ? oldSession.close().catch(() => {}) : Promise.resolve();
    return closingOld
      .then(() => this.db.connect(this._connectionSpec as ConnectionSpec))
      .then((session) => {
        this.session = session;
        this.status = "Connected";
        this._pushToast(this.status, "Success");
      })
      .catch((err: Error) => {
        this.status = `Reconnect failed: ${err.message}`;
      });
  }

  /**
   * The lost-connection dialog's own Disconnect: back to the connections
   * screen -- see `screen`'s own doc for why this is the only way there.
   * Clears every piece of workspace state the dropped session owned
   * (`tables`, `expandedTables`, `columnsByTable` is keyed by table
   * *index*, so a stale entry under a new connection's table list would
   * show the wrong columns; `tabs`/`activeTabIndex`, `_connectionSpec`,
   * `sidebarFilter`), so the next `_onConnectClick` starts from a clean
   * slate rather than mixing the old database's cached rows into the new
   * one's sidebar/tabs.
   */
  private _disconnectToConnectionsScreen(): Promise<void> {
    const closing = this.session ? this.session.close().catch(() => {}) : Promise.resolve();
    return closing.then(() => {
      this.session = null;
      this._connectionSpec = null;
      this.connectionType = null;
      this.connectionName = null;
      this.connectionId = null;
      this.savedFilter = "";
      this.screen = "connections";
      this.status = "Disconnected";
      this.tables = [];
      this.expandedTables = new Set();
      this.columnsByTable = new Map();
      this.pins = [];
      this.hidden = [];
      this.expandedPins = new Set();
      this.sidebarFilter = "";
      this.tabs = [];
      this.activeTabIndex = 0;
      this._tabSeq = 0;
      this._tableTabSeq = 0;
      this._structureTabSeq = 0;
      this._newTableSeq = 0;
      this._newTab();
    });
  }

  /** Fetches `index`'s column list via `DbSession.listColumns` and caches the result in `columnsByTable` -- the shared tail of `_toggleTable`'s own cache-miss path and `_refreshTableColumns`'s own forced refetch. */
  private _fetchTableColumns(index: number): Promise<void> | void {
    if (!this.session) return;
    const table = this.tables[index];
    if (!table) return;
    this.columnsByTable.set(index, "loading");
    return this.session
      .listColumns(table.name, table.schema)
      .then((columns: ColumnInfo[]) => {
        this.columnsByTable.set(index, columns);
      })
      .catch((err: Error) => {
        this.columnsByTable.set(index, []);
        this.status = `Schema failed: ${err.message}`;
      });
  }

  private _toggleTable(path: number[]): Promise<void> | void {
    const i = path[0];
    if (this.expandedTables.has(i)) {
      this.expandedTables.delete(i);
      return;
    }
    this.expandedTables.add(i);
    if (this.columnsByTable.has(i)) return;
    return this._fetchTableColumns(i);
  }

  /** A Pinned list row's expand toggle: the same column fetch as `_toggleTable`, with the Pinned list's own expanded set. */
  private _togglePinExpand(path: number[]): Promise<void> | void {
    const i = path[0];
    if (this.expandedPins.has(i)) {
      this.expandedPins.delete(i);
      return;
    }
    this.expandedPins.add(i);
    if (this.columnsByTable.has(i)) return;
    return this._fetchTableColumns(i);
  }

  /** The sidebar table context menu's own Refresh -- drops the cached column list and re-fetches it when the row's currently expanded in either list (there's nothing on screen to refresh otherwise, but the dropped cache still means the next expand sees fresh data rather than the stale entry). */
  private _refreshTableColumns(index: number): Promise<void> | void {
    this.columnsByTable.delete(index);
    if (!this.expandedTables.has(index) && !this.expandedPins.has(index)) return;
    return this._fetchTableColumns(index);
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
    const tab = createTableTab(`table:${this._tableTabSeq}`, table.name, table.schema, table.kind);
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

  /** `this.tables`' index of the table or view named `name` in `schema`, or -1. */
  private _tableIndex(name: string, schema: string | null): number {
    return this.tables.findIndex((t) => t.name === name && t.schema === schema);
  }

  /**
   * Opens the Structure tab for `this.tables[index]`, or reveals the one
   * already open for it, as `_openTableTab` does for the data tab.
   */
  private _openStructureTab(index: number): Promise<void> | void {
    if (!this.session) return;
    const table = this.tables[index];
    if (!table) return;
    const existing = this.tabs.findIndex(
      (t): t is StructureTab => t.kind === "structure" && t.tableName === table.name && t.schema === table.schema,
    );
    if (existing !== -1) {
      this.activeTabIndex = existing;
      return;
    }
    this._structureTabSeq += 1;
    const tab = createStructureTab(`structure:${this._structureTabSeq}`, table.name, table.schema, table.kind);
    this.tabs.push(tab);
    this.activeTabIndex = this.tabs.length - 1;
    return this._loadStructure(tab);
  }

  private async _loadStructure(tab: StructureTab): Promise<void> {
    const session = this.session;
    if (!session) return;
    tab.error = null;
    try {
      tab.structure = await session.describeTable(tab.tableName, tab.schema, tab.entityKind);
    } catch (err) {
      tab.error = `Couldn't load the structure of ${tab.tableName}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  private _structureTabById(tabId: string): StructureTab | undefined {
    return this.tabs.find((t): t is StructureTab => t.kind === "structure" && t.id === tabId);
  }

  /** A table tab's "Structure" button. */
  private _onOpenStructureFromTable(tabId: string): Promise<void> | void {
    const tab = this._tableTabById(tabId);
    if (!tab) return;
    return this._openStructureTab(this._tableIndex(tab.tableName, tab.schema));
  }

  /** A Structure tab's "Data" button. */
  private _onOpenDataFromStructure(tabId: string): Promise<void> | void {
    const tab = this._structureTabById(tabId);
    if (!tab) return;
    const index = this._tableIndex(tab.tableName, tab.schema);
    if (index === -1) return;
    return this._openTableTab([index]);
  }

  private _onStructurePill(tabId: string, pill: StructurePill): void {
    const tab = this._structureTabById(tabId);
    if (!tab) return;
    tab.activePill = pill;
    // Each pill's grid has its own rows: what was selected or being edited doesn't carry over.
    tab.selectedRow = null;
    tab.editing = null;
    tab.applyError = null;
  }

  private _onStructureRefresh(tabId: string): Promise<void> | void {
    const tab = this._structureTabById(tabId);
    if (!tab) return;
    tab.structure = null;
    tab.applyError = null;
    return this._loadStructure(tab);
  }

  // ---- New Table (`ui/new-table.ts`) ----

  /**
   * File > New Table and the sidebar's "+": opens Beekeeper's table builder.
   * A driver that can't create tables gets a message instead, as Beekeeper
   * dims the menu item with the same reason.
   */
  private _openNewTableTab(): Promise<void> | void {
    const session = this.session;
    if (!session) return;
    return session
      .newTableDefaults()
      .then((defaults: NewTableDefaults) => {
        if (!defaults.allowed) {
          this._pushToast(`Creating tables is not supported for ${this.connectionType ?? "this connection"}`, "Warning");
          return;
        }
        this._newTableSeq += 1;
        const tab = createNewTableTab(`new-table:${this._newTableSeq}`);
        applyNewTableDefaults(tab, defaults);
        this.tabs.push(tab);
        this.activeTabIndex = this.tabs.length - 1;
      })
      .catch((err: Error) => this._pushToast(`Couldn't start a new table: ${err.message}`, "Error"));
  }

  private _newTableById(tabId: string): NewTableTab | undefined {
    return this.tabs.find((t): t is NewTableTab => t.kind === "new-table" && t.id === tabId);
  }

  private _onNewTableName(tabId: string, value: string): void {
    const tab = this._newTableById(tabId);
    if (!tab) return;
    tab.name = value;
    tab.error = null;
  }

  private _onNewTableSchema(tabId: string, value: string): void {
    const tab = this._newTableById(tabId);
    if (!tab) return;
    tab.schema = value;
    tab.error = null;
  }

  private _onNewTableSelect(tabId: string, row: number): void {
    const tab = this._newTableById(tabId);
    if (tab) tab.selectedRow = row;
  }

  /** Nullable and Primary flip; any other cell starts its inline edit, from the value rather than its painted text. */
  private _beginNewTableEdit(tab: NewTableTab, row: number, col: number, edit: CellEditState | null): void {
    if (!tab.columns[row]) return;
    tab.selectedRow = row;
    tab.error = null;
    if (isNewTableToggle(tab, col)) {
      toggleNewTableCell(tab, row, col);
      return;
    }
    const text = newTableCellEditText(tab, row, col);
    const cursor = edit && text === edit.text ? edit.cursor : Buffer.byteLength(text);
    tab.editing = { row, col, edit: { text, cursor } };
  }

  private _onNewTableEditRequest(tabId: string, row: number, col: number): void {
    const tab = this._newTableById(tabId);
    if (tab) this._beginNewTableEdit(tab, row, col, null);
  }

  private _onNewTableEditStart(tabId: string, row: number, col: number, edit: CellEditState): void {
    const tab = this._newTableById(tabId);
    if (tab) this._beginNewTableEdit(tab, row, col, edit);
  }

  private _onNewTableEditChange(tabId: string, edit: CellEditState): void {
    const tab = this._newTableById(tabId);
    if (tab?.editing) tab.editing.edit = edit;
  }

  private _onNewTableEditCommit(tabId: string, row: number, col: number, text: string): void {
    const tab = this._newTableById(tabId);
    if (!tab) return;
    const editing = tab.editing;
    tab.editing = null;
    const at = editing ?? { row, col };
    setNewTableCell(tab, at.row, at.col, text);
  }

  private _onNewTableEditCancel(tabId: string): void {
    const tab = this._newTableById(tabId);
    if (tab) tab.editing = null;
  }

  private _onNewTableContextMenu(tabId: string, row: number, position: { x: number; y: number }): void {
    const tab = this._newTableById(tabId);
    if (!tab?.columns[row]) return;
    tab.selectedRow = row;
    this._contextMenuTarget = { kind: "new-table-row", tabId, row };
    this.app.actions.showOverlay("context_menu", { items: [{ id: "new-table-ctx:remove", label: cell("Remove column"), disabled: false }] }, position);
  }

  private _onNewTableContextPick(id: string): void {
    const target = this._contextMenuTarget;
    this._contextMenuTarget = null;
    if (!target || target.kind !== "new-table-row" || id !== "new-table-ctx:remove") return;
    const tab = this._newTableById(target.tabId);
    if (!tab) return;
    removeNewTableColumn(tab, target.row);
    tab.selectedRow = null;
    tab.editing = null;
  }

  private _onNewTableAdd(tabId: string): void {
    const tab = this._newTableById(tabId);
    if (!tab) return;
    const row = addNewTableColumn(tab);
    if (row !== null) tab.selectedRow = row;
  }

  /**
   * Create Table and Ctrl+S: creates the table, reloads the sidebar, opens
   * the new table's Structure tab and closes this one, as Beekeeper's
   * builder does. An error (an empty name, or the driver's own) stays under
   * the grid and the tab stays open with everything as it was.
   */
  private _onNewTableCreate(tabId: string): Promise<void> | void {
    const tab = this._newTableById(tabId);
    const session = this.session;
    if (!tab || !session || !tab.defaults || tab.creating) return;
    tab.error = null;
    let request: CreateTableRequest;
    try {
      request = buildCreateRequest(tab);
    } catch (err) {
      tab.error = (err as Error).message;
      return;
    }
    tab.creating = true;
    return session
      .createTable(request)
      .then(() => this._reloadTables())
      .then(() => {
        this._pushToast(`${qualifiedName(tab)} created`, "Success");
        const at = this.tabs.indexOf(tab);
        if (at !== -1) this._closeTabAt(at);
        const index = this.tables.findIndex((t) => t.name === request.name && (request.schema === null || t.schema === request.schema));
        if (index !== -1) return this._openStructureTab(index);
      })
      .catch((err: Error) => {
        tab.error = err.message;
      })
      .finally(() => {
        tab.creating = false;
      });
  }

  /** Copy to SQL: the `CREATE TABLE`, formatted, in a new query tab. */
  private _onNewTableCopySql(tabId: string): Promise<void> | void {
    const tab = this._newTableById(tabId);
    const session = this.session;
    if (!tab || !session || !tab.defaults) return;
    tab.error = null;
    let request: CreateTableRequest;
    try {
      request = buildCreateRequest(tab);
    } catch (err) {
      tab.error = (err as Error).message;
      return;
    }
    return session
      .createTableSql(request)
      .then((sql: string) => {
        this._newTab();
        this.tabs[this.activeTabIndex].doc.setText(this._formatScript(sql));
      })
      .catch((err: Error) => {
        tab.error = err.message;
      });
  }

  private _onStructureSelect(tabId: string, row: number): void {
    const tab = this._structureTabById(tabId);
    if (tab) tab.selectedRow = row;
  }

  /** The Nullable cell has no text to edit: F2 and a double-click on it flip it. Any other editable cell starts its inline edit. */
  private _beginStructureEdit(tab: StructureTab, row: number, col: number, edit: CellEditState | null): void {
    const pill = tab.activePill;
    if (isKeyPill(pill)) {
      if (!keyCellEditable(tab, pill, row, col)) return;
      tab.selectedRow = row;
      if (isUniqueCell(pill, col)) {
        toggleKeyUnique(tab, row);
        return;
      }
    } else {
      if (pill !== "columns" || !structureCellEditable(tab, row, col)) return;
      tab.selectedRow = row;
      if (col === 2) {
        toggleStructureNullable(tab, row);
        return;
      }
    }
    const text = isKeyPill(pill) ? keyCellEditText(tab, pill, row, col) : structureCellEditText(tab, row, col);
    // The grid seeds a double-click with the text it paints ("(NULL)" for no default), so the edit starts from the value instead.
    const cursor = edit && text === edit.text ? edit.cursor : Buffer.byteLength(text);
    tab.editing = { row, col, edit: { text, cursor } };
  }

  private _onStructureEditRequest(tabId: string, row: number, col: number): void {
    const tab = this._structureTabById(tabId);
    if (tab) this._beginStructureEdit(tab, row, col, null);
  }

  private _onStructureEditStart(tabId: string, row: number, col: number, edit: CellEditState): void {
    const tab = this._structureTabById(tabId);
    if (tab) this._beginStructureEdit(tab, row, col, edit);
  }

  private _onStructureEditChange(tabId: string, edit: CellEditState): void {
    const tab = this._structureTabById(tabId);
    if (tab?.editing) tab.editing.edit = edit;
  }

  /** Enter or Tab on an inline edit: the cell takes the text, as a pending change (`ui/structure-edits.ts`'s `setStructureCell`). */
  private _onStructureEditCommit(tabId: string, row: number, col: number, text: string): void {
    const tab = this._structureTabById(tabId);
    if (!tab) return;
    const editing = tab.editing;
    tab.editing = null;
    // The edited cell is the one the edit began on, whatever the grid's cursor says now.
    const at = editing ?? { row, col };
    if (isKeyPill(tab.activePill)) setKeyCell(tab, tab.activePill, at.row, at.col, text);
    else if (tab.activePill === "columns") setStructureCell(tab, at.row, at.col, text);
  }

  private _onStructureEditCancel(tabId: string): void {
    const tab = this._structureTabById(tabId);
    if (tab) tab.editing = null;
  }

  /** The grid's row menu: Beekeeper's trash button, as a menu item, worded for the pill showing. */
  private _onStructureContextMenu(tabId: string, row: number, position: { x: number; y: number }): void {
    const tab = this._structureTabById(tabId);
    if (!tab || tab.activePill === "triggers") return;
    tab.selectedRow = row;
    this._contextMenuTarget = { kind: "structure-row", tabId, row };
    const pill = tab.activePill;
    const noun = pill === "columns" ? "column" : pill === "indexes" ? "index" : "relation";
    let fresh = false;
    let dropped = false;
    let canDrop = false;
    if (pill === "columns") {
      const at = structureRows(tab)[row];
      fresh = at?.kind === "add";
      dropped = !!at?.dropped;
      canDrop = structureCanDrop(tab, row);
    } else {
      const at = keyRows(tab, pill)[row];
      fresh = at?.kind === "add";
      dropped = !!at?.dropped;
      canDrop = keyCanDrop(tab, pill, row);
    }
    const label = fresh ? `Delete ${noun}` : dropped ? `Restore ${noun}` : `Remove ${noun}`;
    this.app.actions.showOverlay("context_menu", { items: [{ id: "structure-ctx:drop", label: cell(label), disabled: !canDrop }] }, position);
  }

  private _onStructureContextPick(id: string): void {
    const target = this._contextMenuTarget;
    this._contextMenuTarget = null;
    if (!target || target.kind !== "structure-row" || id !== "structure-ctx:drop") return;
    const tab = this._structureTabById(target.tabId);
    if (!tab) return;
    if (isKeyPill(tab.activePill)) toggleKeyDrop(tab, tab.activePill, target.row);
    else if (tab.activePill === "columns") toggleStructureDrop(tab, target.row);
    tab.selectedRow = null;
  }

  /** "+": a new column, index or relation at the end of the grid showing, selected. */
  private _onStructureAdd(tabId: string): void {
    const tab = this._structureTabById(tabId);
    if (!tab) return;
    const row = tab.activePill === "columns" ? addStructureColumn(tab) : addKey(tab, tab.activePill);
    if (row === null) return;
    tab.selectedRow = row;
  }

  private _onStructureReset(tabId: string): void {
    const tab = this._structureTabById(tabId);
    if (tab) this._resetStructureChanges(tab);
  }

  /** Drops the pending changes of the pill showing. */
  private _resetStructureChanges(tab: StructureTab): void {
    if (tab.activePill === "columns") tab.pending = emptyPendingStructure();
    else if (tab.activePill === "indexes") tab.pendingIndexes = emptyPendingIndexes();
    else if (tab.activePill === "relations") tab.pendingRelations = emptyPendingRelations();
    tab.editing = null;
    tab.selectedRow = null;
    tab.applyError = null;
  }

  /** What Apply (N) counts on the pill showing. */
  private _structurePendingCount(tab: StructureTab): number {
    return tab.activePill === "columns" ? structurePendingCount(tab.pending) : keyPendingCount(tab, tab.activePill);
  }

  /**
   * Apply and Ctrl+S: sends every change pending on the pill showing at once
   * (columns, indexes or foreign keys), then reloads the structure and the
   * sidebar's columns for the table. On an error nothing was applied, the
   * changes stay pending and the message shows under the grid.
   */
  private _onStructureApply(tabId: string): Promise<void> | void {
    const tab = this._structureTabById(tabId);
    const session = this.session;
    if (!tab || !session || this._structurePendingCount(tab) === 0) return;
    tab.applyError = null;
    const pill = tab.activePill;
    let run: Promise<void>;
    try {
      run =
        pill === "indexes"
          ? session.alterIndex(buildIndexRequest(tab))
          : pill === "relations"
            ? session.alterRelation(buildRelationRequest(tab))
            : session.alterTable(buildAlterRequest(tab));
    } catch (err) {
      tab.applyError = (err as Error).message;
      return;
    }
    const done = { columns: `${tab.tableName} Updated`, indexes: "Indexes Updated", relations: "Relations Updated", triggers: "" }[pill];
    return run
      .then(() => {
        this._resetStructureChanges(tab);
        this._pushToast(done, "Success");
        const index = this._tableIndex(tab.tableName, tab.schema);
        if (index !== -1) this.columnsByTable.delete(index);
        tab.structure = null;
        return this._loadStructure(tab);
      })
      .catch((err: Error) => {
        tab.applyError = err.message;
      });
  }

  /** Copy SQL: the statements for the changes pending on the pill showing, formatted, in a new query tab. */
  private _onStructureCopySql(tabId: string): Promise<void> | void {
    const tab = this._structureTabById(tabId);
    const session = this.session;
    if (!tab || !session || this._structurePendingCount(tab) === 0) return;
    tab.applyError = null;
    const pill = tab.activePill;
    let sql: Promise<string>;
    try {
      sql =
        pill === "indexes"
          ? session.alterIndexSql(buildIndexRequest(tab))
          : pill === "relations"
            ? session.alterRelationSql(buildRelationRequest(tab))
            : session.alterTableSql(buildAlterRequest(tab));
    } catch (err) {
      tab.applyError = (err as Error).message;
      return;
    }
    return sql
      .then((text: string) => {
        this._newTab();
        this.tabs[this.activeTabIndex].doc.setText(this._formatScript(text));
      })
      .catch((err: Error) => {
        tab.applyError = err.message;
      });
  }

  private _tableTabById(tabId: string): TableTab | undefined {
    return this.tabs.find((t): t is TableTab => t.kind === "table" && t.id === tabId);
  }

  /** A right-click on a sidebar table row -- opens `ui/sidebar.ts`'s own fixed-id menu, stashing which table it applies to in `_contextMenuTarget` (see that type's own doc). */
  private _onSidebarContextMenu(index: number, position: { x: number; y: number }): void {
    this._contextMenuTarget = { kind: "sidebar-table", index };
    const table = this.tables[index];
    const pinned = !!table && this.pins.some((p) => pinMatches(p, table));
    const isTable = table?.kind === "table";
    // SQLite can't rename a view (`dialects/sqlite.ts`'s `alter.renameView`).
    const canRename = !(table?.kind === "view" && this._connectionSpec?.client === "sqlite");
    this.app.actions.showOverlay("context_menu", { items: sidebarTableMenuItems(pinned, { isTable, canRename }) }, position);
  }

  /** The open session's pin scope: its saved connection (0 for an unsaved one) and its database, which for SQLite is the file, as Beekeeper's `defaultDatabase` is. */
  private _pinScope(): PinScope | null {
    const spec = this._connectionSpec;
    if (!spec) return null;
    return { connectionId: this.connectionId ?? 0, databaseName: spec.client === "sqlite" ? spec.path : spec.database };
  }

  /** Where the open connection's pins live: the pin store for a saved connection, else this session's memory. */
  private _pinsFor(): PinStore {
    return this.connectionId !== null ? this.pinStore : this._sessionPins;
  }

  private _loadPins(): Promise<void> {
    const scope = this._pinScope();
    if (!scope) return Promise.resolve();
    return this._pinsFor()
      .list(scope)
      .then((pins) => {
        this.pins = pins;
      })
      .catch((err: Error) => {
        this.status = `Pins failed: ${err.message}`;
      });
  }

  /** Where the open connection's hidden entities live: the hidden store for a saved connection, else this session's memory. */
  private _hiddenFor(): HiddenStore {
    return this.connectionId !== null ? this.hiddenStore : this._sessionHidden;
  }

  private _loadHidden(): Promise<void> {
    const scope = this._pinScope();
    if (!scope) return Promise.resolve();
    return this._hiddenFor()
      .list(scope)
      .then((hidden) => {
        this.hidden = hidden;
      })
      .catch((err: Error) => {
        this.status = `Hidden entities failed: ${err.message}`;
      });
  }

  /** The sidebar menu's Hide: takes `table` out of the Entities list. */
  private _hideTable(table: TableInfo): Promise<void> {
    const scope = this._pinScope();
    if (!scope) return Promise.resolve();
    return this._hiddenFor()
      .add(scope, table)
      .then(() => this._loadHidden())
      .catch((err: Error) => {
        this.status = `Hide failed: ${err.message}`;
      });
  }

  /** The Hidden Entities dialog's Unhide. */
  private _unhideTable(hidden: HiddenEntity): Promise<void> {
    return this._hiddenFor()
      .remove(hidden.id)
      .then(() => this._loadHidden())
      .then(() => this._showHiddenDialog())
      .catch((err: Error) => {
        this.status = `Unhide failed: ${err.message}`;
      });
  }

  /**
   * Beekeeper's "Hidden Entities" dialog: each hidden entity with an Unhide
   * button, or "No hidden entities". `showDialog` fixes the height when it
   * opens, so an unhide calls this again, which replaces the open dialog.
   */
  private _showHiddenDialog(): void {
    const compact = this._compact;
    // Layout sizes are pixels (a terminal row is 16, a column 8); the dialog's own size is cells on a terminal.
    const rowPx = compact ? 16 : 30;
    const shown = this.hidden.slice(0, HIDDEN_DIALOG_MAX_ROWS);
    const content = () =>
      shown.length === 0
        ? Text("No hidden entities")
        : Column(
            shown.map((entity, i) =>
              Row(
                [
                  Text(`${entity.kind === "view" ? "VW" : "TBL"} ${entity.name}`, { size: "1fr", valign: "Center" }),
                  Button("Unhide", { id: `hidden:unhide:${i}`, size: 80, variant: "Secondary", onClick: () => this._unhideTable(entity) }),
                ],
                { size: rowPx, gap: 8 },
              ),
            ),
          );
    this.app.showDialog(new DialogView(content), {
      title: "Hidden Entities",
      buttons: [{ id: "close", label: "Close", is_cancel: true, is_default: true }],
      width: compact ? 60 : 420,
      height: Math.max(1, shown.length) * (compact ? 1 : rowPx),
    });
  }

  /** The sidebar menu's Pin: adds `table` to the end of the Pinned list. */
  private _pinTable(table: TableInfo): Promise<void> {
    const scope = this._pinScope();
    if (!scope) return Promise.resolve();
    return this._pinsFor()
      .add(scope, table)
      .then(() => this._loadPins())
      .catch((err: Error) => {
        this.status = `Pin failed: ${err.message}`;
      });
  }

  /** The sidebar menu's Unpin. */
  private _unpinTable(table: TableInfo): Promise<void> {
    const pin = this.pins.find((p) => pinMatches(p, table));
    if (!pin) return Promise.resolve();
    return this._pinsFor()
      .remove(pin.id)
      .then(() => this._loadPins())
      .catch((err: Error) => {
        this.status = `Unpin failed: ${err.message}`;
      });
  }

  /** `ContextMenuItemActivated`'s own pick for the sidebar table menu. */
  private _onSidebarContextPick(id: string): Promise<void> | void {
    const target = this._contextMenuTarget;
    this._contextMenuTarget = null;
    if (!target || target.kind !== "sidebar-table") return;
    const table = this.tables[target.index];
    if (!table) return;
    if (id === "sidebar-ctx:open") return this._openTableTab([target.index]);
    if (id === "sidebar-ctx:structure") return this._openStructureTab(target.index);
    if (id === "sidebar-ctx:export") return this._openExportDialog(table.name, table.schema ?? null, null);
    if (id === "sidebar-ctx:copy-name") return this._copyToClipboard(table.name, `Copied "${table.name}"`);
    if (id === "sidebar-ctx:select-top") return this._openSelectTop(table);
    if (id === "sidebar-ctx:refresh") return this._refreshTableColumns(target.index);
    if (id === "sidebar-ctx:sql-create") return this._openCreateScript(table);
    if (id === "sidebar-ctx:rename") return this._renameTable(table);
    if (id === "sidebar-ctx:drop") return this._dropOrTruncate(table, "drop");
    if (id === "sidebar-ctx:truncate") return this._dropOrTruncate(table, "truncate");
    if (id === "sidebar-ctx:duplicate") return this._duplicateTable(table);
    if (id === "sidebar-ctx:hide") return this._hideTable(table);
    if (id === "sidebar-ctx:pin") return this._pinTable(table);
    if (id === "sidebar-ctx:unpin") return this._unpinTable(table);
  }

  /** "SQL: Create": a new query tab holding the table's or view's `CREATE` statement, formatted, as Beekeeper's own menu item does. */
  private _openCreateScript(table: TableInfo): Promise<void> | void {
    if (!this.session) return;
    return this.session
      .createScript(table.name, table.schema, table.kind)
      .then((script: string) => {
        this._newTab();
        this.tabs[this.activeTabIndex].doc.setText(this._formatScript(script));
      })
      .catch((err: Error) => this._pushToast(`An error occured while loading the SQL for '${table.name}' - ${err.message}`, "Error"));
  }

  /** `sql` through `sql-formatter` for the open driver; the text as it is when the formatter can't read it. */
  private _formatScript(sql: string): string {
    try {
      const client = this._connectionSpec?.client;
      return formatSql(sql, { language: client === "postgresql" || client === "mysql" ? client : "sqlite" });
    } catch {
      return sql;
    }
  }

  /** Reloads the table list after a schema change. The sidebar's rows are keyed by position, so what's expanded or cached by position is dropped. */
  private _reloadTables(): Promise<void> {
    const session = this.session;
    if (!session) return Promise.resolve();
    return session
      .listTables()
      .then((tables: TableInfo[]) => {
        this.tables = tables;
        this.expandedTables.clear();
        this.expandedPins.clear();
        this.columnsByTable.clear();
      })
      .catch((err: Error) => {
        this.status = `Schema failed: ${err.message}`;
      });
  }

  /** Runs a schema change, then reloads the table list and toasts, as Beekeeper's `"<action> completed successfully"` does; a failure toasts the driver's message. */
  private _schemaChange(action: string, run: () => Promise<void>): Promise<void> {
    return run()
      .then(() => this._reloadTables())
      .then(() => this._pushToast(`${action} completed successfully`, "Success"))
      .catch((err: Error) => this._pushToast(`Error performing ${action}: ${err.message}`, "Error"));
  }

  /** The sidebar menu's Rename: asks for the new name, then renames. */
  private _renameTable(table: TableInfo): void {
    this._askName(`Rename ${table.kind}`, table.name, (name) => {
      if (name === "" || name === table.name) return;
      return this._schemaChange("rename", () => this.session.renameElement(table.name, name, table.schema, table.kind));
    }, "Apply");
  }

  /** The sidebar menu's Drop and Truncate: Beekeeper's "Really Drop <name>?" confirm first. */
  private _dropOrTruncate(table: TableInfo, action: "drop" | "truncate"): Promise<void> {
    const verb = action === "drop" ? "Drop" : "Truncate";
    return this.app
      .confirm(
        `Really ${verb} ${table.name}?`,
        "This change cannot be undone",
        [
          { id: "cancel", label: "Cancel", is_cancel: true },
          { id: "confirm", label: `${verb} ${table.name}`, is_default: true },
        ],
        "warning",
      )
      .then((choice: string) => {
        if (choice !== "confirm") return;
        return this._schemaChange(action, () =>
          action === "drop" ? this.session.dropElement(table.name, table.schema, table.kind) : this.session.truncateTable(table.name, table.schema),
        );
      });
  }

  /** The sidebar menu's Duplicate: asks for the copy's name (`<name>_copy` to start), then copies the table's rows into it. */
  private _duplicateTable(table: TableInfo): void {
    this._askName(
      `Duplicate ${table.name}?`,
      `${table.name}_copy`,
      (name) => {
        if (name === table.name) return this._pushToast("Sorry, you can't duplicate with the same name.", "Warning");
        if (name === "") return this._pushToast("Please enter a name for the new table.", "Warning");
        return this._schemaChange("duplicate", () => this.session.duplicateTable(table.name, name, table.schema));
      },
      "Duplicate",
    );
  }

  /** "SQL: Select Top": a new query tab holding a `SELECT` of the table's first 100 rows, not yet run, as Beekeeper's own menu item does. */
  private _openSelectTop(table: TableInfo): Promise<void> | void {
    const session = this.session;
    if (!session) return;
    return session
      .listColumns(table.name, table.schema)
      .then((columns: ColumnInfo[]) =>
        session.selectTopSql(
          table.name,
          table.schema,
          columns.map((c) => c.name),
        ),
      )
      .then((sql: string) => {
        this._newTab();
        this.tabs[this.activeTabIndex].doc.setText(this._formatScript(sql));
      })
      .catch((err: Error) => this._pushToast(`An error occured while loading the SQL for '${table.name}' - ${err.message}`, "Error"));
  }

  /**
   * `NativeServices.clipboard.writeText` (`native.ts`) calls the raw
   * `qui.clipboardWriteText` directly, with no deferred-queue twin of its
   * own (`QuiAppActions` has none for it) -- called straight from this
   * dispatch (a `ContextMenuItemActivated` reply, itself already inside
   * `_onEditorKey`'s own handler) it raises the same reentrancy error
   * `_onMenuActivate`'s own theme-switch branch already documents for
   * `setTheme`, so this defers past the current dispatch the same way, on
   * a microtask.
   */
  private _copyToClipboard(text: string, status: string): Promise<void> {
    return Promise.resolve().then(() => {
      this.native.clipboard.writeText(text);
      this.status = status;
    });
  }

  /** A right-click on a results row -- a query tab's own result `Table` (`resultIndex` picks which statement's result) or a table tab's grid (`resultIndex: -1`); opens `ui/tabs.ts`'s own fixed-id menu, stashing which row it applies to in `_contextMenuTarget`. */
  private _onResultContextMenu(tabId: string, resultIndex: number, idx: number, col: number | null, position: { x: number; y: number }): void {
    this._contextMenuTarget = { kind: "result-row", tabId, resultIndex, rowIdx: idx, col };
    const tab = this._tableTabById(tabId);
    if (tab) {
      tab.selectedRow = idx;
      tab.cursorCol = col;
    }
    const items = tab
      ? tableRowContextMenuItems(editingDisabledReason(tab) === null, col !== null && cellEditable(tab, idx, col))
      : resultContextMenuItems();
    this.app.actions.showOverlay("context_menu", { items }, position);
  }

  /** The row `_contextMenuTarget` (a `"result-row"` one) names, or `null` once its tab/result/row no longer exists. */
  private _resultRowAt(target: Extract<ContextMenuTarget, { kind: "result-row" }>): CellValue[] | null {
    const tab = this.tabs.find((t) => t.id === target.tabId);
    if (!tab) return null;
    if (tab.kind === "table") return displayRowValues(tab, target.rowIdx);
    if (tab.kind !== "query") return null;
    if (target.resultIndex < 0) return null;
    return tab.results[target.resultIndex]?.rows[target.rowIdx] ?? null;
  }

  /**
   * `ContextMenuItemActivated`'s own pick for a results row menu. "Copy
   * Value" copies the row's first column -- see `ui/tabs.ts`'s own top
   * doc for why there's no real clicked cell to target here, only a row.
   */
  private _onResultContextPick(id: string): Promise<void> | void {
    const target = this._contextMenuTarget;
    this._contextMenuTarget = null;
    if (!target || target.kind !== "result-row") return;
    if (id === "table-ctx:add-row") return this._onTableAddRow(target.tabId);
    if (id === "table-ctx:clone-row") return this._onTableCloneRow(target.tabId, target.rowIdx);
    if (id === "table-ctx:delete-row") return this._onTableDeleteRow(target.tabId, target.rowIdx);
    if (id === "table-ctx:set-null") return this._onTableSetNull(target.tabId, target.rowIdx, target.col);
    const row = this._resultRowAt(target);
    if (!row) return;
    if (id === "result-ctx:copy-row") {
      return this._copyToClipboard(row.map((v) => (v === null ? "" : String(v))).join("\t"), "Copied row");
    }
    if (id === "result-ctx:copy-value") {
      const value = row[target.col ?? 0];
      return this._copyToClipboard(value === null || value === undefined ? "" : String(value), "Copied value");
    }
  }

  /** Ctrl+P, and the &Query menu's own "Quick Search" item -- only once there's something to search (a live session). */
  private _openQuickSearch(): void {
    if (this.screen !== "workspace") return;
    this.quickSearchOpen = true;
    this.quickSearchQuery = "";
    this.quickSearchSelectedIdx = 0;
    this.app.actions.setFocus(QUICK_SEARCH_ID);
  }

  private _onQuickSearchQueryChange(value: string): void {
    this.quickSearchQuery = value;
    this.quickSearchSelectedIdx = 0;
  }

  /** `ui/quicksearch.ts`'s own `onConfirm` -- `tableIndex` is already the confirmed entry's index into `this.tables` (`renderQuickSearch` resolves the filtered pick back to it), the same index `_openTableTab` wants. */
  private _onQuickSearchConfirm(tableIndex: number): Promise<void> | void {
    this.quickSearchOpen = false;
    return this._openTableTab([tableIndex]);
  }

  private _onQuickSearchClose(): void {
    this.quickSearchOpen = false;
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
    return this._loadTablePage(tab, tableOffsetFor(tab, start), count);
  }

  /** A header click: re-sorts from the top, keeping the page size the table last asked for. */
  private _onTableSort(tabId: string, col: number, ascending: boolean): Promise<void> | void {
    const tab = this._tableTabById(tabId);
    if (!tab) return;
    return this._discardPendingFirst(tab, () => this._sortTable(tab, col, ascending));
  }

  private _sortTable(tab: TableTab, col: number, ascending: boolean): Promise<void> {
    tab.sortCol = col;
    tab.sortAscending = ascending;
    tab.windowStart = 0;
    tab.rows = [];
    // Remounts the results `Table` (see `TableTab.reloadSeq`'s own doc): the
    // viewport may be scrolled deep into the previous sort's rows, and a
    // same-id re-render with the window merely reset to the (now much
    // smaller) top slice leaves the widget showing nothing.
    tab.reloadSeq += 1;
    tab.editing = null;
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
    return this._discardPendingFirst(tab, () => this._filterTable(tab));
  }

  private _filterTable(tab: TableTab): Promise<void> {
    tab.windowStart = 0;
    tab.rows = [];
    tab.reloadSeq += 1;
    tab.editing = null;
    return this._loadTablePage(tab, 0, tab.pageSize);
  }

  /** The paging footer's own page-size `Select` -- re-browses from the top at the newly chosen size. */
  private _onTablePageSizeChange(tabId: string, size: number): Promise<void> | void {
    const tab = this._tableTabById(tabId);
    if (!tab) return;
    return this._discardPendingFirst(tab, () => this._resizeTablePage(tab, size));
  }

  private _resizeTablePage(tab: TableTab, size: number): Promise<void> {
    tab.pageSize = size;
    tab.windowStart = 0;
    tab.rows = [];
    tab.reloadSeq += 1;
    tab.editing = null;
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
    tab.editing = null;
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
    tab.editing = null;
    return this._loadTablePage(tab, offset, tab.pageSize);
  }

  /** The paging footer's own Refresh button: re-requests exactly the page currently loaded, not a reset to the top (remounts; see `_onTablePagePrev`'s own doc). */
  private _onTableRefresh(tabId: string): Promise<void> | void {
    const tab = this._tableTabById(tabId);
    if (!tab) return;
    return this._discardPendingFirst(tab, () => this._reloadTablePage(tab));
  }

  private _reloadTablePage(tab: TableTab): Promise<void> {
    tab.reloadSeq += 1;
    tab.editing = null;
    return this._loadTablePage(tab, tab.windowStart, tab.lastLimit);
  }

  /**
   * Runs `reload` straight away when `tab` has no pending changes;
   * otherwise asks first, as Beekeeper does before a sort or filter, and
   * drops the changes only if the user goes ahead.
   */
  private _discardPendingFirst(tab: TableTab, reload: () => Promise<void>): Promise<void> {
    const count = pendingCount(tab.pending);
    if (count === 0) return reload();
    return this.app
      .confirm(
        "Confirmation",
        `Sorting or Filtering will discard ${count} pending change(s) to ${tab.tableName}. Are you sure?`,
        [
          { id: "cancel", label: "Cancel", is_cancel: true },
          { id: "discard", label: "Discard Changes", is_default: true },
        ],
        "warning",
      )
      .then((choice: string) => {
        if (choice !== "discard") return;
        this._resetTableChanges(tab);
        return reload();
      });
  }

  /** The grid's selection moved: the row Ctrl+D and Ctrl+Alt+- act on. */
  private _onTableSelect(tabId: string, idx: number): void {
    const tab = this._tableTabById(tabId);
    if (tab) tab.selectedRow = idx;
  }

  /** F2 on a cell: starts its inline edit, if the cell can be edited, from the value it shows. */
  private _onTableEditRequest(tabId: string, idx: number, col: number): void {
    const tab = this._tableTabById(tabId);
    if (!tab || !cellEditable(tab, idx, col)) return;
    const text = cellEditText(tab, idx, col);
    this._beginTableEdit(tab, idx, col, { text, cursor: Buffer.byteLength(text) });
  }

  /**
   * A double-click on a cell: its inline edit, if the cell can be edited.
   * The grid seeds the edit with the text it paints, "NULL" for a NULL,
   * so the edit starts from the cell's value instead, as Beekeeper's
   * editor opens empty on a NULL.
   */
  private _onTableEditStart(tabId: string, idx: number, col: number, edit: CellEditState): void {
    const tab = this._tableTabById(tabId);
    if (!tab || !cellEditable(tab, idx, col)) return;
    const text = cellEditText(tab, idx, col);
    const cursor = text === edit.text ? edit.cursor : Buffer.byteLength(text);
    this._beginTableEdit(tab, idx, col, { text, cursor });
  }

  private _beginTableEdit(tab: TableTab, idx: number, col: number, edit: CellEditState): void {
    tab.selectedRow = idx;
    tab.cursorCol = col;
    tab.editing = { row: idx, col, edit };
  }

  private _onTableEditChange(tabId: string, edit: CellEditState): void {
    const tab = this._tableTabById(tabId);
    if (tab?.editing) tab.editing.edit = edit;
  }

  /** Enter or Tab on an inline edit: the cell takes the text, as a pending change (`ui/table-edits.ts`'s `setCell`). */
  private _onTableEditCommit(tabId: string, idx: number, col: number, text: string): void {
    const tab = this._tableTabById(tabId);
    if (!tab) return;
    const editing = tab.editing;
    tab.editing = null;
    // The edited cell is the one the edit began on, whatever the grid's cursor says now.
    if (editing) setCell(tab, editing.row, editing.col, text);
    else setCell(tab, idx, col, text);
  }

  private _onTableEditCancel(tabId: string): void {
    const tab = this._tableTabById(tabId);
    if (tab) tab.editing = null;
  }

  private _onTableColumnFocus(tabId: string, col: number | null): void {
    const tab = this._tableTabById(tabId);
    if (tab) tab.cursorCol = col;
  }

  /** The cell menu's "Set as NULL", and Backspace on the grid: the cell becomes NULL, as a pending change. */
  private _onTableSetNull(tabId: string, idx: number | null, col: number | null): void {
    const tab = this._tableTabById(tabId);
    if (!tab || idx === null || col === null) return;
    setCellNull(tab, idx, col);
  }

  /** "+", Ctrl+N and the row menu's "Add row": an empty row at the top, selected, as Beekeeper adds it. */
  private _onTableAddRow(tabId: string): void {
    const tab = this._tableTabById(tabId);
    if (!tab || editingDisabledReason(tab) !== null) return;
    this._showTableTop(tab);
    addRow(tab);
    tab.selectedRow = 0;
  }

  /** Ctrl+D and the row menu's "Clone row": a copy of display row `idx` at the top, without its primary key. */
  private _onTableCloneRow(tabId: string, idx: number | null): void {
    const tab = this._tableTabById(tabId);
    if (!tab || idx === null || editingDisabledReason(tab) !== null) return;
    const values = displayRowValues(tab, idx);
    if (!values) return;
    // Read before `_showTableTop`, which may drop the loaded rows.
    this._showTableTop(tab);
    cloneRow(tab, values);
    tab.selectedRow = 0;
  }

  /** Ctrl+Alt+- and the row menu's "Delete row": drops a new row, or marks a row of the table for deletion on Apply. */
  private _onTableDeleteRow(tabId: string, idx: number | null): void {
    const tab = this._tableTabById(tabId);
    if (!tab || idx === null || editingDisabledReason(tab) !== null) return;
    deleteRow(tab, idx);
  }

  /**
   * New rows show above the table's first row, so adding one while the
   * grid shows a window further down scrolls back to the top first.
   */
  private _showTableTop(tab: TableTab): void {
    if (tab.windowStart === 0) return;
    tab.rows = [];
    tab.windowStart = 0;
    tab.reloadSeq += 1;
    tab.editing = null;
    void this._loadTablePage(tab, 0, tab.lastLimit);
  }

  /** Reset: drops every pending change. */
  private _onTableReset(tabId: string): void {
    const tab = this._tableTabById(tabId);
    if (tab) this._resetTableChanges(tab);
  }

  private _resetTableChanges(tab: TableTab): void {
    tab.pending = emptyPendingChanges();
    tab.editing = null;
    tab.selectedRow = null;
  }

  /**
   * Apply and Ctrl+S: sends every pending change in one transaction, then
   * reloads the page, as Beekeeper does after inserts or deletes. On an
   * error nothing was applied, and the changes stay pending.
   */
  private _onTableApply(tabId: string): Promise<void> | void {
    const tab = this._tableTabById(tabId);
    const session = this.session;
    if (!tab || !session) return;
    const count = pendingCount(tab.pending);
    if (count === 0) return;
    return session
      .applyChanges(buildTableChanges(tab))
      .then(() => {
        this._resetTableChanges(tab);
        this.status = `${count} ${count === 1 ? "change" : "changes"} successfully applied`;
        return this._reloadTablePage(tab);
      })
      .catch((err: Error) => {
        this.status = `Apply failed: ${err.message}`;
      });
  }

  private _newTab(): void {
    this._tabSeq += 1;
    const tab = createQueryTab(`tab:${this._tabSeq}`, `Query #${this._tabSeq}`);
    this.tabs.push(tab);
    this.activeTabIndex = this.tabs.length - 1;
  }

  /** The table footer's Export button: the Export dialog for that table, offering its current filter. */
  private _onTableExport(tabId: string): void {
    const tab = this._tableTabById(tabId);
    if (!tab) return;
    this._openExportDialog(tab.tableName, tab.schema ?? null, this._tableFilterClauses(tab) ?? null);
  }

  /** Opens the Export dialog (`ui/export-dialog.ts`) for `table`, with a fresh default file name. */
  private _openExportDialog(table: string, schema: string | null, filters: FilterClause[] | string | null): void {
    this.exportForm = newExportForm(table, schema, filters, this.exportDirectory, new Date());
    this._showExportDialog();
  }

  /**
   * Shows the Export dialog for `exportForm`. Its title and height follow
   * the form (the filtered choice, Advanced Options), and `showDialog`
   * fixes both when it opens, so a change to either calls this again,
   * which replaces the open dialog.
   */
  private _showExportDialog(): void {
    const form = this.exportForm;
    if (!form) return;
    const compact = this._compact;
    const handlers = {
      onChange: (patch: Partial<ExportFormState>) => this._onExportChange(patch),
      onChooseDirectory: () => this._chooseExportDirectory(),
      onToggleAdvanced: () => {
        if (!this.exportForm) return;
        this.exportForm.advanced = !this.exportForm.advanced;
        this._showExportDialog();
      },
      onSubmit: () => {
        this.app.closeDialog();
        this._onExportDialogClose("run");
      },
    };
    this.app.showDialog(new DialogView(() => (this.exportForm ? renderExportDialog(this.exportForm, compact, handlers) : Text(""))), {
      title: exportDialogTitle(form),
      buttons: [
        { id: "cancel", label: "Cancel", is_cancel: true },
        { id: "run", label: "Run", is_default: true },
      ],
      onClose: (id: string) => this._onExportDialogClose(id),
      ...exportDialogSize(form, compact),
    });
  }

  private _onExportChange(patch: Partial<ExportFormState>): void {
    if (!this.exportForm) return;
    const retitle = patch.filtered !== undefined && patch.filtered !== this.exportForm.filtered;
    const resize = patch.formatIdx !== undefined && patch.formatIdx !== this.exportForm.formatIdx && this.exportForm.advanced;
    Object.assign(this.exportForm, patch);
    if (retitle || resize) this._showExportDialog();
  }

  /** The Output Directory's Choose button: a folder picker starting at the current directory. */
  private _chooseExportDirectory(): Promise<void> {
    const start = this.exportForm?.directory || this.exportDirectory;
    return this.native.showFolderDialog({ title: "Choose Directory", initialDir: start }).then((dir: string | null) => {
      if (dir && this.exportForm) this.exportForm.directory = dir;
    });
  }

  /** Run starts the export; Cancel and Escape just close. Run with no file name or directory re-opens the dialog, as Beekeeper keeps Run disabled until both are set. */
  private _onExportDialogClose(id: string): void {
    const form = this.exportForm;
    if (id !== "run" || !form) {
      this.exportForm = null;
      return;
    }
    const request = exportRequest(form);
    if (request === null) {
      this.status = "Choose a file name and an output directory";
      this._showExportDialog();
      return;
    }
    this.exportForm = null;
    this.exportDirectory = form.directory.trim();
    this._startExport(form.table, request);
  }

  /**
   * Runs an export in the background, as Beekeeper's ExportManager does: a
   * toast follows its progress, with Cancel (stop and, by default, delete
   * the file) and Hide (keep it running out of sight). When it ends, a
   * toast says so, with Show to open the file's folder.
   */
  private _startExport(name: string, request: NonNullable<ReturnType<typeof exportRequest>>): Promise<void> | void {
    const session = this.session;
    if (!session) return;
    this._exportSeq += 1;
    const id = `export:${this._exportSeq}`;
    const showProgress = (text: string) => {
      const entry = this.exports.get(id);
      if (!entry || entry.hidden) return;
      this.app.actions.showOverlay(
        "toast",
        {
          id,
          title: text,
          severity: "Info",
          actions: [
            { id: `${id}:cancel`, label: "Cancel" },
            { id: `${id}:hide`, label: "Hide", primary: true },
          ],
        },
        null,
      );
    };
    const job = session.exportTable(request, (p) => {
      const percent = p.total ? Math.min(100, Math.round((p.exported / p.total) * 100)) : null;
      showProgress(percent !== null ? `(${percent}%) Exporting table '${name}'` : `(${p.exported} rows) Exporting table '${name}'`);
    });
    this.exports.set(id, { job, name, filePath: request.filePath, hidden: false });
    showProgress(`(0%) Exporting table '${name}'`);
    return job.done.then((outcome) => {
      this.exports.delete(id);
      this.app.actions.dismissOverlay(id);
      if (outcome.status === "completed") {
        this.status = `Export of ${name} complete`;
        this._pushToast(this.status, "Success", [{ id: `${id}:show`, label: "Show", primary: true }]);
        this._exportShowPaths.set(`${id}:show`, request.filePath);
      } else if (outcome.status === "aborted") {
        this.status = `${name} export aborted`;
        this._pushToast(this.status, "Error");
      } else {
        this.status = `Export of ${name} failed: ${outcome.error ?? "An unexpected error occurred during export."}`;
        this._pushToast(this.status, "Error");
      }
    });
  }

  /** Show buttons on finished-export toasts, by button id: the file each reveals. */
  private _exportShowPaths = new Map<string, string>();

  /** A toast button: an export's Cancel, Hide or Show. */
  private _onToastAction(actionId: string): void {
    const show = this._exportShowPaths.get(actionId);
    if (show !== undefined) {
      this._exportShowPaths.delete(actionId);
      this.native.revealInFileManager(show);
      this.app.actions.dismissOverlay(TOAST_ID);
      return;
    }
    const match = /^(export:\d+):(cancel|hide)$/.exec(actionId);
    if (!match) return;
    const entry = this.exports.get(match[1]);
    if (!entry) return;
    if (match[2] === "cancel") entry.job.abort();
    entry.hidden = true;
    this.app.actions.dismissOverlay(match[1]);
  }

  /**
   * Removes `this.tabs[index]` and keeps `activeTabIndex` pointing at a
   * tab that still exists, without asking: `_closeTab` and its siblings
   * ask first when a tab has unsaved changes.
   */
  private _closeTabAt(index: number): void {
    if (index < 0 || index >= this.tabs.length) return;
    this.tabs.splice(index, 1);
    if (this.activeTabIndex > index) {
      this.activeTabIndex -= 1;
    } else if (this.activeTabIndex >= this.tabs.length) {
      this.activeTabIndex = Math.max(0, this.tabs.length - 1);
    }
  }

  /**
   * Resolves whether closing `closing` may go ahead: straight away when none
   * of them has unsaved changes (`tabIsDirty`), otherwise once the user
   * confirms. A single dirty tab gets Beekeeper's "Really close <tab>?";
   * a batch gets `batchTitle` and a count, as `CoreTabs.vue`'s
   * `closeAll`/`closeOther`/`closeToRight` word it. While one of these
   * dialogs is open, every further close is ignored, as Beekeeper's
   * `closingTab` guard does.
   */
  private _confirmClose(closing: Tab[], batch?: { title: string; suffix?: string }): Promise<boolean> {
    if (this._closeConfirmOpen) return Promise.resolve(false);
    const dirty = closing.filter(tabIsDirty);
    if (dirty.length === 0) return Promise.resolve(true);
    const plural = dirty.length === 1 ? "tab" : "tabs";
    const [title, body] = batch
      ? [batch.title, `You have ${dirty.length} unsaved ${plural}${batch.suffix ?? ""}. Are you sure?`]
      : [`Really close ${dirty[0].title}?`, "You will lose unsaved changes"];
    this._closeConfirmOpen = true;
    return this.app
      .confirm(
        title,
        body,
        [
          { id: "cancel", label: "Cancel", is_cancel: true },
          { id: "confirm", label: "Confirm", is_default: true },
        ],
        "warning",
      )
      .then((choice: string) => choice === "confirm")
      .finally(() => {
        this._closeConfirmOpen = false;
      });
  }

  /** The tab strip's own close button (`×`), the context menu's "Close", a middle-click and Ctrl+W. */
  private _closeTab(index: number): Promise<void> | void {
    const tab = this.tabs[index];
    if (!tab) return;
    if (!tabIsDirty(tab)) return this._closeTabAt(index);
    return this._confirmClose([tab]).then((ok) => {
      if (ok) this._closeTabAt(this.tabs.indexOf(tab));
    });
  }

  /** The context menu's "Close Others": every tab but `index` closes, which becomes the active (and only) tab. */
  private _closeOtherTabs(index: number): Promise<void> | void {
    const keep = this.tabs[index];
    if (!keep) return;
    const others = this.tabs.filter((t) => t !== keep);
    return this._confirmClose(others, { title: "Close other tabs?" }).then((ok) => {
      if (!ok || !this.tabs.includes(keep)) return;
      this.tabs = [keep];
      this.activeTabIndex = 0;
    });
  }

  /** The context menu's "Close All": every tab closes, same as closing them one by one. */
  private _closeAllTabs(): Promise<void> {
    return this._confirmClose(this.tabs, { title: "Close all tabs?" }).then((ok) => {
      if (!ok) return;
      this.tabs = [];
      this.activeTabIndex = 0;
    });
  }

  /** The context menu's "Close Tabs to Right": every tab after `index` closes; `index` itself stays. The active tab stays the active tab unless it was one of the closed tabs, in which case `index` becomes active. */
  private _closeTabsToRight(index: number): Promise<void> | void {
    const anchor = this.tabs[index];
    if (!anchor) return;
    const right = this.tabs.slice(index + 1);
    return this._confirmClose(right, { title: "Close tabs to the right?", suffix: " to be closed" }).then((ok) => {
      const at = this.tabs.indexOf(anchor);
      if (!ok || at === -1) return;
      this.tabs = this.tabs.slice(0, at + 1);
      this.activeTabIndex = Math.min(this.activeTabIndex, at);
    });
  }

  /**
   * The context menu's "Duplicate": a query tab's own copy keeps its text
   * but opens dirty (`CoreTabs.vue`'s own `duplicate` does the same --
   * the new tab's `unsavedChanges` starts `true`, a fresh `savedText` of
   * `""` rather than the source tab's own text, regardless of whether the
   * source itself was dirty). A table tab's own copy opens the same
   * table/view fresh, as if reopened from the sidebar -- an independent
   * paging/filter/sort state, not a snapshot of the source tab's own.
   */
  private _duplicateTab(index: number): Promise<void> | void {
    const source = this.tabs[index];
    if (!source) return;
    if (source.kind === "query") {
      this._tabSeq += 1;
      const tab = createQueryTab(`tab:${this._tabSeq}`, `Query #${this._tabSeq}`, source.doc.getText());
      tab.savedText = "";
      this.tabs.splice(index + 1, 0, tab);
      this.activeTabIndex = index + 1;
      return;
    }
    if (source.kind === "settings") return;
    if (source.kind === "new-table") return this._openNewTableTab();
    if (source.kind === "structure") {
      this._structureTabSeq += 1;
      const copy = createStructureTab(`structure:${this._structureTabSeq}`, source.tableName, source.schema, source.entityKind);
      copy.activePill = source.activePill;
      this.tabs.splice(index + 1, 0, copy);
      this.activeTabIndex = index + 1;
      return this._loadStructure(copy);
    }
    this._tableTabSeq += 1;
    const tab = createTableTab(`table:${this._tableTabSeq}`, source.tableName, source.schema, source.entityKind);
    this.tabs.splice(index + 1, 0, tab);
    this.activeTabIndex = index + 1;
    return Promise.all([this._loadTableColumnInfo(tab), this._loadTablePage(tab, 0, tab.lastLimit)]).then(() => {});
  }

  /**
   * `Tabs.onReorder` (a tab drag) -- keeps `this.tabs` in the order the
   * drag ended in (the widget's own strip never owns `tabs` itself; see
   * `onReorder`'s own doc) and `activeTabIndex` pointing at whichever tab
   * is active by the time this fires. That's usually the dragged tab
   * itself: picking a tab up to drag it is also a press on it, which the
   * strip's own ordinary click handling already activates (its own
   * `TabActivated`, same as a plain click) before the drag resolves into
   * a `TabReordered` -- `wasActive` just carries that id across the
   * splice rather than assuming it's still whichever tab was active
   * before the gesture started.
   */
  private _onTabReorder(fromIndex: number, toIndex: number): void {
    if (fromIndex === toIndex || fromIndex < 0 || fromIndex >= this.tabs.length) return;
    const wasActive = this.tabs[this.activeTabIndex]?.id;
    const [moved] = this.tabs.splice(fromIndex, 1);
    this.tabs.splice(toIndex, 0, moved);
    if (wasActive !== undefined) {
      const newActive = this.tabs.findIndex((t) => t.id === wasActive);
      if (newActive !== -1) this.activeTabIndex = newActive;
    }
  }

  /** Middle-click on a tab -- the conventional "close this tab" gesture, same as the close button. */
  private _onTabMiddleClick(index: number): Promise<void> | void {
    return this._closeTab(index);
  }

  /** A right-click on a tab's body -- opens `ui/tabs.ts`'s own fixed-id menu, stashing which tab it applies to in `_contextMenuTarget`. */
  private _onTabContextMenu(index: number, position: { x: number; y: number }): void {
    this._contextMenuTarget = { kind: "tab", index };
    this.app.actions.showOverlay("context_menu", { items: tabContextMenuItems() }, position);
  }

  /** `ContextMenuItemActivated`'s own pick for the tab strip's own menu. */
  private _onTabContextPick(id: string): Promise<void> | void {
    const target = this._contextMenuTarget;
    this._contextMenuTarget = null;
    if (!target || target.kind !== "tab") return;
    if (id === "tab-ctx:close") return this._closeTab(target.index);
    if (id === "tab-ctx:close-others") return this._closeOtherTabs(target.index);
    if (id === "tab-ctx:close-all") return this._closeAllTabs();
    if (id === "tab-ctx:close-to-right") return this._closeTabsToRight(target.index);
    if (id === "tab-ctx:duplicate") return this._duplicateTab(target.index);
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
        return this._recordRun(sql, results.reduce((sum, r) => sum + (r.rowCount ?? 0), 0));
      })
      .catch((err: Error) => {
        tab.queryMs = Date.now() - start;
        tab.error = err.message;
        tab.results = [];
        this.status = `Query failed: ${err.message}`;
        // A dropped connection gets the reconnect dialog, not a toast --
        // that needs a decision (reconnect or give up), not just a
        // notice. Every other query failure (a syntax error, a missing
        // table, ...) still just gets the ordinary error toast.
        if (isConnectionLostError(err.message)) return this._showLostConnectionDialog(err.message);
        this._pushToast(this.status, "Error");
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
   * The toolbar's Save button and Ctrl+S, as in Beekeeper's query tab: a
   * tab that already edits a saved query writes its text back to it; any
   * other tab asks for a name first ("Saved Query Name") and then becomes
   * that saved query, titled with its name.
   */
  private _saveTab(index: number): Promise<void> | void {
    const tab = this.tabs[index];
    if (tab?.kind === "table") return this._onTableApply(tab.id);
    if (tab?.kind === "structure") return this._onStructureApply(tab.id);
    if (tab?.kind === "new-table") return this._onNewTableCreate(tab.id);
    if (!tab || tab.kind !== "query") return;
    if (tab.savedQueryId !== null) return this._writeSavedQuery(tab, tab.title);
    this._askName("Saved Query Name", "", (title) => this._writeSavedQuery(tab, title));
  }

  /** Saves `tab`'s text as the saved query `title`, creating one when the tab has none yet. A blank title or text is refused with Beekeeper's own message. */
  private _writeSavedQuery(tab: QueryTab, title: string): Promise<void> {
    const text = tab.doc.getText();
    return this.queryStore
      .saveQuery({ id: tab.savedQueryId ?? undefined, title, text })
      .then((saved) => {
        tab.savedQueryId = saved.id;
        tab.title = saved.title;
        tab.savedText = text;
        this.status = "Query Saved";
        this._pushToast(this.status, "Success");
        return this._loadSavedQueries();
      })
      .catch((err: Error) => {
        this.status = `Save Error: ${err.message}`;
        this._pushToast(this.status, "Error");
      });
  }

  /**
   * A dialog with one text field, prefilled with `initial`, and Cancel/Save
   * buttons. Enter in the field and the Save button both call `onSave`
   * with the field's text; Escape and Cancel close it.
   */
  private _askName(title: string, initial: string, onSave: (name: string) => Promise<void> | void, buttonLabel = "Save"): void {
    let name = initial;
    const compact = this._compact;
    const field = () =>
      TextField(name, {
        id: "name-dialog:name",
        size: compact ? 1 : 30,
        onChange: (value: string) => (name = value),
        onSubmit: () => {
          this.app.closeDialog();
          return onSave(name);
        },
        onCancel: () => this.app.closeDialog(),
      });
    this.app.showDialog(new DialogView(field), {
      title,
      buttons: [
        { id: "cancel", label: "Cancel", is_cancel: true },
        { id: "save", label: buttonLabel, is_default: true },
      ],
      onClose: (id: string) => (id === "save" ? onSave(name) : undefined),
      // The content slot holds the field alone; the title and buttons come on top.
      width: compact ? 50 : 420,
      height: compact ? 1 : 30,
    });
  }

  /** Reloads the Saved Queries panel from the store. */
  private _loadSavedQueries(): Promise<void> {
    return this.queryStore
      .listSaved()
      .then((items) => {
        this.savedQueries = { state: "ready", items };
      })
      .catch((err: Error) => {
        this.savedQueries = { state: "error", message: err.message };
      });
  }

  /** Reloads the Run History panel from the store. */
  private _loadHistory(): Promise<void> {
    return this.queryStore
      .listHistory()
      .then((items) => {
        this.history = { state: "ready", items };
      })
      .catch((err: Error) => {
        this.history = { state: "error", message: err.message };
      });
  }

  /** Adds a successful run to the history, when the open connection is a saved one. A failure to record it never fails the run itself. */
  private _recordRun(text: string, numberOfRecords: number): Promise<void> | void {
    if (this.connectionId === null) return;
    return this.queryStore
      .recordRun({ text, connectionId: this.connectionId, numberOfRecords })
      .then(() => this._loadHistory())
      .catch((err: Error) => {
        this.status = `Saving history failed: ${err.message}`;
      });
  }

  /** Opens a saved query: its tab if one is already open, else a new tab holding its text, titled with its name. */
  private _openSavedQuery(id: number): Promise<void> | void {
    const open = this.tabs.findIndex((t) => t.kind === "query" && t.savedQueryId === id);
    if (open !== -1) {
      this.activeTabIndex = open;
      return;
    }
    const summary = this.savedQueries.state === "ready" ? this.savedQueries.items.find((q) => q.id === id) : undefined;
    return this.queryStore.savedText(id).then((text) => {
      if (text === null || !summary) {
        this._pushToast("That saved query no longer exists", "Error");
        return this._loadSavedQueries();
      }
      this._tabSeq += 1;
      const tab = createQueryTab(`tab:${this._tabSeq}`, summary.title, text);
      tab.savedQueryId = id;
      this.tabs.push(tab);
      this.activeTabIndex = this.tabs.length - 1;
    });
  }

  /** Opens a past run's query in a new, unsaved tab, as Beekeeper's history does: the tab starts with unsaved changes. */
  private _openHistoryEntry(id: number): Promise<void> {
    return this.queryStore.historyText(id).then((text) => {
      if (text === null) {
        this._pushToast("That history entry no longer exists", "Error");
        return this._loadHistory();
      }
      this._tabSeq += 1;
      const tab = createQueryTab(`tab:${this._tabSeq}`, `Query #${this._tabSeq}`, text);
      tab.savedText = "";
      this.tabs.push(tab);
      this.activeTabIndex = this.tabs.length - 1;
    });
  }

  /** A right-click on a saved query's row. */
  private _onSavedQueryContextMenu(id: number, position: { x: number; y: number }): void {
    this._contextMenuTarget = { kind: "saved-query", id };
    this.app.actions.showOverlay("context_menu", { items: SAVED_QUERY_CONTEXT_MENU_ITEMS }, position);
  }

  /** A right-click on a history row. */
  private _onHistoryContextMenu(id: number, position: { x: number; y: number }): void {
    this._contextMenuTarget = { kind: "history", id };
    this.app.actions.showOverlay("context_menu", { items: HISTORY_CONTEXT_MENU_ITEMS }, position);
  }

  /** `ContextMenuItemActivated` for a saved query's menu: Open, Rename or Delete. */
  private _onSavedQueryContextPick(pick: string): Promise<void> | void {
    const target = this._contextMenuTarget;
    this._contextMenuTarget = null;
    if (!target || target.kind !== "saved-query") return;
    const summary = this.savedQueries.state === "ready" ? this.savedQueries.items.find((q) => q.id === target.id) : undefined;
    if (!summary) return;
    if (pick === "saved-ctx:open") return this._openSavedQuery(target.id);
    if (pick === "saved-ctx:rename") return this._askName("Rename Saved Query", summary.title, (title) => this._renameSavedQuery(target.id, title));
    if (pick === "saved-ctx:delete") {
      return this.app
        .confirm(
          "Delete Saved Query",
          `Delete "${summary.title}"?`,
          [
            { id: "cancel", label: "Cancel", is_cancel: true },
            { id: "delete", label: "Delete", is_default: true },
          ],
          "warning",
        )
        .then((choice: string) => (choice === "delete" ? this._deleteSavedQuery(target.id) : undefined));
    }
  }

  /** Renames a saved query, and any open tab editing it. */
  private _renameSavedQuery(id: number, title: string): Promise<void> {
    return this.queryStore
      .savedText(id)
      .then((text) => this.queryStore.saveQuery({ id, title, text: text ?? "" }))
      .then((saved) => {
        for (const tab of this.tabs) if (tab.kind === "query" && tab.savedQueryId === id) tab.title = saved.title;
        return this._loadSavedQueries();
      })
      .catch((err: Error) => {
        this.status = `Rename failed: ${err.message}`;
        this._pushToast(this.status, "Error");
      });
  }

  /** Deletes a saved query. A tab that was editing it stays open, as an unsaved query. */
  private _deleteSavedQuery(id: number): Promise<void> {
    return this.queryStore.removeSaved(id).then(() => {
      for (const tab of this.tabs) if (tab.kind === "query" && tab.savedQueryId === id) tab.savedQueryId = null;
      return this._loadSavedQueries();
    });
  }

  /** `ContextMenuItemActivated` for a history row's menu: Remove. */
  private _onHistoryContextPick(pick: string): Promise<void> | void {
    const target = this._contextMenuTarget;
    this._contextMenuTarget = null;
    if (!target || target.kind !== "history" || pick !== "history-ctx:remove") return;
    return this.queryStore.removeHistory(target.id).then(() => this._loadHistory());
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
   * The Run button's chevron (`MenuButton`): opens the "Run current"/"Run
   * selection" dropdown under it as a `"context_menu"` overlay, since a
   * `MenuButton`'s own `menu` paints nothing on its own. Each item's id is
   * handled in `_onEditorKey`'s `ContextMenuItemActivated` branch.
   */
  private _onRunMenu(tabId: string, rect: MenuRect): void {
    this.app.actions.showOverlay("context_menu", { items: runMenuItems(tabId) }, menuAnchor(rect));
  }

  /** The results footer's Download button: Beekeeper's Download menu, under the button. */
  private _onDownloadMenu(tabId: string, rect: MenuRect): void {
    this.app.actions.showOverlay("context_menu", { items: downloadMenuItems(tabId) }, menuAnchor(rect));
  }

  /** The active result of query tab `tabId`, the one its Download menu acts on. */
  private _activeResult(tabId: string): { tab: QueryTab; result: QueryResultSet } | null {
    const tab = this.tabs.find((t) => t.id === tabId);
    if (!tab || tab.kind !== "query") return null;
    const result = tab.results[tab.activeResultIndex] ?? tab.results[0];
    return result ? { tab, result } : null;
  }

  /** A Download menu pick: save the active result as a file through a save dialog, or copy it to the clipboard. */
  private async _onDownloadPick(pick: NonNullable<ReturnType<typeof parseDownloadItem>>): Promise<void> {
    const found = this._activeResult(pick.tabId);
    if (!found) return;
    const { tab, result } = found;
    if (pick.action === "copy") {
      const text = await clipboardContents(result, pick.format);
      if (text !== null) await this._copyToClipboard(text, "Copied results to the clipboard");
      return;
    }
    const savedTitle = tab.savedQueryId !== null ? tab.title : null;
    const title = downloadTitle(savedTitle);
    const name = downloadFileName(title, pick.format, new Date());
    const format = DOWNLOAD_FORMATS.find((f: { key: string }) => f.key === pick.format);
    const target = await this.native.showFileSaveDialog({
      title: "Save results",
      initialDir: this.exportDirectory,
      initialFilename: name,
      filters: [[format.filter, [pick.format]]],
    });
    if (target === null) return;
    try {
      fs.writeFileSync(target, await downloadContents(result, pick.format, title));
      this.status = `Saved ${path.basename(target)}`;
    } catch (err) {
      this.status = `Couldn't save ${path.basename(target)}: ${(err as Error).message}`;
    }
  }

  /** A click on the results area's own per-statement tab strip (`ui/tabs.ts`'s `renderResultsArea`), for a multi-statement run. */
  private _onResultActivate(tabId: string, index: number): void {
    const tab = this.tabs.find((t) => t.id === tabId);
    if (!tab || tab.kind !== "query") return;
    tab.activeResultIndex = index;
  }

  private _onMenuActivate(itemId: string): Promise<void> | void {
    if (itemId === "menu:new-tab") this._newTab();
    else if (itemId === "menu:new-table") return this._openNewTableTab();
    else if (itemId === "menu:run") this._runTab(this.activeTabIndex);
    else if (itemId === "menu:quick-search") this._openQuickSearch();
    else if (itemId === "menu:quit") this._quit();
    else if (itemId === "menu:view:confirm-window-close") return this._setConfirmWindowClose(!this.confirmWindowClose);
    else if (itemId === "menu:view:toggle-sidebar") this.sidebarVisible = !this.sidebarVisible;
    else if (itemId.startsWith("menu:theme:")) {
      // `qui.setTheme` raises `ReentrantCallError` called straight from a
      // handler (same rule `setFocus`/`setCursor` document) -- unlike
      // those two, `QuiAppActions` has no deferred-queue twin for it, so
      // this defers past the current dispatch itself, on a microtask
      // (the handler's own returned promise settles before this app's
      // render, same as everything else below that returns one).
      const theme = splitThemeId(THEMES, itemId.slice("menu:theme:".length));
      if (theme) return this._chooseTheme(theme.family, theme.dark ? "dark" : "light");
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
  // of the editor, as the keyboard twin of each tab's own Run button;
  // Ctrl+P (Quick Search) is claimed even earlier, ahead of the
  // focused-editor check entirely, since it's available regardless of
  // what's focused (the same way real Beekeeper's own accelerator is). A
  // `ContextMenuItemActivated` is a top-level event like this one
  // regardless of what's focused too, since the overlay that produced it
  // already closed by the time it fires -- routed by its own id prefix to
  // whichever menu it came from (the Run dropdown, a sidebar table's
  // menu, or a results row's menu; see each one's own doc).
  // Some `UiEvent`s (`"ContextMenuDismissed"`, `"WindowClose"`, ...) arrive
  // as bare strings, so the object check comes before any `in` lookup.
  private _onEditorKey(event: unknown): boolean | void {
    if (event && typeof event === "object" && "ContextMenuItemActivated" in event) {
      const id = (event as { ContextMenuItemActivated: string }).ContextMenuItemActivated;
      // Each pick's own work may be async (a clipboard write, a schema
      // refetch, ...), but this handler's own return value is a
      // synchronous "did you claim this event" signal -- fire the pick
      // and claim the event regardless of how long its own promise takes.
      // Its result repaints whenever the next tick or event triggers a
      // render, not the moment the promise settles; nothing here awaits it.
      if (id.startsWith("sidebar-ctx:")) this._onSidebarContextPick(id);
      else if (id.startsWith("result-ctx:") || id.startsWith("table-ctx:")) this._onResultContextPick(id);
      else if (id.startsWith("structure-ctx:")) this._onStructureContextPick(id);
      else if (id.startsWith("new-table-ctx:")) this._onNewTableContextPick(id);
      else if (id.startsWith("tab-ctx:")) this._onTabContextPick(id);
      else if (id.startsWith("saved-ctx:")) this._onSavedQueryContextPick(id);
      else if (id.startsWith("history-ctx:")) this._onHistoryContextPick(id);
      else if (parseDownloadItem(id)) this._onDownloadPick(parseDownloadItem(id)!);
      else this._onRunMenuPick(id);
      return true;
    }
    if (event && typeof event === "object" && "ToastActionClicked" in event) {
      this._onToastAction((event as { ToastActionClicked: string }).ToastActionClicked);
      return true;
    }
    const keyPressed = (event as { KeyPressed?: { modifiers?: { ctrl?: boolean } } }).KeyPressed;
    if (this.screen === "workspace" && !this.quickSearchOpen && keyPressed?.modifiers?.ctrl && keyName(event) === "p") {
      this._openQuickSearch();
      return true;
    }
    // Ctrl+T/Ctrl+S/Ctrl+W (new tab, save, close tab): claimed here too, ahead of the
    // focused-editor check, the same reasoning as Ctrl+P above. Read
    // through `keyInfo` rather than `event.KeyPressed` directly -- unlike
    // a `CodeEditor`'s own keys (never routed through the typed dispatch,
    // see this method's own top doc), a key pressed while the tab strip
    // itself holds focus (e.g. right after a tab click) arrives scoped
    // inside `{"TabBar": [id, {KeyPressed: ...}]}`, which `keyInfo` (unlike
    // a plain `event.KeyPressed` read) still unwraps.
    const info = keyInfo(event);
    if (this.screen === "workspace" && !this.quickSearchOpen && info?.modifiers.ctrl && info.key === "t") {
      this._newTab();
      return true;
    }
    if (this.screen === "workspace" && !this.quickSearchOpen && info?.modifiers.ctrl && info.key === "s") {
      this._saveTab(this.activeTabIndex);
      return true;
    }
    if (this.screen === "workspace" && !this.quickSearchOpen && info?.modifiers.ctrl && info.key === "w") {
      if (this.tabs.length > 0) void this._closeTab(this.activeTabIndex);
      return true;
    }
    // A table tab's row keys, Beekeeper's defaults: Ctrl+N adds a row,
    // Ctrl+D clones the selected one, Ctrl+Alt+- deletes it.
    const active = this.tabs[this.activeTabIndex];
    if (this.screen === "workspace" && !this.quickSearchOpen && active?.kind === "table" && info?.modifiers.ctrl) {
      if (info.key === "n") {
        this._onTableAddRow(active.id);
        return true;
      }
      if (info.key === "d") {
        this._onTableCloneRow(active.id, active.selectedRow);
        return true;
      }
      if (info.key === "-" && info.modifiers.alt) {
        this._onTableDeleteRow(active.id, active.selectedRow);
        return true;
      }
    }
    // Backspace on the grid, outside an edit, sets the cell under its cursor to NULL, as Beekeeper's does.
    if (
      this.screen === "workspace" &&
      active?.kind === "table" &&
      !active.editing &&
      info?.key === "Backspace" &&
      !info.modifiers.ctrl &&
      !info.modifiers.alt &&
      this.app._focusedId === `${active.id}:results:${active.reloadSeq}`
    ) {
      this._onTableSetNull(active.id, active.selectedRow, active.cursorCol);
      return true;
    }
    const focusedId = this.app._focusedId as string | null;
    if (!focusedId) return;
    const index = this.tabs.findIndex((tab) => tab.kind === "query" && `${tab.id}:editor` === focusedId);
    if (index === -1) return;
    const tab = this.tabs[index] as QueryTab;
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
      this._openSettingsTab();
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
    const compact = getCurrentCtx()?.cellGrid() ?? true;
    const active = this.tabs[this.activeTabIndex];
    if (this.activePanel === PANEL_QUERIES) {
      return renderSavedQueriesPanel({
        queries: this.savedQueries,
        filterQuery: this.savedFilter,
        activeId: active?.kind === "query" ? active.savedQueryId : null,
        now: Date.now(),
        compact,
        onFilterChange: (value: string) => (this.savedFilter = value),
        onOpen: (id: number) => this._openSavedQuery(id),
        onContextMenu: (id: number, position: { x: number; y: number }) => this._onSavedQueryContextMenu(id, position),
      });
    }
    if (this.activePanel === PANEL_HISTORY) {
      return renderHistoryPanel({
        history: this.history,
        connectionId: this.connectionId,
        showAll: this.historyShowAll,
        now: Date.now(),
        compact,
        onShowAllChange: (value: boolean) => (this.historyShowAll = value),
        onOpen: (id: number) => this._openHistoryEntry(id),
        onContextMenu: (id: number, position: { x: number; y: number }) => this._onHistoryContextMenu(id, position),
      });
    }
    return renderSidebar({
      tables: this.tables,
      expandedTables: this.expandedTables,
      expandedPins: this.expandedPins,
      columnsByTable: this.columnsByTable,
      pins: this.pins,
      hidden: this.hidden,
      onViewHidden: () => this._showHiddenDialog(),
      onNewTable: () => this._openNewTableTab(),
      filterQuery: this.sidebarFilter,
      onFilterChange: (value: string) => (this.sidebarFilter = value),
      onToggleExpand: (path: number[]) => this._toggleTable(path),
      onTogglePinExpand: (path: number[]) => this._togglePinExpand(path),
      onActivateTable: (path: number[]) => this._openTableTab(path),
      onContextMenu: (index: number, position: { x: number; y: number }) => this._onSidebarContextMenu(index, position),
      compact: getCurrentCtx()?.cellGrid() ?? true,
    });
  }

  /** `ShellOptions.statusBarView` -- blank on the connection screen (same reasoning as `_sidebarView`), else the connection/row-count/timing bar. */
  private _statusBarView() {
    if (this.screen !== "workspace") return Text("");
    return renderStatusBar(this.status, this.tabs[this.activeTabIndex], this.connectionType, this.connectionName);
  }

  private _view() {
    this._compact = getCurrentCtx()?.cellGrid() ?? true;
    if (this.screen === "connections") {
      return renderConnectionsScreen({
        connections: this.connections,
        selectedIndex: this.selectedConnectionIndex,
        filter: this.connectionFilter,
        compact: getCurrentCtx()?.cellGrid() ?? true,
        onFilterChange: (value: string) => (this.connectionFilter = value),
        recent: this.recentConnections,
        form: this.form,
        status: this.status,
        onSelect: (idx: number) => this._onSelectConnection(idx),
        onSelectRecent: (idx: number) => this._onSelectRecent(idx),
        onFieldChange: (patch: Partial<ConnectionFormState>) => this._onFieldChange(patch),
        onDriverChange: (driver: string) => this._onDriverChange(driver),
        onBrowse: () => this._onBrowse(),
        onNew: () => this._onNewConnection(),
        onSave: () => this._onSaveConnection(),
        onRemove: () => this._onRemoveConnection(),
        onConnect: () => this._onConnectClick(),
        onTest: () => this._onTestConnection(),
      });
    }

    if (this.quickSearchOpen) {
      return renderQuickSearch({
        tables: this.tables,
        query: this.quickSearchQuery,
        selectedIdx: this.quickSearchSelectedIdx,
        onQueryChange: (value: string) => this._onQuickSearchQueryChange(value),
        onSelect: (idx: number) => (this.quickSearchSelectedIdx = idx),
        onConfirm: (tableIndex: number) => this._onQuickSearchConfirm(tableIndex),
        onClose: () => this._onQuickSearchClose(),
      });
    }

    return renderTabsArea(this.tabs, this.activeTabIndex, {
      onActivate: (i: number) => (this.activeTabIndex = i),
      onNewTab: () => this._newTab(),
      onRowsRequested: (tabId: string, start: number, count: number) => this._onTableRowsRequested(tabId, start, count),
      onSort: (tabId: string, col: number, ascending: boolean) => this._onTableSort(tabId, col, ascending),
      onToolbarAction: (tabId: string, actionId: string) => this._onToolbarAction(tabId, actionId),
      onRunMenu: (tabId: string, rect: MenuRect) => this._onRunMenu(tabId, rect),
      onDownloadMenu: (tabId: string, rect: MenuRect) => this._onDownloadMenu(tabId, rect),
      onResultActivate: (tabId: string, index: number) => this._onResultActivate(tabId, index),
      onResultContextMenu: (tabId: string, resultIndex: number, idx: number, col: number | null, position: { x: number; y: number }) =>
        this._onResultContextMenu(tabId, resultIndex, idx, col, position),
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
      onTableSelect: (tabId: string, idx: number) => this._onTableSelect(tabId, idx),
      onTableColumnFocus: (tabId: string, col: number | null) => this._onTableColumnFocus(tabId, col),
      onTableEditRequest: (tabId: string, idx: number, col: number) => this._onTableEditRequest(tabId, idx, col),
      onTableEditStart: (tabId: string, idx: number, col: number, edit: CellEditState) => this._onTableEditStart(tabId, idx, col, edit),
      onTableEditChange: (tabId: string, edit: CellEditState) => this._onTableEditChange(tabId, edit),
      onTableEditCommit: (tabId: string, idx: number, col: number, text: string) => this._onTableEditCommit(tabId, idx, col, text),
      onTableEditCancel: (tabId: string) => this._onTableEditCancel(tabId),
      onTableAddRow: (tabId: string) => this._onTableAddRow(tabId),
      onTableExport: (tabId: string) => this._onTableExport(tabId),
      onTableApply: (tabId: string) => this._onTableApply(tabId),
      onTableReset: (tabId: string) => this._onTableReset(tabId),
      onOpenStructure: (tabId: string) => this._onOpenStructureFromTable(tabId),
      onStructurePill: (tabId: string, pill: StructurePill) => this._onStructurePill(tabId, pill),
      onStructureOpenData: (tabId: string) => this._onOpenDataFromStructure(tabId),
      onStructureRefresh: (tabId: string) => this._onStructureRefresh(tabId),
      onStructureSelect: (tabId: string, row: number) => this._onStructureSelect(tabId, row),
      onStructureEditRequest: (tabId: string, row: number, col: number) => this._onStructureEditRequest(tabId, row, col),
      onStructureEditStart: (tabId: string, row: number, col: number, edit: CellEditState) => this._onStructureEditStart(tabId, row, col, edit),
      onStructureEditChange: (tabId: string, edit: CellEditState) => this._onStructureEditChange(tabId, edit),
      onStructureEditCommit: (tabId: string, row: number, col: number, text: string) => this._onStructureEditCommit(tabId, row, col, text),
      onStructureEditCancel: (tabId: string) => this._onStructureEditCancel(tabId),
      settingsState: () => ({ themes: THEMES, family: this.themeFamily, appearance: this.appearance, confirmWindowClose: this.confirmWindowClose }),
      settingsHandlers: {
        onTheme: (family: string) => this._chooseTheme(family, this.appearance),
        onAppearance: (appearance: Appearance) => this._chooseTheme(this.themeFamily, appearance),
        onConfirmWindowClose: (enabled: boolean) => this._setConfirmWindowClose(enabled),
      },
      onNewTableName: (tabId: string, value: string) => this._onNewTableName(tabId, value),
      onNewTableSchema: (tabId: string, value: string) => this._onNewTableSchema(tabId, value),
      onNewTableSelect: (tabId: string, row: number) => this._onNewTableSelect(tabId, row),
      onNewTableEditRequest: (tabId: string, row: number, col: number) => this._onNewTableEditRequest(tabId, row, col),
      onNewTableEditStart: (tabId: string, row: number, col: number, edit: CellEditState) => this._onNewTableEditStart(tabId, row, col, edit),
      onNewTableEditChange: (tabId: string, edit: CellEditState) => this._onNewTableEditChange(tabId, edit),
      onNewTableEditCommit: (tabId: string, row: number, col: number, text: string) => this._onNewTableEditCommit(tabId, row, col, text),
      onNewTableEditCancel: (tabId: string) => this._onNewTableEditCancel(tabId),
      onNewTableContextMenu: (tabId: string, row: number, position: { x: number; y: number }) => this._onNewTableContextMenu(tabId, row, position),
      onNewTableAdd: (tabId: string) => this._onNewTableAdd(tabId),
      onNewTableCreate: (tabId: string) => this._onNewTableCreate(tabId),
      onNewTableCopySql: (tabId: string) => this._onNewTableCopySql(tabId),
      onStructureContextMenu: (tabId: string, row: number, position: { x: number; y: number }) => this._onStructureContextMenu(tabId, row, position),
      onStructureAdd: (tabId: string) => this._onStructureAdd(tabId),
      onStructureApply: (tabId: string) => this._onStructureApply(tabId),
      onStructureReset: (tabId: string) => this._onStructureReset(tabId),
      onStructureCopySql: (tabId: string) => this._onStructureCopySql(tabId),
      onClose: (index: number) => this._closeTab(index),
      onReorder: (fromIndex: number, toIndex: number) => this._onTabReorder(fromIndex, toIndex),
      onTabContextMenu: (index: number, position: { x: number; y: number }) => this._onTabContextMenu(index, position),
      onMiddleClick: (index: number) => this._onTabMiddleClick(index),
    }, this._appColors());
  }

  /** The current theme's colours outside quadraui's `Theme` (`ui/themes.generated.ts`). */
  private _appColors() {
    return (THEMES.find((t) => t.id === this.themeId) ?? THEMES[0]).app;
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
