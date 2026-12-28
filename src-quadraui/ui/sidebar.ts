// The "TABLES" activity-bar panel: a filter box over a `Tree` of the
// connected database's tables/views, grouped by schema the same way
// Beekeeper's own `VirtualTableList` does -- one schema folder per
// distinct schema, but no folder at all when there's only one
// (`noFolder = schemaTables.length === 1` there). Only rendered once the
// connections screen (ui/connections.ts) has handed off to the workspace,
// so there is always a live session by the time this runs. A table's
// columns load lazily, through `DbSession.listColumns`, the first time it
// expands -- `columnsByTable` caches them (and "loading" while the call is
// in flight) so re-expanding doesn't refetch. Activating a table row
// (Enter, or a double-click) opens it as a table tab (main.ts's
// `_openTableTab`).
//
// A `TreeRow`'s `path` is just an id, not a layout nesting (every row's
// visibility/indent is already explicit) -- see wire.d.ts's own doc. A
// schema-header row's `path[0]` lives at `HEADER_PATH_BASE` and up, well
// past any real table index, so the wrapper below can tell "this is a
// header" (never toggleable, never opens a tab) apart from a real table's
// `path[0]` without main.ts's own `_toggleTable`/`_openTableTab` needing
// to know schema headers exist at all.
//
// A right-click on a table row (never a schema header, never a column
// row) opens `TableListContextMenus.ts`'s own trimmed-down menu: Open
// (same as activating the row), Copy Name and Refresh (re-fetches that
// table's column list, `main.ts`'s own `_refreshTableColumns`). The menu
// item ids are fixed strings, not per-row -- `main.ts`'s own
// `_onSidebarContextMenu` stashes which table they apply to in
// `_contextMenuTarget` before opening the overlay, since only one
// `ContextMenuItemActivated` reply ever arrives and it carries just the
// picked item's id, never which row's menu it came from.

import type { ColumnInfo, TableInfo } from "../services/db.ts";
import { SCHEMA_OBJECT_ICONS } from "./icons.ts";

const { Column, Text, TextDisplay, TextField, Tree } = require("@quadraui/node/app");
const { cell } = require("./util.ts");

export type ColumnsByTable = Map<number, ColumnInfo[] | "loading">;

// A `TreeRow.path` element crosses the wire as a `u16` -- comfortably
// past any real table count, but nowhere near `u16::MAX` (65535).
const HEADER_PATH_BASE = 60_000;

/** The sidebar table row's own context menu -- fixed ids (never per-row; see this file's own top doc), `main.ts`'s own `_onSidebarContextMenu`/`_onSidebarContextPick`. */
const SIDEBAR_TABLE_CONTEXT_MENU_ITEMS = [
  { id: "sidebar-ctx:open", label: cell("View Data") },
  { id: "sidebar-ctx:structure", label: cell("View Structure") },
  { id: null, label: cell("") },
  { id: "sidebar-ctx:copy-name", label: cell("Copy Name") },
  { id: null, label: cell("") },
  { id: "sidebar-ctx:select-top", label: cell("SQL: Select Top") },
  { id: null, label: cell("") },
  { id: "sidebar-ctx:refresh", label: cell("Refresh") },
];

interface SidebarOptions {
  tables: TableInfo[];
  expandedTables: Set<number>;
  columnsByTable: ColumnsByTable;
  filterQuery: string;
  onFilterChange: (value: string) => void;
  onToggleExpand: (path: number[]) => Promise<void> | void;
  onActivateTable: (path: number[]) => Promise<void> | void;
  onContextMenu: (index: number, position: { x: number; y: number }) => void;
  /** A terminal (cell grid): every height is a whole row. */
  compact: boolean;
}

/** A column's data type, painted right-aligned and muted after its name, as Beekeeper's entity list does. */
const COLUMN_TYPE_FG = { r: 128, g: 128, b: 128, a: 255 };
const TRANSPARENT = { r: 0, g: 0, b: 0, a: 0 };

interface TableEntry {
  table: TableInfo;
  /** This table's index into the caller's own, unfiltered `tables` array -- what `expandedTables`/`columnsByTable`/every callback here is keyed on. */
  index: number;
}

/** `tables` filtered to those whose name contains `filterQuery` (case-insensitive), each still carrying its original index. */
function visibleEntries(tables: TableInfo[], filterQuery: string): TableEntry[] {
  const query = filterQuery.trim().toLowerCase();
  return tables
    .map((table, index) => ({ table, index }))
    .filter(({ table }) => query === "" || table.name.toLowerCase().includes(query));
}

/** Groups `entries` by schema, preserving insertion order (a `Map`'s own iteration order) so a null/single schema's tables stay in the driver's original order. */
function groupBySchema(entries: TableEntry[]): Map<string | null, TableEntry[]> {
  const groups = new Map<string | null, TableEntry[]>();
  for (const entry of entries) {
    const group = groups.get(entry.table.schema);
    if (group) group.push(entry);
    else groups.set(entry.table.schema, [entry]);
  }
  return groups;
}

function treeRows(tables: TableInfo[], expandedTables: Set<number>, columnsByTable: ColumnsByTable, filterQuery: string) {
  const groups = groupBySchema(visibleEntries(tables, filterQuery));
  const showHeaders = groups.size > 1;
  const indent = showHeaders ? 1 : 0;
  const rows: unknown[] = [];
  let headerIndex = 0;
  groups.forEach((entries, schema) => {
    if (showHeaders) {
      rows.push({
        path: [HEADER_PATH_BASE + headerIndex],
        text: cell(schema ?? "(no schema)"),
        icon: SCHEMA_OBJECT_ICONS.schema,
        indent: 0,
        is_expanded: null,
      });
      headerIndex += 1;
    }
    entries.forEach(({ table, index }) => {
      const expanded = expandedTables.has(index);
      rows.push({
        path: [index],
        text: cell(table.name),
        icon: SCHEMA_OBJECT_ICONS[table.kind],
        indent,
        is_expanded: expanded,
      });
      if (!expanded) return;
      const columns = columnsByTable.get(index);
      if (columns === undefined || columns === "loading") {
        rows.push({ path: [index, 0], text: cell("Loading..."), indent: indent + 1, is_expanded: null });
        return;
      }
      columns.forEach((column, j) => {
        const icon = column.primaryKey ? SCHEMA_OBJECT_ICONS["column-primary-key"] : SCHEMA_OBJECT_ICONS.column;
        rows.push({
          path: [index, j],
          text: cell(column.name),
          icon,
          indent: indent + 1,
          is_expanded: null,
          badge: { text: column.dataType.toLowerCase(), fg: COLUMN_TYPE_FG, bg: TRANSPARENT },
        });
      });
    });
  });
  return rows;
}

/** A schema-header row's own `path[0]` -- see this file's own top doc. */
function isHeaderPath(path: number[]): boolean {
  return path[0] >= HEADER_PATH_BASE;
}

function renderSidebar(options: SidebarOptions) {
  // The filter is one field tall and the tree takes the rest: unsized,
  // the pair would split the height in half.
  const filter = TextField(options.filterQuery, {
    id: "sidebar:filter",
    size: options.compact ? 16 : 30,
    placeholder: "Filter",
    clearable: true,
    onChange: (value: string) => options.onFilterChange(value),
  });
  const tree = Tree(treeRows(options.tables, options.expandedTables, options.columnsByTable, options.filterQuery), {
    id: "sidebar:tree",
    size: "1fr",
    // Returned for the same reason `onActivate` below returns its own
    // call: `_toggleTable`'s lazy `listColumns` fetch resolves after this
    // handler itself returns, and only a returned promise reaches
    // `App.drain`'s own wait.
    onToggleExpand: (path: number[]) => {
      if (!isHeaderPath(path)) return options.onToggleExpand(path);
    },
    // Returned (not just called): `main.ts`'s own `_openTableTab` resolves
    // once its table's first page *and* column info have both landed, and
    // the engine's `App.drain` only ever waits on a callback's own
    // returned promise -- dropping it here would leave a caller (a
    // headless test, `tools/parity-shots`'s own TUI dump) racing a render
    // that may still be mid-flight against a real `DbService`.
    onActivate: (path: number[]) => {
      if (!isHeaderPath(path)) return options.onActivateTable(path);
    },
    onContextMenu: (path: number[], position: { x: number; y: number }) => {
      if (!isHeaderPath(path) && path.length === 1) options.onContextMenu(path[0], position);
    },
  });
  const shown = visibleEntries(options.tables, options.filterQuery).length;
  const header = TextDisplay([{ spans: [{ text: "ENTITIES", bold: true }, { text: `  ${shown}` }] }], {
    id: "sidebar:entities",
    size: options.compact ? 16 : 26,
  });
  return Column([filter, header, tree], { padding: options.compact ? undefined : { x: 8, y: 6 }, gap: options.compact ? 0 : 4 });
}

/** The Saved Queries/Run History panels until those features exist -- an honest "nothing here yet" rather than a fake list. */
function renderEmptyPanel(message: string) {
  return Column([Text(` ${message}`)]);
}

module.exports = { renderSidebar, renderEmptyPanel, SIDEBAR_TABLE_CONTEXT_MENU_ITEMS };
