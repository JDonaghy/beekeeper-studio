// The main area: one `Tabs` strip, each tab a SQL `CodeEditor` above a
// results `Table` in a vertical `Split`. A "+" button (left of the strip,
// since `Tabs` itself has no add-tab slot) opens a fresh tab; a per-tab
// Run button and Ctrl+Enter (wired in main.ts's own `onEvent`, since a
// `CodeEditor` keystroke isn't dispatched the way a `Tree`/`List`
// row is) both run that tab's own editor text.

import type { QueryTab } from "./types.ts";

const { Button, Column, CodeEditor, Document, Row, Split, Tab, Table, Tabs } = require("@quadraui/node/app");
const { cell } = require("./util.ts");

/** A fresh tab: its own editor session (SQL-highlighted, VS-Code keymap) and an empty result set. `id` is the caller's -- kept stable across the tabs a whole run opens, since two `BeekeeperQuadraui` instances in the same test process must not collide on a shared counter. */
function createQueryTab(id: string, title: string, text = ""): QueryTab {
  return {
    id,
    title,
    doc: new Document(text, "vscode", "sql"),
    columns: [],
    rows: [],
    rowCount: null,
    queryMs: null,
  };
}

function renderTabContent(tab: QueryTab, onRun: () => void) {
  const tableColumns = tab.columns.length ? tab.columns.map((title) => ({ title })) : [{ title: "(no results yet)" }];
  const tableRows = tab.rows.map((row) => ({
    cells: row.map((v) => cell(v === null ? "NULL" : String(v))),
  }));
  // The Run button lives inside the editor pane (alongside the
  // `CodeEditor`) rather than in a `Row` wrapped around the whole `Split`:
  // a `Column([Row(button), Split(...)])` loses the engine's own
  // leftover-height distribution a few layers further down (the `Table`
  // pane stops growing past its own measured content) -- a `Split`
  // child's own sibling `Row` doesn't hit that.
  const editorPane = Column(
    [
      Row([Button("Run", { id: `${tab.id}:run`, onClick: onRun })]),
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

interface TabsAreaHandlers {
  onActivate: (index: number) => void;
  onRun: (index: number) => void;
  onNewTab: () => void;
}

function renderTabsArea(tabs: QueryTab[], activeIndex: number, handlers: TabsAreaHandlers) {
  const tabSpecs = tabs.map((tab, i) =>
    Tab(renderTabContent(tab, () => handlers.onRun(i)), { title: tab.title, id: tab.id }),
  );
  return Column([
    Row([Button("+", { id: "tabs:new", onClick: handlers.onNewTab })]),
    Tabs(tabSpecs, { id: "tabs", activeIndex, onActivate: handlers.onActivate, size: "EqualShare" }),
  ]);
}

module.exports = { createQueryTab, renderTabsArea };
