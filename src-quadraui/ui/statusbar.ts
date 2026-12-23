// The status bar: connection/error text on the left (the same single
// `status` string M1 showed as plain `Text`), row count and query time
// for the active tab on the right.

import type { QueryTab } from "./types.ts";

const { StatusBar } = require("@quadraui/node/app");
const { STATUS_BG, STATUS_FG } = require("./util.ts");

function segment(text: string) {
  return { text, fg: STATUS_FG, bg: STATUS_BG };
}

function renderStatusBar(status: string, activeTab?: QueryTab) {
  const left = [segment(status)];
  const right: ReturnType<typeof segment>[] = [];
  if (activeTab) {
    if (activeTab.rowCount !== null) right.push(segment(`${activeTab.rowCount} row(s)`));
    if (activeTab.queryMs !== null) right.push(segment(`${activeTab.queryMs} ms`));
  }
  return StatusBar(left, right, { id: "statusbar" });
}

module.exports = { renderStatusBar };
