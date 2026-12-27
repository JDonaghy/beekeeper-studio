// The main area: one `Tabs` strip. A query tab is `TabQueryEditor.vue`'s
// own shape: a toolbar (Save, Run with a "Run current"/"Run selection"
// dropdown, Format) above a SQL `CodeEditor`, in a vertical `Split` against
// a results area below -- one result `Table` per statement a script ran,
// each with its own row-count/time footer, or an empty/error placeholder
// before the first run/after a failed one. A table tab (opened from the
// sidebar, see ui/sidebar.ts) is just the results `Table`, windowed through
// `items_window`/`RowsRequested` so the shell never holds more than the
// page the widget last asked for. A "+" segment at the right end of the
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
//   itself is a separate concern from this tab's own layout);
// - the Run chevron's `ToolbarEvent::MenuRequested` (wire.d.ts's own
//   `_ToolbarEventMenuRequested`) carries only the `MenuButton`'s `id`, no
//   position or rect -- confirmed at the wire level, not just missing JS
//   bindings -- and `QuiApp.widgetState` has no bounds field for any
//   widget kind either, so nothing in the library can tell `main.ts`'s own
//   `_onRunMenu` where the chevron actually painted, and the dropdown opens
//   at the surface's top-left (JDonaghy/quadraui#3647; see `_onRunMenu`).
//
// A `Row` sibling of a `Column` defaults to an equal share of the leftover
// height when its own `size` is omitted, the same as the sibling it sits
// next to -- so a bare `Row([Button])` next to a `CodeEditor`/`Tabs` with
// `size: "EqualShare"` ends up splitting the space 50/50 with it instead of
// taking just the one row the button needs. Every such `Row` below is given
// `size: "content"` (its own natural height) so the sibling that should
// grow gets the rest.

import type { QueryResultSet, QueryTab, Tab as TabModel, TableTab } from "./types.ts";
import type { CellValue } from "../services/db.ts";

const { Button, Column, CodeEditor, Document, Row, Split, Tab, Table, Text, TextDisplay, ToolbarStrip, Tabs } = require("@quadraui/node/app");
const { cell } = require("./util.ts");

const NEW_TAB_ID = "tabs:new";

/** The first page fetched when a table tab opens, before the results `Table` has painted to say how many rows its own viewport wants. */
const INITIAL_TABLE_PAGE_SIZE = 50;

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
  };
}

/** A fresh table tab: no rows loaded yet -- the caller fetches the first page right after creating it. */
function createTableTab(id: string, tableName: string, schema: string | null): TableTab {
  return {
    kind: "table",
    id,
    title: tableName,
    tableName,
    schema,
    columns: [],
    rows: [],
    windowStart: 0,
    rowCount: null,
    sortCol: null,
    sortAscending: true,
    lastLimit: INITIAL_TABLE_PAGE_SIZE,
    sortSeq: 0,
    loading: false,
    loadSeq: 0,
  };
}

/** Result rows as `Table` rows, with SQL `NULL` spelled out. */
function toTableRows(rows: CellValue[][]) {
  return rows.map((row) => ({
    cells: row.map((v) => cell(v === null ? "NULL" : String(v))),
  }));
}

/** A query tab's own toolbar handlers, every one of them already scoped to `tab.id` by `renderTabsArea`. */
interface QueryTabHandlers {
  onToolbarAction: (tabId: string, actionId: string) => void;
  onRunMenu: (tabId: string) => void;
  onResultActivate: (tabId: string, index: number) => void;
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
          label: "\u25be",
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
      onClick: (id: string) => handlers.onToolbarAction(tab.id, id),
      onMenu: () => handlers.onRunMenu(tab.id),
    },
  );
}

/**
 * Beekeeper's own result-grid row pitch and cell padding
 * (`assets/styles/app/vendor/tabulator.scss`'s `$row-height`/`$cell-
 * padding`, the latter `$gutter-w` = `0.8rem` against a 16px root), carried
 * over verbatim so a pixel-backend render matches; `rowHeight`/
 * `cellPaddingX` have no effect on a terminal backend, where a row is
 * always one cell (`TableOptions.rowHeight`'s own doc).
 */
const RESULT_ROW_HEIGHT_PX = 30;
const RESULT_CELL_PADDING_X_PX = 13;

/** One statement's results `Table`, styled like Beekeeper's own result grid (bordered, striped rows, row height, cell padding). */
function renderResultTable(tab: QueryTab, result: QueryResultSet, resultIndex: number) {
  const tableColumns = result.columns.length ? result.columns.map((title) => ({ title })) : [{ title: "(no columns)" }];
  return Table(tableColumns, toTableRows(result.rows), {
    id: `${tab.id}:results:${resultIndex}`,
    size: "EqualShare",
    bordered: true,
    striped: true,
    rowHeight: RESULT_ROW_HEIGHT_PX,
    cellPaddingX: RESULT_CELL_PADDING_X_PX,
  });
}

/** `QueryEditorStatusBar.vue`'s own row-count/time bar, pinned under the active result `Table`. `Export` has no backing service yet (a new kind of I/O gets its own `services/` interface, per the root CLAUDE.md) -- an honest disabled placeholder rather than a fake download. */
function renderResultsFooter(tab: QueryTab, result: QueryResultSet) {
  const rowWord = result.rowCount === 1 ? "row" : "rows";
  return Row(
    [
      Text(` ${result.rowCount} ${rowWord} `, { size: "content" }),
      Text(tab.queryMs !== null ? ` ${tab.queryMs} ms ` : "", { size: "content" }),
      Text("", { size: "EqualShare" }),
      Button("Export", { id: `${tab.id}:export`, size: "content", disabled: true, tooltip: "Export isn't wired up yet" }),
    ],
    { size: "content" },
  );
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
 * `Table` and footer for a one-statement run, or one result `Table` per
 * statement (each its own tab, `QueryTab.activeResultIndex` picking which)
 * for a multi-statement script -- Beekeeper's own result-selector dropdown
 * reshaped as a tab strip, which this shell already has a widget for.
 */
function renderResultsArea(tab: QueryTab, handlers: QueryTabHandlers) {
  if (tab.error) return renderQueryError(tab.error);
  if (tab.results.length === 0) return renderEmptyResults();
  if (tab.results.length === 1) {
    const result = tab.results[0];
    return Column([renderResultTable(tab, result, 0), renderResultsFooter(tab, result)], { size: "EqualShare" });
  }
  const activeIndex = tab.activeResultIndex < tab.results.length ? tab.activeResultIndex : 0;
  const resultTabs = tab.results.map((result, i) =>
    Tab(renderResultTable(tab, result, i), { title: `Result ${i + 1}`, id: `${tab.id}:result-tab:${i}` }),
  );
  return Column(
    [
      Tabs(resultTabs, {
        id: `${tab.id}:result-tabs`,
        activeIndex,
        onActivate: (i: number) => handlers.onResultActivate(tab.id, i),
        size: "EqualShare",
      }),
      renderResultsFooter(tab, tab.results[activeIndex]),
    ],
    { size: "EqualShare" },
  );
}

function renderQueryTabContent(tab: QueryTab, handlers: QueryTabHandlers) {
  const editorPane = Column(
    [renderQueryToolbar(tab, handlers), CodeEditor(tab.doc, { id: `${tab.id}:editor`, size: "EqualShare" })],
    { size: "EqualShare" },
  );
  return Split(editorPane, renderResultsArea(tab, handlers), {
    id: `${tab.id}:split`,
    orientation: "vertical",
    size: "EqualShare",
  });
}

function renderTableTabContent(
  tab: TableTab,
  handlers: { onRowsRequested: (start: number, count: number) => void; onSort: (col: number, ascending: boolean) => void },
) {
  const tableColumns = tab.columns.length ? tab.columns.map((title) => ({ title })) : [{ title: "(loading...)" }];
  const tableRows = toTableRows(tab.rows);
  // `window` is only meaningful once the total is known -- before the first
  // page lands there's nothing to window against yet.
  const window = tab.rowCount !== null ? { start: tab.windowStart, total: tab.rowCount } : undefined;
  return Table(tableColumns, tableRows, {
    // `sortSeq` folded in: see `TableTab.sortSeq`'s own doc for why a
    // re-sort remounts this widget instead of re-rendering it in place.
    id: `${tab.id}:results:${tab.sortSeq}`,
    size: "EqualShare",
    window,
    sort: tab.sortCol !== null ? ([tab.sortCol, tab.sortAscending] as [number, boolean]) : undefined,
    onRowsRequested: handlers.onRowsRequested,
    onSort: handlers.onSort,
  });
}

interface TabsAreaHandlers extends QueryTabHandlers {
  onActivate: (index: number) => void;
  onNewTab: () => void;
  onRowsRequested: (tabId: string, start: number, count: number) => void;
  onSort: (tabId: string, col: number, ascending: boolean) => void;
}

function renderTabsArea(tabs: TabModel[], activeIndex: number, handlers: TabsAreaHandlers) {
  const tabSpecs = tabs.map((tab) => {
    const content =
      tab.kind === "table"
        ? renderTableTabContent(tab, {
            onRowsRequested: (start: number, count: number) => handlers.onRowsRequested(tab.id, start, count),
            onSort: (col: number, ascending: boolean) => handlers.onSort(tab.id, col, ascending),
          })
        : renderQueryTabContent(tab, handlers);
    return Tab(content, { title: tab.title, id: tab.id });
  });
  return Tabs(tabSpecs, {
    id: "tabs",
    activeIndex,
    onActivate: handlers.onActivate,
    rightSegments: [{ id: NEW_TAB_ID, text: " + ", width_cells: 3 }],
    onButtonClick: (id: string) => {
      if (id === NEW_TAB_ID) handlers.onNewTab();
    },
    size: "EqualShare",
  });
}

module.exports = { createQueryTab, createTableTab, renderTabsArea, runMenuItems };
