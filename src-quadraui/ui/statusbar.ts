// The status bar: connection/error text on the left (the same single
// `status` string M1 showed as plain `Text`), row count and query time
// for the active tab on the right. A table tab's `rowCount` is the whole
// table's row total, as `DbSession.selectTop` reports it -- it has no
// `queryMs` (there's no single query to time).

import type { Tab } from "./types.ts";

const { StatusBar } = require("@quadraui/node/app");
const { STATUS_BG, STATUS_FG } = require("./util.ts");

function segment(text: string) {
  return { text, fg: STATUS_FG, bg: STATUS_BG };
}

function renderStatusBar(status: string, activeTab?: Tab) {
  const left = [segment(status)];
  const right: ReturnType<typeof segment>[] = [];
  if (activeTab) {
    if (activeTab.kind === "table" && activeTab.loading) right.push(segment("Loading..."));
    if (activeTab.rowCount !== null) right.push(segment(`${activeTab.rowCount} row(s)`));
    if (activeTab.kind === "query" && activeTab.queryMs !== null) right.push(segment(`${activeTab.queryMs} ms`));
  }
  return StatusBar(left, right, { id: "statusbar" });
}

module.exports = { renderStatusBar };
