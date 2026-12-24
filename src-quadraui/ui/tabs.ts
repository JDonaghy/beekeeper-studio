// The main area: one `Tabs` strip. A query tab is a SQL `CodeEditor` above
// a results `Table` in a vertical `Split`; a table tab (opened from the
// sidebar, see ui/sidebar.ts) is just the results `Table`, windowed through
// `items_window`/`RowsRequested` so the shell never holds more than the
// page the widget last asked for. A "+" segment at the right end of the
// strip opens a fresh query tab, as in the Electron app. A per-tab Run
// button and Ctrl+Enter (wired in main.ts's own `onEvent`, since a
// `CodeEditor` keystroke isn't dispatched the way a `Tree`/`List` row is)
// both run that tab's own editor text.
//
// A `Row` sibling of a `Column` defaults to an equal share of the leftover
// height when its own `size` is omitted, the same as the sibling it sits
// next to -- so a bare `Row([Button])` next to a `CodeEditor`/`Tabs` with
// `size: "EqualShare"` ends up splitting the space 50/50 with it instead of
// taking just the one row the button needs. Every such `Row` below is given
// `size: "content"` (its own natural height) so the sibling that should
// grow gets the rest.

import type { QueryTab, Tab as TabModel, TableTab } from "./types.ts";
import type { CellValue } from "../services/db.ts";

const { Button, Column, CodeEditor, Document, Row, Split, Tab, Table, Tabs } = require("@quadraui/node/app");
const { cell } = require("./util.ts");

const NEW_TAB_ID = "tabs:new";

/** The first page fetched when a table tab opens, before the results `Table` has painted to say how many rows its own viewport wants. */
const INITIAL_TABLE_PAGE_SIZE = 50;

/**
 * A fresh query tab: its own editor session (SQL-highlighted, VS-Code
 * keymap) and an empty result set. `id` is the caller's -- kept stable
 * across the tabs a whole run opens, since two `BeekeeperQuadraui`
 * instances in the same test process must not collide on a shared counter.
 */
function createQueryTab(id: string, title: string, text = ""): QueryTab {
  return {
    kind: "query",
    id,
    title,
    doc: new Document(text, "vscode", "sql"),
    columns: [],
    rows: [],
    rowCount: null,
    queryMs: null,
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

function renderQueryTabContent(tab: QueryTab, onRun: () => void) {
  const tableColumns = tab.columns.length ? tab.columns.map((title) => ({ title })) : [{ title: "(no results yet)" }];
  const tableRows = toTableRows(tab.rows);
  // The Run button lives inside the editor pane (alongside the
  // `CodeEditor`) rather than in a `Row` wrapped around the whole `Split`,
  // so the `Split`'s own two children are the editor pane and the results
  // `Table` directly -- each one a plain `size: "EqualShare"` sibling of
  // the other, with no extra `Column` level for a row's `size: "content"`
  // to need repeating on.
  const editorPane = Column(
    [
      Row([Button("Run", { id: `${tab.id}:run`, onClick: onRun })], { size: "content" }),
      CodeEditor(tab.doc, { id: `${tab.id}:editor`, size: "EqualShare" }),
    ],
    { size: "EqualShare" },
  );
  return Split(
    editorPane,
    Table(tableColumns, tableRows, { id: `${tab.id}:results`, size: "EqualShare" }),
    { id: `${tab.id}:split`, orientation: "vertical", size: "EqualShare" },
  );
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

interface TabsAreaHandlers {
  onActivate: (index: number) => void;
  onRun: (index: number) => void;
  onNewTab: () => void;
  onRowsRequested: (tabId: string, start: number, count: number) => void;
  onSort: (tabId: string, col: number, ascending: boolean) => void;
}

function renderTabsArea(tabs: TabModel[], activeIndex: number, handlers: TabsAreaHandlers) {
  const tabSpecs = tabs.map((tab, i) => {
    const content =
      tab.kind === "table"
        ? renderTableTabContent(tab, {
            onRowsRequested: (start: number, count: number) => handlers.onRowsRequested(tab.id, start, count),
            onSort: (col: number, ascending: boolean) => handlers.onSort(tab.id, col, ascending),
          })
        : renderQueryTabContent(tab, () => handlers.onRun(i));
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

module.exports = { createQueryTab, createTableTab, renderTabsArea };
