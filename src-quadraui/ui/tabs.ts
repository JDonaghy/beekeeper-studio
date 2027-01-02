// The main area: one `Tabs` strip. A query tab is `TabQueryEditor.vue`'s
// own shape: a toolbar (Save, Run with a "Run current"/"Run selection"
// dropdown, Format) above a SQL `CodeEditor`, in a vertical `Split` against
// a results area below -- one result `Table` per statement a script ran,
// with its row count and time in the status bar (ui/statusbar.ts), as
// Beekeeper's bottom bar shows them, or an empty/error placeholder
// before the first run/after a failed one. A table tab (opened from the
// sidebar, see ui/sidebar.ts) is a filter bar, the results `Table`,
// windowed through `items_window`/`RowsRequested` so the shell never holds
// more than the page the widget last asked for, its cells edited in place
// (a double-click or F2), and a footer with paging and the edits'
// Reset/Apply (ui/table-edits.ts). A "+" segment at the right end of the
// strip opens a fresh query tab, as in the Electron app. The toolbar's own
// Run button and Ctrl+Enter (wired in main.ts's own `onEvent`, since a
// `CodeEditor` keystroke isn't dispatched the way a `Tree`/`List` row is)
// both run that tab's own editor text.
//
// Known quadraui gaps this tab lives with rather than working around (file
// against JDonaghy/quadraui instead, per the root CLAUDE.md):
// - the editor pane paints with no border of its own (needs #3649);
// - the toolbar's buttons paint flush against each other -- `itemGap` only
//   spaces top-level `ToolbarStrip` items, not a `Group`'s own children
//   (needs #3394);
// - there's no autocomplete popup yet (needs #3837; autocomplete behaviour
//   itself is a separate concern from this tab's own layout).
//
// A right-click on a results row (either a query's own result `Table` or
// a table tab's grid) opens the same two-item menu real Beekeeper's
// Tabulator-backed grid shows on a cell: Copy Value, Copy Row. Both item
// ids are fixed strings, same reasoning as `ui/sidebar.ts`'s own table
// context menu -- `main.ts`'s own `_onResultContextMenu`/
// `_onResultContextPick` stash which cell (and, for a multi-statement
// query tab, which result) the menu opened for in `_contextMenuTarget`.
//
// A `Row` sibling of a `Column` defaults to an equal share of the leftover
// height when its own `size` is omitted, the same as the sibling it sits
// next to -- so a bare `Row([Button])` next to a `CodeEditor`/`Tabs` with
// `size: "EqualShare"` ends up splitting the space 50/50 with it instead of
// taking just the one row the button needs. Every such `Row` below is given
// `size: "content"` (its own natural height) so the sibling that should
// grow gets the rest.

import type { BuilderFilterRow, QueryResultSet, QueryTab, StructurePill, Tab as TabModel, TableTab } from "./types.ts";
import type { CellValue, ColumnInfo, FilterClause } from "../services/db.ts";
import type { AppColors } from "./themes.generated.ts";
import type { SettingsHandlers, SettingsViewState } from "./settings.ts";
import type { CellEditState } from "@quadraui/node/wire";

const { getCurrentCtx } = require("@quadraui/node");
const { Button, Column, CodeEditor, Document, Row, Select, Split, Tab, Table, Text, TextDisplay, TextField, ToolbarStrip, Tabs } =
  require("@quadraui/node/app");
const { cell, hexColor } = require("./util.ts");
const { downloadMenuItems } = require("./result-download.ts");
const {
  displayRowAt,
  displayWindowStart,
  editedRow,
  editingDisabledReason,
  emptyPendingChanges,
  isCellEdited,
  isPendingDelete,
  pendingCount,
  visibleInserts,
} = require("./table-edits.ts");
const { buttonWidth, filterGap, filterRowHeight, numberedGrid, RESULT_ROW_HEIGHT_PX, resultCellPaddingX } = require("./grid.ts");
const { TAB_ICONS } = require("./icons.ts");
const { renderStructureTabContent } = require("./structure.ts");
const { renderNewTableTabContent } = require("./new-table-view.ts");
const { renderSettingsTabContent } = require("./settings.ts");
const { structurePendingCount } = require("./structure-edits.ts");
const { keyPendingCount } = require("./structure-keys.ts");

const NEW_TAB_ID = "tabs:new";

/** The first page fetched when a table tab opens, before the results `Table` has painted to say how many rows its own viewport wants. */
const INITIAL_TABLE_PAGE_SIZE = 50;

/** The paging footer's own page-size choices. */
const PAGE_SIZE_CHOICES = [50, 100, 200, 500, 1000];

/**
 * A standalone `Select`'s `size: "content"` resolves to zero width on the
 * TUI backend -- confirmed against `parity/table-tab/tui.txt`, where every
 * `Select` below painted nothing at all while the `Button`s and `TextField`
 * beside them, sized the same way, painted fine. Every `Select` below sizes
 * itself explicitly instead, from its widest choice: `SizeSpec`'s own doc
 * says a TUI cell is 8 portable pixels wide, so `maxLen * 8` covers the
 * text and `SELECT_CHROME_PX` covers the border and dropdown arrow a real
 * backend draws around it.
 */
const SELECT_CHROME_PX = 32;
function selectWidthPx(choices: string[]): number {
  const maxLen = choices.reduce((max, choice) => Math.max(max, choice.length), 0);
  return maxLen * 8 + SELECT_CHROME_PX;
}

/**
 * The row filter builder's own comparison operators -- `TableFilterSymbols`
 * (`apps/studio/src/lib/db/types.ts`), trimmed to the `'standard'`-type
 * subset every driver this fork supports (SQLite, Postgres, MySQL) accepts the
 * same way: `'ilike'`/`'not ilike'` are Postgres-only (SQLite has no
 * `ILIKE` operator; MySQL has none either) and left out rather than offered and failing against
 * SQLite.
 */
const FILTER_OPERATORS: { value: string; label: string; nullOnly?: boolean; listInput?: boolean }[] = [
  { value: "=", label: "equals" },
  { value: "!=", label: "does not equal" },
  { value: "like", label: "like" },
  { value: "not like", label: "not like" },
  { value: "<", label: "less than" },
  { value: "<=", label: "less than or equal" },
  { value: ">", label: "greater than" },
  { value: ">=", label: "greater than or equal" },
  { value: "in", label: "in", listInput: true },
  { value: "not in", label: "not in", listInput: true },
  { value: "is", label: "is null", nullOnly: true },
  { value: "is not", label: "is not null", nullOnly: true },
];

/** A fresh row filter builder clause: no column chosen yet (the caller fills it in once the table's own columns are known), `=`, blank value, ANDed to whatever comes before it. */
function emptyFilterRow(): BuilderFilterRow {
  return { field: "", type: "=", value: "", op: "AND" };
}

/**
 * A fresh query tab: its own editor session (SQL-highlighted, VS-Code
 * keymap) and no results yet. `id` is the caller's -- kept stable across
 * the tabs a whole run opens, since two `BeekeeperQuadraui` instances in
 * the same test process must not collide on a shared counter.
 */
function createQueryTab(id: string, title: string, text = ""): QueryTab {
  return {
    kind: "query",
    id,
    title,
    doc: new Document(text, "vscode", "sql"),
    results: [],
    activeResultIndex: 0,
    queryMs: null,
    error: null,
    savedText: text,
    savedQueryId: null,
  };
}

/** A fresh table tab: no rows loaded yet -- the caller fetches the first page right after creating it. */
function createTableTab(id: string, tableName: string, schema: string | null, entityKind: "table" | "view" = "table"): TableTab {
  return {
    kind: "table",
    id,
    title: tableName,
    tableName,
    schema,
    entityKind,
    columns: [],
    columnInfo: [],
    rows: [],
    pending: emptyPendingChanges(),
    selectedRow: null,
    editing: null,
    cursorCol: null,
    windowStart: 0,
    rowCount: null,
    sortCol: null,
    sortAscending: true,
    lastLimit: INITIAL_TABLE_PAGE_SIZE,
    pageSize: INITIAL_TABLE_PAGE_SIZE,
    reloadSeq: 0,
    filterMode: "builder",
    builderFilters: [emptyFilterRow()],
    rawFilter: "",
    loading: false,
    loadSeq: 0,
  };
}

/** A toolbar menu button's painted bounds, surface-absolute, as `ToolbarStrip`'s `onMenu` reports them. */
export interface MenuRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A query tab's own toolbar handlers, every one of them already scoped to `tab.id` by `renderTabsArea`. */
interface QueryTabHandlers {
  onToolbarAction: (tabId: string, actionId: string) => void;
  /** The Run chevron's menu was requested; `rect` is the chevron's painted bounds. */
  onRunMenu: (tabId: string, rect: MenuRect) => void;
  /** The results footer's Download menu was requested; `rect` is the button's painted bounds. */
  onDownloadMenu: (tabId: string, rect: MenuRect) => void;
  onResultActivate: (tabId: string, index: number) => void;
  /**
   * A right-click on a results grid, query tab or table tab alike --
   * `resultIndex` picks which statement's result for a multi-statement
   * query run (`QueryTab.results`' own index), or `-1` for a table tab's
   * grid (`TableTab.rows` has no "which result" concept of its own, one
   * grid per tab). `idx` is that `Table`'s own `ContextMenuRequested` row
   * index, and `col` the right-clicked column's index into the result's
   * columns, or `null` for the row-number column.
   */
  onResultContextMenu: (tabId: string, resultIndex: number, idx: number, col: number | null, position: { x: number; y: number }) => void;
}

/**
 * The results-row context menu's own two items -- fixed ids, same
 * reasoning as `ui/sidebar.ts`'s own `sidebarTableMenuItems`. "Copy
 * Value" copies the right-clicked cell, or the row's first column when
 * the click landed on the row numbers.
 */
function resultContextMenuItems() {
  return [
    { id: "result-ctx:copy-value", label: cell("Copy Value") },
    { id: "result-ctx:copy-row", label: cell("Copy Row") },
  ];
}

/**
 * A table tab's cell menu: Set as NULL, dimmed when the cell can't be
 * edited, then the results menu's copy items, then Beekeeper's row
 * actions (`TableTable.vue`'s `rowActionsMenu`), dimmed when the table
 * can't be edited.
 */
function tableRowContextMenuItems(editable: boolean, cellEditable = false) {
  const disabled = !editable;
  return [
    { id: "table-ctx:set-null", label: cell("Set as NULL"), detail: cell("Backspace"), disabled: !cellEditable },
    { id: null, label: cell("") },
    ...resultContextMenuItems(),
    { id: null, label: cell("") },
    { id: "table-ctx:add-row", label: cell("Add row"), detail: cell("Ctrl+N"), disabled },
    { id: "table-ctx:clone-row", label: cell("Clone row"), detail: cell("Ctrl+D"), disabled },
    { id: "table-ctx:delete-row", label: cell("Delete row"), detail: cell("Ctrl+Alt+-"), disabled },
  ];
}

/**
 * The tab strip's own right-click menu -- `CoreTabHeader.vue`'s own
 * `contextOptions`, trimmed to the five items this issue scopes (real
 * Beekeeper's own menu also has "Copy Entity Name", out of scope here).
 * Fixed ids, same reasoning as `resultContextMenuItems`/`ui/sidebar.ts`'s
 * own table context menu -- `main.ts`'s own `_onTabContextMenu`/
 * `_onTabContextPick` stash which tab the menu opened on.
 */
function tabContextMenuItems() {
  return [
    { id: "tab-ctx:close", label: cell("Close") },
    { id: "tab-ctx:close-others", label: cell("Close Others") },
    { id: "tab-ctx:close-all", label: cell("Close All") },
    { id: "tab-ctx:close-to-right", label: cell("Close Tabs to Right") },
    { id: "tab-ctx:duplicate", label: cell("Duplicate") },
  ];
}

/** The Run chevron's "Run current"/"Run selection" items, shared by the `MenuButton`'s own `menu` and the overlay `main.ts` opens for it. */
function runMenuItems(tabId: string) {
  return [
    { id: `${tabId}:run-current`, label: cell("Run current") },
    { id: `${tabId}:run-selection`, label: cell("Run selection") },
  ];
}

function toolbarAction(id: string, label: string, extra: Record<string, unknown> = {}) {
  return { Action: { id, label, ...extra } };
}

/**
 * `TabQueryEditor.vue`'s own toolbar: Save, a primary Run action, a
 * chevron `MenuButton` opening "Run current"/"Run selection" (`main.ts`'s
 * own `onMenu` handler opens it via `QuiAppActions.showOverlay`, the same
 * `"context_menu"` overlay a right-click uses -- a `MenuButton`'s own
 * `menu` field paints nothing on its own without that call), and Format.
 *
 * The chevron is a top-level `ToolbarStrip` item, not a third child of the
 * Save/Run `Group` it sits beside: nested inside a `Group`, a
 * `MenuButton`'s own label paints as a blank slot (still true in
 * `@quadraui/node` 0.25.1; reported upstream as a JDonaghy/quadraui
 * widget gap).
 * A second `Group` for Format alone keeps every button's own bracket
 * touching its neighbour's the way Beekeeper's `x-buttons` do, with the
 * chevron landing immediately after Run either way.
 */
function renderQueryToolbar(tab: QueryTab, handlers: QueryTabHandlers) {
  return ToolbarStrip(
    [
      {
        Group: {
          id: `${tab.id}:toolbar:run-group`,
          exclusive: false,
          items: [toolbarAction(`${tab.id}:save`, "Save"), toolbarAction(`${tab.id}:run`, "Run", { spec: { label: "Run", variant: "Primary" } })],
        },
      },
      {
        MenuButton: {
          id: `${tab.id}:run-menu`,
          label: "",
          menu: runMenuItems(tab.id),
        },
      },
      {
        Group: {
          id: `${tab.id}:toolbar:format-group`,
          exclusive: false,
          items: [toolbarAction(`${tab.id}:format`, "Format")],
        },
      },
    ],
    {
      id: `${tab.id}:toolbar`,
      size: "content",
      valign: "Center",
      onClick: (id: string) => handlers.onToolbarAction(tab.id, id),
      onMenu: (_id: string, rect: MenuRect) => handlers.onRunMenu(tab.id, rect),
    },
  );
}


/** Orders null first, then numbers numerically, then everything else as text. */
function compareCells(a: CellValue, b: CellValue): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? -1 : 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true });
}

/** Sorts a query result's rows in place by one of its columns, so a later row click or right-click indexes the rows as the grid shows them. */
function sortResultRows(result: QueryResultSet, col: number, ascending: boolean): void {
  const sign = ascending ? 1 : -1;
  result.rows.sort((a, b) => sign * compareCells(a[col], b[col]));
  result.sort = { col, ascending };
}

/** One statement's results `Table`, styled like Beekeeper's own result grid: a row-number column, columns sized to their content, striped rows, its row height and cell padding. */
function renderResultTable(tab: QueryTab, result: QueryResultSet, resultIndex: number, handlers: QueryTabHandlers) {
  const grid = numberedGrid(result.columns.length ? result.columns : ["(no columns)"], result.rows, 1, result.rows.length);
  return Table(grid.columns, grid.rows, {
    id: `${tab.id}:results:${resultIndex}`,
    size: "EqualShare",
    bordered: true,
    striped: true,
    rowHeight: RESULT_ROW_HEIGHT_PX,
    cellPaddingX: resultCellPaddingX(),
    // Column 0 is the row numbers, so the result's own columns sit one to
    // the right of their `result.columns` index. Sorting is done here, on
    // the rows already loaded, as Beekeeper's grid does for a query result.
    sort: result.sort ? ([result.sort.col + 1, result.sort.ascending] as [number, boolean]) : undefined,
    onSort: (col: number, ascending: boolean) => {
      if (col > 0 && result.columns.length) sortResultRows(result, col - 1, ascending);
    },
    columnOverrides: result.columnOverrides,
    onColumnResized: (_col: number, overrides: (number | null)[]) => {
      result.columnOverrides = overrides;
    },
    onContextMenu: (idx: number, position: { x: number; y: number }, col?: number) =>
      handlers.onResultContextMenu(tab.id, resultIndex, idx, dataColumn(col), position),
  });
}

/** A plain, unstyled `StyledSpan` -- `TextDisplayLine.spans`' own element shape, one level flatter than `cell()`'s `StyledText` (a `Table`/menu-item label wraps a `spans` array; a `TextDisplay` line already is one). */
function span(text: string) {
  return { text, fg: null, bg: null };
}

/** Beekeeper's own "nothing run yet" placeholder, before a query tab's first run. */
function renderEmptyResults() {
  return Column([TextDisplay([{ spans: [span(" No results yet.")] }])], { size: "EqualShare" });
}

/** A failed run, inline in the results area the way `ErrorAlert.vue` shows it -- a single `Error`-decorated line rather than a result table. */
function renderQueryError(message: string) {
  return Column([TextDisplay([{ spans: [span(` Query failed: ${message}`)], decoration: "Error" }])], { size: "EqualShare" });
}

/**
 * The results area below a query tab's editor: the empty placeholder
 * before any run, the inline error after a failed one, a single result
 * `Table` for a one-statement run, or one result `Table` per
 * statement (each its own tab, `QueryTab.activeResultIndex` picking which)
 * for a multi-statement script -- Beekeeper's own result-selector dropdown
 * reshaped as a tab strip, which this shell already has a widget for.
 */
/**
 * The results' footer: the Download menu at its right, where
 * `QueryEditorStatusBar.vue` puts it under Beekeeper's results. The row
 * count and query time it also shows are on the window's status bar.
 */
function renderResultsFooter(tab: QueryTab, handlers: QueryTabHandlers) {
  const compact = getCurrentCtx()?.cellGrid() ?? true;
  return Row(
    [
      Text("", { size: "1fr" }),
      ToolbarStrip([{ MenuButton: { id: `${tab.id}:download-menu`, label: "Download", menu: downloadMenuItems(tab.id) } }], {
        id: `${tab.id}:results-footer`,
        size: "content",
        valign: "Center",
        onMenu: (_id: string, rect: MenuRect) => handlers.onDownloadMenu(tab.id, rect),
      }),
    ],
    { size: toolbarRowHeight(), padding: compact ? undefined : { x: 8 } },
  );
}

/** The results area: the result grid, or a tab per statement's result, with the Download footer under it. */
function renderResultsArea(tab: QueryTab, handlers: QueryTabHandlers) {
  if (tab.error) return renderQueryError(tab.error);
  if (tab.results.length === 0) return renderEmptyResults();
  return Column([resultsContent(tab, handlers), renderResultsFooter(tab, handlers)], { size: "EqualShare" });
}

function resultsContent(tab: QueryTab, handlers: QueryTabHandlers) {
  if (tab.results.length === 1) {
    const result = tab.results[0];
    return renderResultTable(tab, result, 0, handlers);
  }
  const activeIndex = tab.activeResultIndex < tab.results.length ? tab.activeResultIndex : 0;
  const resultTabs = tab.results.map((result, i) =>
    Tab(renderResultTable(tab, result, i, handlers), { title: `Result ${i + 1}`, id: `${tab.id}:result-tab:${i}` }),
  );
  return Column(
    [
      Tabs(resultTabs, {
        id: `${tab.id}:result-tabs`,
        activeIndex,
        onActivate: (i: number) => handlers.onResultActivate(tab.id, i),
        size: "EqualShare",
      }),
    ],
    { size: "EqualShare" },
  );
}

/** Height of the row the query toolbar sits in, under the editor: one row on a terminal, Beekeeper's own button-bar height on the desktop. */
function toolbarRowHeight(): number {
  return getCurrentCtx()?.cellGrid() ?? true ? 16 : 40;
}

/**
 * The editor with its toolbar under it, pushed to the right edge, the way
 * `TabQueryEditor.vue` lays out its Save / Run row.
 */
function renderQueryTabContent(tab: QueryTab, handlers: QueryTabHandlers) {
  const editorPane = Column(
    [
      CodeEditor(tab.doc, { id: `${tab.id}:editor` }),
      // Desktop-only padding: on a terminal 8 px is one cell that nothing
      // paints, so it shows the terminal's own background.
      Row([Text("", { size: "1fr" }), renderQueryToolbar(tab, handlers)], {
        size: toolbarRowHeight(),
        padding: getCurrentCtx()?.cellGrid() ?? true ? undefined : { x: 8 },
      }),
    ],
    { size: "EqualShare" },
  );
  return Split(editorPane, renderResultsArea(tab, handlers), {
    id: `${tab.id}:split`,
    orientation: "vertical",
    size: "EqualShare",
  });
}

/**
 * A results `Table` header's own title: the bare column name once its
 * `ColumnInfo` hasn't loaded yet (`TableTab.columnInfo`'s own doc), else
 * that name with its type and a primary-key marker folded in inline --
 * `Column` (`@quadraui/node/app`'s wire type) has no separate tooltip/
 * subtitle field a header could show on hover, so inline is this shell's
 * only way to carry Beekeeper's own `headerTooltip`/`column-data-type`
 * info at all.
 */
function columnHeaderTitle(name: string, columnInfo: ColumnInfo[]): string {
  const info = columnInfo.find((c) => c.name === name);
  if (!info) return name;
  const pk = info.primaryKey ? "\u{1F511} " : "";
  return `${pk}${name} ${info.dataType.toUpperCase()}`;
}

/** A table tab's own filter-bar/paging-footer handlers, every one of them already scoped to `tab.id` by `renderTabsArea`. */
interface TableTabHandlers {
  onOpenStructure: () => Promise<void> | void;
  onRowsRequested: (start: number, count: number) => Promise<void> | void;
  onSort: (col: number, ascending: boolean) => Promise<void> | void;
  onFilterModeToggle: () => void;
  onFilterFieldChange: (rowIndex: number, field: string) => void;
  onFilterOpChange: (rowIndex: number, type: string) => void;
  onFilterConjChange: (rowIndex: number, op: "AND" | "OR") => void;
  onFilterValueChange: (rowIndex: number, value: string) => void;
  onFilterAddRow: () => void;
  onFilterRemoveRow: (rowIndex: number) => void;
  onFilterRawChange: (value: string) => void;
  onFilterApply: () => Promise<void> | void;
  onPageSizeChange: (size: number) => Promise<void> | void;
  onPagePrev: () => Promise<void> | void;
  onPageNext: () => Promise<void> | void;
  onRefresh: () => Promise<void> | void;
  /** A right-click on the table tab's grid; `idx` is the row's display index (`ui/table-edits.ts`) and `col` its `TableTab.columns` index, `null` on the row numbers. */
  onContextMenu: (idx: number, col: number | null, position: { x: number; y: number }) => void;
  /** The grid's column cursor moved to `col`, a `TableTab.columns` index (`null` on the row numbers). */
  onColumnFocus: (col: number | null) => void;
  /** The grid's selection moved to display row `idx`. */
  onSelect: (idx: number) => void;
  /** F2 on a cell: `idx` is its display row and `col` its `TableTab.columns` index. */
  onEditRequest: (idx: number, col: number) => void;
  /** A double-click began an inline edit of a cell, seeded with its text. */
  onEditStart: (idx: number, col: number, edit: CellEditState) => void;
  onEditChange: (edit: CellEditState) => void;
  /** Enter or Tab confirmed the inline edit. */
  onEditCommit: (idx: number, col: number, text: string) => void;
  /** Escape dropped the inline edit. */
  onEditCancel: () => void;
  onAddRow: () => void;
  /** The footer's Export button: the Export dialog for this table, offering its current filter. */
  onExport: () => void;
  onApply: () => Promise<void> | void;
  onReset: () => void;
}



/** The raw/builder toggle that leads the filter bar, as Beekeeper's `</>` button does. */
function filterModeToggle(tab: TableTab, handlers: TableTabHandlers) {
  const label = tab.filterMode === "raw" ? "Builder" : "Raw";
  return Button(label, {
    id: `${tab.id}:filter:mode-toggle`,
    size: buttonWidth(label),
    variant: "Ghost",
    tooltip: "Toggle Filter Type",
    onClick: () => handlers.onFilterModeToggle(),
  });
}

/** The Filter button that ends the filter bar's first row: Beekeeper's yellow search button. */
function filterApplyButton(tab: TableTab, handlers: TableTabHandlers) {
  return Button("Filter", { id: `${tab.id}:filter:apply`, size: buttonWidth("Filter"), variant: "Primary", onClick: () => handlers.onFilterApply() });
}

/**
 * One `RowFilterBuilder`/`BuilderFilter.vue` row: a column `Select`, an
 * operator `Select` and a value `TextField`, disabled for a null-check
 * operator, since `=`/`like`/... both document and `local-db.ts`'s own
 * `normalizeFilters` enforce that a null check takes no comparison value.
 * The first row is led by the raw/builder toggle and ends with Add and
 * Filter, all on one line as in Beekeeper; every later row is led by its
 * AND/OR conjunction instead.
 */
function renderFilterRow(tab: TableTab, row: BuilderFilterRow, index: number, handlers: TableTabHandlers) {
  const colIdx = Math.max(tab.columns.indexOf(row.field), 0);
  const opIdx = Math.max(
    FILTER_OPERATORS.findIndex((o) => o.value === row.type),
    0,
  );
  const operator = FILTER_OPERATORS[opIdx];
  const items = [];
  if (index === 0) {
    items.push(filterModeToggle(tab, handlers));
  } else {
    items.push(
      Select(["AND", "OR"], {
        id: `${tab.id}:filter:row:${index}:conj`,
        selectedIdx: row.op === "OR" ? 1 : 0,
        size: selectWidthPx(["AND", "OR"]),
        onChange: (idx: number) => handlers.onFilterConjChange(index, idx === 1 ? "OR" : "AND"),
      }),
    );
  }
  items.push(
    Select(tab.columns, {
      id: `${tab.id}:filter:row:${index}:field`,
      selectedIdx: colIdx,
      size: selectWidthPx(tab.columns),
      onChange: (idx: number) => handlers.onFilterFieldChange(index, tab.columns[idx]),
    }),
    Select(
      FILTER_OPERATORS.map((o) => o.label),
      {
        id: `${tab.id}:filter:row:${index}:op`,
        selectedIdx: opIdx,
        size: selectWidthPx(FILTER_OPERATORS.map((o) => o.label)),
        onChange: (idx: number) => handlers.onFilterOpChange(index, FILTER_OPERATORS[idx].value),
      },
    ),
    TextField(row.value, {
      id: `${tab.id}:filter:row:${index}:value`,
      size: "EqualShare",
      disabled: !!operator.nullOnly,
      placeholder: operator.listInput ? "Enter values separated by comma, eg: foo,bar" : "Enter Value",
      onChange: (value: string) => handlers.onFilterValueChange(index, value),
      onSubmit: () => handlers.onFilterApply(),
    }),
  );
  if (tab.builderFilters.length > 1) {
    items.push(Button("\u2212", { id: `${tab.id}:filter:row:${index}:remove`, size: buttonWidth("\u2212"), variant: "Ghost", tooltip: "Remove filter", onClick: () => handlers.onFilterRemoveRow(index) }));
  }
  if (index === 0) {
    items.push(
      Button("+", { id: `${tab.id}:filter:add`, size: buttonWidth("+"), variant: "Ghost", tooltip: "Add filter", onClick: () => handlers.onFilterAddRow() }),
      filterApplyButton(tab, handlers),
    );
  }
  return Row(items, { size: filterRowHeight(), gap: filterGap() });
}


/**
 * `RowFilterBuilder.vue`'s own filter bar, above the results grid: either
 * a single `WHERE`-body `TextField` (raw mode) or one `renderFilterRow` per
 * `TableTab.builderFilters` entry (builder mode, the default). `null`
 * before the table's own columns have loaded -- there's nothing to filter
 * on yet, the same `v-if="table.columns && table.columns.length"` guard
 * the real component applies.
 */
function renderFilterBar(tab: TableTab, handlers: TableTabHandlers) {
  if (tab.columns.length === 0) return null;
  const compact = getCurrentCtx()?.cellGrid() ?? true;
  const padding = compact ? undefined : { x: 8, y: 6 };
  if (tab.filterMode === "raw") {
    return Row(
      [
        filterModeToggle(tab, handlers),
        TextField(tab.rawFilter, {
          id: `${tab.id}:filter:raw`,
          size: "EqualShare",
          placeholder: `Enter condition, eg: name like 'Matthew%'`,
          onChange: (value: string) => handlers.onFilterRawChange(value),
          onSubmit: () => handlers.onFilterApply(),
        }),
        filterApplyButton(tab, handlers),
      ],
      { size: filterRowHeight() + (compact ? 0 : 12), gap: filterGap(), padding },
    );
  }
  const rows = tab.builderFilters.length;
  const height = rows * filterRowHeight() + (rows - 1) * filterGap() + (compact ? 0 : 12);
  return Column(
    tab.builderFilters.map((row, i) => renderFilterRow(tab, row, i, handlers)),
    { size: height, gap: filterGap(), padding },
  );
}

/**
 * `TableTable.vue`'s own pagination bar, pinned under the results grid:
 * the page-size `Select`, Prev/Next position controls (plain `<`/`>`
 * buttons -- a `Table`'s own `window`/`RowsRequested` protocol, not a page
 * index, is this shell's unit of paging, so there's no page-number field to
 * jump to directly, and nothing First/Last-shaped either) and a Refresh
 * button.
 * `windowStart`/`rows.length`/`rowCount` give the 1-based "51-100 of
 * 10,000" position text `TableLength.vue`'s own row shows; `rowCount`
 * reads "?" until the driver's first reply names it.
 */
/**
 * The footer's editing controls, as Beekeeper's status bar shows them:
 * Reset and "Apply (N)" while there are pending changes, otherwise an
 * "Editing Disabled" notice for a table that can't be edited.
 */
function renderEditingControls(tab: TableTab, handlers: TableTabHandlers): unknown[] {
  const count = pendingCount(tab.pending);
  if (count > 0) {
    const apply = `Apply (${count})`;
    return [
      Button("Reset", { id: `${tab.id}:footer:reset`, size: buttonWidth("Reset"), variant: "Ghost", tooltip: "Discard pending changes", onClick: () => handlers.onReset() }),
      Button(apply, { id: `${tab.id}:footer:apply`, size: buttonWidth(apply), variant: "Primary", tooltip: "Apply changes (Ctrl+S)", onClick: () => handlers.onApply() }),
    ];
  }
  const reason = editingDisabledReason(tab);
  if (reason === null || tab.columnInfo.length === 0) return [];
  return [Text("Editing Disabled", { id: `${tab.id}:footer:read-only`, size: "content", valign: "Center" })];
}

function renderTablePagingFooter(tab: TableTab, handlers: TableTabHandlers) {
  const windowEnd = tab.windowStart + tab.rows.length;
  const position = tab.rows.length === 0 ? "No rows" : `${tab.windowStart + 1}-${windowEnd} of ${tab.rowCount !== null ? tab.rowCount : "?"}`;
  const atStart = tab.windowStart === 0;
  const atEnd = tab.rowCount !== null && windowEnd >= tab.rowCount;
  const compact = getCurrentCtx()?.cellGrid() ?? true;
  const structureLabel = "Structure \u2197";
  return Row(
    [
      Button(structureLabel, {
        id: `${tab.id}:footer:structure`,
        size: buttonWidth(structureLabel),
        variant: "Ghost",
        tooltip: "View Structure",
        onClick: () => handlers.onOpenStructure(),
      }),
      Select(
        PAGE_SIZE_CHOICES.map(String),
        {
          id: `${tab.id}:footer:page-size`,
          selectedIdx: Math.max(PAGE_SIZE_CHOICES.indexOf(tab.pageSize), 0),
          size: selectWidthPx(PAGE_SIZE_CHOICES.map(String)),
          onChange: (idx: number) => handlers.onPageSizeChange(PAGE_SIZE_CHOICES[idx]),
        },
      ),
      Button("<", { id: `${tab.id}:footer:prev`, size: buttonWidth("<"), variant: "Ghost", disabled: atStart, tooltip: "Previous page", onClick: () => handlers.onPagePrev() }),
      Text(position, { size: "content", valign: "Center" }),
      Button(">", { id: `${tab.id}:footer:next`, size: buttonWidth(">"), variant: "Ghost", disabled: atEnd, tooltip: "Next page", onClick: () => handlers.onPageNext() }),
      Text("", { size: "EqualShare" }),
      ...renderEditingControls(tab, handlers),
      // On a terminal, icons rather than words for Export and Refresh, and no
      // Export while Reset and Apply show, so the footer fits in 100 columns.
      ...(compact && pendingCount(tab.pending) > 0
        ? []
        : [
            Button(compact ? "\u21e9" : "Export", {
              id: `${tab.id}:footer:export`,
              size: buttonWidth(compact ? "\u21e9" : "Export"),
              variant: "Ghost",
              tooltip: "Export to file",
              onClick: () => handlers.onExport(),
            }),
          ]),
      Button(compact ? "\u21bb" : "Refresh", {
        id: `${tab.id}:footer:refresh`,
        size: buttonWidth(compact ? "\u21bb" : "Refresh"),
        variant: "Secondary",
        tooltip: "Refresh",
        onClick: () => handlers.onRefresh(),
      }),
      Button("+", {
        id: `${tab.id}:footer:add-row`,
        size: buttonWidth("+"),
        variant: "Ghost",
        disabled: editingDisabledReason(tab) !== null,
        tooltip: "Add row (Ctrl+N)",
        onClick: () => handlers.onAddRow(),
      }),
    ],
    { size: filterRowHeight() + (compact ? 0 : 12), gap: filterGap(), padding: compact ? undefined : { x: 8, y: 6 } },
  );
}

type GridRow = { cells: { spans: { bg: unknown }[] }[]; decoration?: string };

/** Gives every cell of `row` (one of `numberedGrid`'s rows) the background `bg`. */
function tintRow(row: GridRow, bg: unknown) {
  for (const c of row.cells) for (const span of c.spans) span.bg = bg;
}

/** A results grid's column as an index into its data columns: column 0 is the row numbers, and it (or no column) is `null`. */
function dataColumn(col: number | undefined): number | null {
  return col === undefined || col < 1 ? null : col - 1;
}

/** Gives one cell of `row` the background `bg`. */
function tintCell(row: GridRow, col: number, bg: unknown) {
  for (const span of row.cells[col]?.spans ?? []) span.bg = bg;
}

/**
 * The grid's rows in display order (`ui/table-edits.ts`): pending inserts
 * first, numbered "+", then the loaded rows. As in Beekeeper, a new row
 * gets the added-row background and a row marked for deletion the
 * deleted-row one, and a cell with a pending update shows its new value
 * on the edited-cell background. quadraui's `Table` doesn't paint a cell's
 * background yet, so a row marked for deletion is also dimmed, which it
 * does paint.
 */
function tableTabGrid(tab: TableTab, titles: string[], colors: AppColors) {
  const inserts = visibleInserts(tab);
  // A column a new row leaves unset reads NULL, as Beekeeper shows it.
  const insertRows: CellValue[][] = inserts.map((insert) => insert.values.map((v) => (v === undefined ? null : v)));
  const lastRow = tab.rowCount ?? tab.windowStart + tab.rows.length;
  const labels = [...inserts.map(() => "+"), ...tab.rows.map((_row, i) => String(tab.windowStart + i + 1))];
  const loadedRows = tab.rows.map((_row, i) => editedRow(tab, i));
  const grid = numberedGrid(titles, [...insertRows, ...loadedRows], labels, lastRow);
  const start = displayWindowStart(tab);
  grid.rows.forEach((row: GridRow, i: number) => {
    const at = displayRowAt(tab, start + i);
    if (at?.kind === "insert") tintRow(row, hexColor(colors.table_row_added_bg));
    else if (at?.kind === "row" && isPendingDelete(tab, at.index)) {
      tintRow(row, hexColor(colors.table_row_deleted_bg));
      row.decoration = "Muted";
    } else if (at?.kind === "row") {
      // Column 0 is the row numbers.
      tab.columns.forEach((_name, col) => {
        if (isCellEdited(tab, at.index, col)) tintCell(row, col + 1, hexColor(colors.table_cell_edited_bg));
      });
    }
  });
  return grid;
}

function renderTableTabContent(tab: TableTab, handlers: TableTabHandlers, colors: AppColors) {
  const titles = tab.columns.length ? tab.columns.map((name) => columnHeaderTitle(name, tab.columnInfo)) : ["(loading...)"];
  const { columns: tableColumns, rows: tableRows } = tableTabGrid(tab, titles, colors);
  // `window` is only meaningful once the total is known -- before the first
  // page lands there's nothing to window against yet. Its indices are
  // display indices: the pending inserts sit above the table's own rows.
  const window = tab.rowCount !== null ? { start: displayWindowStart(tab), total: tab.rowCount + tab.pending.inserts.length } : undefined;
  const grid = Table(tableColumns, tableRows, {
    // `reloadSeq` folded in: see `TableTab.reloadSeq`'s own doc for why a
    // re-sort/filter/page change remounts this widget instead of
    // re-rendering it in place.
    id: `${tab.id}:results:${tab.reloadSeq}`,
    size: "EqualShare",
    bordered: true,
    striped: true,
    rowHeight: RESULT_ROW_HEIGHT_PX,
    cellPaddingX: resultCellPaddingX(),
    window,
    // Pinned to `windowStart` itself (not left uncontrolled): a `Table`
    // whose loaded `window` starts somewhere other than absolute row 0 on
    // its very first render paints an entirely blank body when that
    // window also overflows the viewport, unless this is explicitly set
    // to match -- confirmed against `@quadraui/node` 0.25.1, reported
    // upstream as a JDonaghy/quadraui gap (no repro narrower than that
    // combination was found: a fully-visible window, or one starting at
    // 0, both paint fine with this left unset). Still echoing `onScroll`'s
    // own last value back would be the "really" controlled form; nothing
    // here does that, but an in-window wheel scroll still advances the
    // widget's own internal position on top of this unchanged pin (see
    // `ui/tabs.ts`'s own test coverage) since `windowStart` itself only
    // moves on a `RowsRequested` reply, not on every wheel notch.
    scrollOffset: window ? window.start : undefined,
    selected: tab.selectedRow ?? undefined,
    onSelect: handlers.onSelect,
    // Column 0 is the row numbers, so the table's own columns sit one
    // to the right of their `tab.columns` index. The inline edit is the
    // host's to keep: the grid paints one only while `editing` is set.
    editing: tab.editing?.edit ?? null,
    onEditRequest: (row: number, col: number) => handlers.onEditRequest(row, col - 1),
    onEditStart: (row: number, col: number, edit: CellEditState) => handlers.onEditStart(row, col - 1, edit),
    onEditChange: (_row: number, _col: number, edit: CellEditState) => handlers.onEditChange(edit),
    onEditCommit: (row: number, col: number, text: string) => handlers.onEditCommit(row, col - 1, text),
    onEditCancel: () => handlers.onEditCancel(),
    sort: tab.sortCol !== null ? ([tab.sortCol + 1, tab.sortAscending] as [number, boolean]) : undefined,
    onRowsRequested: handlers.onRowsRequested,
    onSort: (col: number, ascending: boolean) => (col > 0 ? handlers.onSort(col - 1, ascending) : undefined),
    columnOverrides: tab.columnOverrides,
    onColumnResized: (_col: number, overrides: (number | null)[]) => {
      tab.columnOverrides = overrides;
    },
    onContextMenu: (idx: number, position: { x: number; y: number }, col?: number) => handlers.onContextMenu(idx, dataColumn(col), position),
    onColumnFocus: (col: number) => handlers.onColumnFocus(dataColumn(col)),
  });
  const filterBar = renderFilterBar(tab, handlers);
  return Column([...(filterBar ? [filterBar] : []), grid, renderTablePagingFooter(tab, handlers)], { size: "EqualShare" });
}

interface TabsAreaHandlers extends QueryTabHandlers {
  onActivate: (index: number) => void;
  onNewTab: () => void;
  onRowsRequested: (tabId: string, start: number, count: number) => Promise<void> | void;
  onSort: (tabId: string, col: number, ascending: boolean) => Promise<void> | void;
  onFilterModeToggle: (tabId: string) => void;
  onFilterFieldChange: (tabId: string, rowIndex: number, field: string) => void;
  onFilterOpChange: (tabId: string, rowIndex: number, type: string) => void;
  onFilterConjChange: (tabId: string, rowIndex: number, op: "AND" | "OR") => void;
  onFilterValueChange: (tabId: string, rowIndex: number, value: string) => void;
  onFilterAddRow: (tabId: string) => void;
  onFilterRemoveRow: (tabId: string, rowIndex: number) => void;
  onFilterRawChange: (tabId: string, value: string) => void;
  onFilterApply: (tabId: string) => Promise<void> | void;
  onPageSizeChange: (tabId: string, size: number) => Promise<void> | void;
  onPagePrev: (tabId: string) => Promise<void> | void;
  onPageNext: (tabId: string) => Promise<void> | void;
  onRefresh: (tabId: string) => Promise<void> | void;
  onTableSelect: (tabId: string, idx: number) => void;
  onTableColumnFocus: (tabId: string, col: number | null) => void;
  onTableEditRequest: (tabId: string, idx: number, col: number) => void;
  onTableEditStart: (tabId: string, idx: number, col: number, edit: CellEditState) => void;
  onTableEditChange: (tabId: string, edit: CellEditState) => void;
  onTableEditCommit: (tabId: string, idx: number, col: number, text: string) => void;
  onTableEditCancel: (tabId: string) => void;
  onTableAddRow: (tabId: string) => void;
  onTableExport: (tabId: string) => void;
  onTableApply: (tabId: string) => Promise<void> | void;
  onTableReset: (tabId: string) => void;
  /** Opens (or reveals) the Structure tab for a table tab's table. */
  onOpenStructure: (tabId: string) => Promise<void> | void;
  onStructurePill: (tabId: string, pill: StructurePill) => void;
  /** Opens (or reveals) the data tab for a Structure tab's table. */
  onStructureOpenData: (tabId: string) => Promise<void> | void;
  onStructureRefresh: (tabId: string) => Promise<void> | void;
  onStructureSelect: (tabId: string, row: number) => void;
  onStructureEditRequest: (tabId: string, row: number, col: number) => void;
  onStructureEditStart: (tabId: string, row: number, col: number, edit: CellEditState) => void;
  onStructureEditChange: (tabId: string, edit: CellEditState) => void;
  onStructureEditCommit: (tabId: string, row: number, col: number, text: string) => void;
  onStructureEditCancel: (tabId: string) => void;
  onStructureContextMenu: (tabId: string, row: number, position: { x: number; y: number }) => void;
  onStructureAdd: (tabId: string) => void;
  onStructureApply: (tabId: string) => Promise<void> | void;
  onStructureReset: (tabId: string) => void;
  onStructureCopySql: (tabId: string) => Promise<void> | void;
  /** What the Settings tab shows, and what its fields do. */
  settingsState: () => SettingsViewState;
  settingsHandlers: SettingsHandlers;
  onNewTableName: (tabId: string, value: string) => void;
  onNewTableSchema: (tabId: string, value: string) => void;
  onNewTableSelect: (tabId: string, row: number) => void;
  onNewTableEditRequest: (tabId: string, row: number, col: number) => void;
  onNewTableEditStart: (tabId: string, row: number, col: number, edit: CellEditState) => void;
  onNewTableEditChange: (tabId: string, edit: CellEditState) => void;
  onNewTableEditCommit: (tabId: string, row: number, col: number, text: string) => void;
  onNewTableEditCancel: (tabId: string) => void;
  onNewTableContextMenu: (tabId: string, row: number, position: { x: number; y: number }) => void;
  onNewTableAdd: (tabId: string) => void;
  onNewTableCreate: (tabId: string) => Promise<void> | void;
  onNewTableCopySql: (tabId: string) => Promise<void> | void;
  onClose: (index: number) => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
  onTabContextMenu: (index: number, position: { x: number; y: number }) => void;
  onMiddleClick: (index: number) => void;
}

/** Each tab's own icon, picked by `tab.kind`/`TableTab.entityKind` -- `ui/icons.ts`'s own `TAB_ICONS`, index-aligned onto `Tabs`'s own `tabs` array through each `Tab`'s own `icon`. */
function tabIcon(tab: TabModel) {
  if (tab.kind === "query") return TAB_ICONS.query;
  if (tab.kind === "structure") return TAB_ICONS["table-properties"];
  if (tab.kind === "new-table") return TAB_ICONS["table-builder"];
  if (tab.kind === "settings") return TAB_ICONS.settings;
  return TAB_ICONS[tab.entityKind];
}

/** Whether `tab`'s unsaved-changes marker (`TabOptions.isDirty`) paints: a query tab whose editor text no longer matches `savedText`, or a table tab with pending changes, as Beekeeper marks both. */
function tabIsDirty(tab: TabModel): boolean {
  if (tab.kind === "table") return pendingCount(tab.pending) > 0;
  // As in Beekeeper, a table being designed is unsaved from the moment it opens.
  if (tab.kind === "new-table") return true;
  if (tab.kind === "structure") {
    return structurePendingCount(tab.pending) > 0 || keyPendingCount(tab, "indexes") > 0 || keyPendingCount(tab, "relations") > 0;
  }
  return tab.kind === "query" && tab.doc.getText() !== tab.savedText;
}

function renderTabsArea(tabs: TabModel[], activeIndex: number, handlers: TabsAreaHandlers, colors: AppColors) {
  const tabSpecs = tabs.map((tab) => {
    const content =
      tab.kind === "table"
        ? renderTableTabContent(tab, {
            onRowsRequested: (start: number, count: number) => handlers.onRowsRequested(tab.id, start, count),
            onSort: (col: number, ascending: boolean) => handlers.onSort(tab.id, col, ascending),
            onFilterModeToggle: () => handlers.onFilterModeToggle(tab.id),
            onFilterFieldChange: (rowIndex: number, field: string) => handlers.onFilterFieldChange(tab.id, rowIndex, field),
            onFilterOpChange: (rowIndex: number, type: string) => handlers.onFilterOpChange(tab.id, rowIndex, type),
            onFilterConjChange: (rowIndex: number, op: "AND" | "OR") => handlers.onFilterConjChange(tab.id, rowIndex, op),
            onFilterValueChange: (rowIndex: number, value: string) => handlers.onFilterValueChange(tab.id, rowIndex, value),
            onFilterAddRow: () => handlers.onFilterAddRow(tab.id),
            onFilterRemoveRow: (rowIndex: number) => handlers.onFilterRemoveRow(tab.id, rowIndex),
            onFilterRawChange: (value: string) => handlers.onFilterRawChange(tab.id, value),
            onFilterApply: () => handlers.onFilterApply(tab.id),
            onPageSizeChange: (size: number) => handlers.onPageSizeChange(tab.id, size),
            onPagePrev: () => handlers.onPagePrev(tab.id),
            onPageNext: () => handlers.onPageNext(tab.id),
            onRefresh: () => handlers.onRefresh(tab.id),
            onOpenStructure: () => handlers.onOpenStructure(tab.id),
            onContextMenu: (idx: number, col: number | null, position: { x: number; y: number }) =>
              handlers.onResultContextMenu(tab.id, -1, idx, col, position),
            onColumnFocus: (col: number | null) => handlers.onTableColumnFocus(tab.id, col),
            onSelect: (idx: number) => handlers.onTableSelect(tab.id, idx),
            onEditRequest: (idx: number, col: number) => handlers.onTableEditRequest(tab.id, idx, col),
            onEditStart: (idx: number, col: number, edit: CellEditState) => handlers.onTableEditStart(tab.id, idx, col, edit),
            onEditChange: (edit: CellEditState) => handlers.onTableEditChange(tab.id, edit),
            onEditCommit: (idx: number, col: number, text: string) => handlers.onTableEditCommit(tab.id, idx, col, text),
            onEditCancel: () => handlers.onTableEditCancel(tab.id),
            onAddRow: () => handlers.onTableAddRow(tab.id),
            onExport: () => handlers.onTableExport(tab.id),
            onApply: () => handlers.onTableApply(tab.id),
            onReset: () => handlers.onTableReset(tab.id),
          }, colors)
        : tab.kind === "structure"
          ? renderStructureTabContent(tab, {
              onPillSelect: (pill: StructurePill) => handlers.onStructurePill(tab.id, pill),
              onOpenData: () => handlers.onStructureOpenData(tab.id),
              onRefresh: () => handlers.onStructureRefresh(tab.id),
              onSelect: (row: number) => handlers.onStructureSelect(tab.id, row),
              onEditRequest: (row: number, col: number) => handlers.onStructureEditRequest(tab.id, row, col),
              onEditStart: (row: number, col: number, edit: CellEditState) => handlers.onStructureEditStart(tab.id, row, col, edit),
              onEditChange: (edit: CellEditState) => handlers.onStructureEditChange(tab.id, edit),
              onEditCommit: (row: number, col: number, text: string) => handlers.onStructureEditCommit(tab.id, row, col, text),
              onEditCancel: () => handlers.onStructureEditCancel(tab.id),
              onContextMenu: (row: number, position: { x: number; y: number }) => handlers.onStructureContextMenu(tab.id, row, position),
              onAdd: () => handlers.onStructureAdd(tab.id),
              onApply: () => handlers.onStructureApply(tab.id),
              onReset: () => handlers.onStructureReset(tab.id),
              onCopySql: () => handlers.onStructureCopySql(tab.id),
            }, colors)
          : tab.kind === "new-table"
            ? renderNewTableTabContent(tab, {
                onName: (value: string) => handlers.onNewTableName(tab.id, value),
                onSchema: (value: string) => handlers.onNewTableSchema(tab.id, value),
                onSelect: (row: number) => handlers.onNewTableSelect(tab.id, row),
                onEditRequest: (row: number, col: number) => handlers.onNewTableEditRequest(tab.id, row, col),
                onEditStart: (row: number, col: number, edit: CellEditState) => handlers.onNewTableEditStart(tab.id, row, col, edit),
                onEditChange: (edit: CellEditState) => handlers.onNewTableEditChange(tab.id, edit),
                onEditCommit: (row: number, col: number, text: string) => handlers.onNewTableEditCommit(tab.id, row, col, text),
                onEditCancel: () => handlers.onNewTableEditCancel(tab.id),
                onContextMenu: (row: number, position: { x: number; y: number }) => handlers.onNewTableContextMenu(tab.id, row, position),
                onAdd: () => handlers.onNewTableAdd(tab.id),
                onCreate: () => handlers.onNewTableCreate(tab.id),
                onCopySql: () => handlers.onNewTableCopySql(tab.id),
              })
            : tab.kind === "settings"
              ? renderSettingsTabContent(tab, handlers.settingsState(), handlers.settingsHandlers)
              : renderQueryTabContent(tab, handlers);
    return Tab(content, { title: tab.title, id: tab.id, closable: true, isDirty: tabIsDirty(tab), icon: tabIcon(tab) });
  });
  return Tabs(tabSpecs, {
    id: "tabs",
    activeIndex,
    onActivate: handlers.onActivate,
    onClose: handlers.onClose,
    onReorder: handlers.onReorder,
    onContextMenu: handlers.onTabContextMenu,
    onMiddleClick: handlers.onMiddleClick,
    rightSegments: [{ id: NEW_TAB_ID, text: " + ", width_cells: 3 }],
    onButtonClick: (id: string) => {
      if (id === NEW_TAB_ID) handlers.onNewTab();
    },
    size: "EqualShare",
  });
}

module.exports = {
  createQueryTab,
  createTableTab,
  emptyFilterRow,
  FILTER_OPERATORS,
  renderTabsArea,
  resultContextMenuItems,
  runMenuItems,
  tableRowContextMenuItems,
  tabContextMenuItems,
  tabIsDirty,
};
