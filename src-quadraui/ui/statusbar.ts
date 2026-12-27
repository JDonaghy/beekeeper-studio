// `GlobalStatusBar.vue`'s own two halves: the connection (name, via the
// same single `status` string M1 always showed as plain text, and its
// driver type past it) on the left, row count and query time for the
// active tab on the right, in `QueryEditorStatusBar.vue`'s own order
// (row count, then execute time -- this tier has no affected-rows count
// yet). A table tab's `rowCount` is the whole table's row total, as
// `DbSession.selectTop` reports it -- it has no `queryMs` (there's no
// single query to time).

import type { Tab } from "./types.ts";

const { StatusBar } = require("@quadraui/node/app");
const { STATUS_BG, STATUS_FG } = require("./util.ts");

function segment(text: string) {
  return { text, fg: STATUS_FG, bg: STATUS_BG };
}

/** `connectionType` is `ConnectionSpec["client"]` (`services/db.ts`) -- a driver id (`"sqlite"`, `"postgresql"`, ...), `null` before a connection succeeds. */
function renderStatusBar(status: string, activeTab?: Tab, connectionType?: string | null) {
  const left = [segment(status)];
  if (connectionType) left.push(segment(connectionType.toUpperCase()));
  const right: ReturnType<typeof segment>[] = [];
  if (activeTab) {
    if (activeTab.kind === "table") {
      if (activeTab.loading) right.push(segment("Loading..."));
      if (activeTab.rowCount !== null) right.push(segment(`${activeTab.rowCount} row(s)`));
    } else {
      const result = activeTab.results[activeTab.activeResultIndex];
      if (result) right.push(segment(`${result.rowCount} row(s)`));
      if (activeTab.queryMs !== null) right.push(segment(`${activeTab.queryMs} ms`));
    }
  }
  return StatusBar(left, right, { id: "statusbar" });
}

module.exports = { renderStatusBar };
