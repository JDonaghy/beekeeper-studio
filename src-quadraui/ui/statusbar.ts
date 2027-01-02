// `GlobalStatusBar.vue`'s own two halves: the connection's name and its
// driver on the left, as Beekeeper shows them, followed by the latest
// status message when it says more than "connected" or "query OK"; row count and query time for the
// active tab on the right, in `QueryEditorStatusBar.vue`'s own order
// (row count, then execute time -- this tier has no affected-rows count
// yet). A table tab's `rowCount` is the whole table's row total, as
// `DbSession.selectTop` reports it -- it has no `queryMs` (there's no
// single query to time).

import type { Tab } from "./types.ts";

const { StatusBar } = require("@quadraui/node/app");
const { STATUS_BG, STATUS_FG } = require("./util.ts");

/** One status bar entry, padded so neighbouring entries never run together on a terminal. */
function segment(text: string) {
  return { text: ` ${text} `, fg: STATUS_FG, bg: STATUS_BG };
}

/** Status messages the connection segments already say. */
function isRoutineStatus(status: string): boolean {
  return status === "" || status === "Query OK" || status.startsWith("Connected:");
}

/** `connectionType` is `ConnectionSpec["client"]` (`services/db.ts`) -- a driver id (`"sqlite"`, `"postgresql"`, ...), `null` before a connection succeeds. */
function renderStatusBar(status: string, activeTab?: Tab, connectionType?: string | null, connectionName?: string | null) {
  const left = [];
  if (connectionName) left.push(segment(connectionName));
  if (connectionType) left.push(segment(connectionType.toLowerCase()));
  if (!connectionName || !isRoutineStatus(status)) left.push(segment(status));
  const right: ReturnType<typeof segment>[] = [];
  if (activeTab) {
    if (activeTab.kind === "table") {
      if (activeTab.loading) right.push(segment("Loading..."));
      if (activeTab.rowCount !== null) right.push(segment(`${activeTab.rowCount} row(s)`));
    } else if (activeTab.kind === "structure") {
      if (!activeTab.structure && !activeTab.error) right.push(segment("Loading..."));
    } else if (activeTab.kind === "new-table" || activeTab.kind === "settings") {
      // Nothing to report: these tabs are forms, not results.
    } else {
      const result = activeTab.results[activeTab.activeResultIndex];
      if (result) right.push(segment(`${result.rowCount} row(s)`));
      if (activeTab.queryMs !== null) right.push(segment(`${activeTab.queryMs} ms`));
    }
  }
  return StatusBar(left, right, { id: "statusbar" });
}

module.exports = { renderStatusBar };
