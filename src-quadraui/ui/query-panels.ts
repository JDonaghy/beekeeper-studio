// The Saved Queries and Run History activity-bar panels, after Beekeeper's
// `FavoriteList.vue` and `HistoryList.vue`.
//
// Saved Queries: a filter box over a list of saved queries, each showing its
// title and when it was last saved. Activating a row (Enter or a
// double-click) opens the query in a tab; a right-click offers Open, Rename
// and Delete.
//
// Run History: a "Show all" checkbox over a list of past runs, each showing
// the start of its query and "N Results, <time ago>". Only the open
// connection's runs show until "Show all" is ticked, as in Beekeeper.
// Activating a row opens its query in a new tab; a right-click offers Remove.
//
// A list row is one line, so the line Beekeeper puts under each title (the
// time, the result count) sits right-aligned on the row instead. The saved
// query the active tab edits is highlighted.
//
// The context-menu ids are fixed strings, not per-row: `main.ts` stashes
// which row a menu belongs to before it opens, as it does for the tables
// panel.

import type { HistoryEntry, SavedQuery } from "../services/query-store.ts";
import { TAB_ICONS } from "./icons.ts";

const { Checkbox, Column, List, Row, Text, TextField } = require("@quadraui/node/app");
const { cell, timeAgo } = require("./util.ts");

const SAVED_QUERY_CONTEXT_MENU_ITEMS = [
  { id: "saved-ctx:open", label: cell("Open") },
  { id: null, label: cell("") },
  { id: "saved-ctx:rename", label: cell("Rename") },
  { id: "saved-ctx:delete", label: cell("Delete") },
];

const HISTORY_CONTEXT_MENU_ITEMS = [{ id: "history-ctx:remove", label: cell("Remove") }];

/** Where a panel's rows come from: still loading, failed, or loaded. */
export type Loadable<T> = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; items: T[] };

interface SavedQueriesOptions {
  queries: Loadable<SavedQuery>;
  filterQuery: string;
  /** The saved query the active tab edits, if any: its row is highlighted, as in Beekeeper. */
  activeId: number | null;
  now: number;
  compact: boolean;
  onFilterChange: (value: string) => void;
  /** `id` is the saved query's own id. */
  onOpen: (id: number) => Promise<void> | void;
  onContextMenu: (id: number, position: { x: number; y: number }) => void;
}

interface HistoryOptions {
  history: Loadable<HistoryEntry>;
  /** The open connection's saved id, or `null` when it isn't a saved connection (which then has no history of its own). */
  connectionId: number | null;
  showAll: boolean;
  now: number;
  compact: boolean;
  onShowAllChange: (value: boolean) => void;
  /** `id` is the history entry's own id. */
  onOpen: (id: number) => Promise<void> | void;
  onContextMenu: (id: number, position: { x: number; y: number }) => void;
}

/** The panel body for a list that is still loading, failed, or has nothing to show. */
function message(text: string, id: string) {
  return Text(text, { id, size: "1fr" });
}

/** The saved queries whose title contains `filterQuery`, case-insensitively. */
function visibleSaved(queries: SavedQuery[], filterQuery: string): SavedQuery[] {
  const needle = filterQuery.trim().toLowerCase();
  return needle ? queries.filter((q) => q.title.toLowerCase().includes(needle)) : queries;
}

/** The runs the History list shows: the open connection's, or every one with "Show all". */
function visibleHistory(history: HistoryEntry[], connectionId: number | null, showAll: boolean): HistoryEntry[] {
  if (showAll) return history;
  return connectionId === null ? [] : history.filter((h) => h.connectionId === connectionId);
}

/** A run's query on one line, cut at 128 characters with "...", as `HistoryList.vue` cuts it. */
function historyText(excerpt: string): string {
  const oneLine = excerpt.replace(/\s+/g, " ").trim();
  return oneLine.length >= 128 ? `${oneLine.substring(0, 128)}...` : oneLine;
}

function renderSavedQueriesPanel(options: SavedQueriesOptions) {
  const filter = TextField(options.filterQuery, {
    id: "saved:filter",
    size: options.compact ? 16 : 30,
    placeholder: "Filter",
    clearable: true,
    onChange: (value: string) => options.onFilterChange(value),
  });
  let body;
  if (options.queries.state === "loading") {
    body = message("Loading...", "saved:message");
  } else if (options.queries.state === "error") {
    body = message(`Problem loading queries: ${options.queries.message}`, "saved:message");
  } else if (options.queries.items.length === 0) {
    body = message("No Saved Queries", "saved:message");
  } else {
    const shown = visibleSaved(options.queries.items, options.filterQuery);
    const activeRow = shown.findIndex((q) => q.id === options.activeId);
    body =
      shown.length === 0
        ? message(`No queries match "${options.filterQuery.trim()}"`, "saved:message")
        : List(
            shown.map((q) => ({ text: cell(q.title), detail: cell(timeAgo(q.updatedAt, options.now)), icon: TAB_ICONS.query })),
            {
              id: "saved:list",
              size: "1fr",
              bordered: false,
              // The active tab's row stays highlighted whether or not the
              // list has keyboard focus.
              hasFocus: activeRow !== -1,
              selected: activeRow === -1 ? undefined : activeRow,
              onActivate: (idx: number) => options.onOpen(shown[idx].id),
              onContextMenu: (idx: number, position: { x: number; y: number }) => options.onContextMenu(shown[idx].id, position),
            },
          );
  }
  return Column([filter, body], { padding: options.compact ? undefined : { x: 8, y: 6 }, gap: options.compact ? 0 : 4 });
}

function renderHistoryPanel(options: HistoryOptions) {
  const showAll = Row(
    [
      Checkbox(options.showAll, {
        id: "history:show-all",
        size: 32,
        onChange: (value: boolean) => options.onShowAllChange(value),
      }),
      Text(options.compact ? " Show all" : "Show all", { size: "1fr", valign: "Center" }),
    ],
    { size: options.compact ? 16 : 26 },
  );
  let body;
  if (options.history.state === "loading") {
    body = message("Loading...", "history:message");
  } else if (options.history.state === "error") {
    body = message(`Problem loading history: ${options.history.message}`, "history:message");
  } else {
    const shown = visibleHistory(options.history.items, options.connectionId, options.showAll);
    body =
      shown.length === 0
        ? message("No recent queries", "history:message")
        : List(
            shown.map((h) => ({
              text: cell(historyText(h.excerpt)),
              detail: cell(`${h.numberOfRecords} Results, ${timeAgo(h.updatedAt, options.now)}`),
              icon: TAB_ICONS.query,
            })),
            {
              id: "history:list",
              size: "1fr",
              bordered: false,
              onActivate: (idx: number) => options.onOpen(shown[idx].id),
              onContextMenu: (idx: number, position: { x: number; y: number }) => options.onContextMenu(shown[idx].id, position),
            },
          );
  }
  return Column([showAll, body], { padding: options.compact ? undefined : { x: 8, y: 6 }, gap: options.compact ? 0 : 4 });
}

module.exports = {
  renderSavedQueriesPanel,
  renderHistoryPanel,
  SAVED_QUERY_CONTEXT_MENU_ITEMS,
  HISTORY_CONTEXT_MENU_ITEMS,
  visibleHistory,
  historyText,
};
