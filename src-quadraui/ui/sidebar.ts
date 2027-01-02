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
// table's column list, `main.ts`'s own `_refreshTableColumns`), and Pin or
// Unpin. The menu item ids are fixed strings, not per-row -- `main.ts`'s own
// `_onSidebarContextMenu` stashes which table they apply to in
// `_contextMenuTarget` before opening the overlay, since only one
// `ContextMenuItemActivated` reply ever arrives and it carries just the
// picked item's id, never which row's menu it came from.

import type { ColumnInfo, TableInfo } from "../services/db.ts";
import type { HiddenEntity } from "../services/hidden-store.ts";
import type { Pin } from "../services/pin-store.ts";
import { SCHEMA_OBJECT_ICONS } from "./icons.ts";

const { Button, Column, Row, TextDisplay, TextField, Tree } = require("@quadraui/node/app");
const { buttonWidth } = require("./grid.ts");
const { cell, HEADING_PT } = require("./util.ts");
const { pinMatches } = require("../services/pin-store.ts");
const { hiddenMatches } = require("../services/hidden-store.ts");

export type ColumnsByTable = Map<number, ColumnInfo[] | "loading">;

// A `TreeRow.path` element crosses the wire as a `u16` -- comfortably
// past any real table count, but nowhere near `u16::MAX` (65535).
const HEADER_PATH_BASE = 60_000;

/**
 * The sidebar table row's own context menu -- fixed ids (never per-row; see
 * this file's own top doc), `main.ts`'s own `_onSidebarContextMenu`/
 * `_onSidebarContextPick`. Beekeeper pins from a pin button on the row
 * itself; a quadraui `Tree` row has no buttons of its own, so Pin and Unpin
 * are menu items here. Beekeeper warns when Truncate or Duplicate is picked
 * on a view; here they're dimmed instead. Rename is dimmed where the driver
 * can't rename the element (a SQLite view). "Import from File" isn't here:
 * it's a paid feature.
 */
function sidebarTableMenuItems(pinned: boolean, options: { isTable: boolean; canRename: boolean }) {
  return [
    { id: "sidebar-ctx:open", label: cell("View Data") },
    { id: "sidebar-ctx:structure", label: cell("View Structure") },
    { id: "sidebar-ctx:export", label: cell("Export To File") },
    { id: null, label: cell("") },
    { id: "sidebar-ctx:copy-name", label: cell("Copy Name") },
    pinned ? { id: "sidebar-ctx:unpin", label: cell("Unpin") } : { id: "sidebar-ctx:pin", label: cell("Pin") },
    { id: "sidebar-ctx:hide", label: cell("Hide") },
    { id: null, label: cell("") },
    { id: "sidebar-ctx:sql-create", label: cell("SQL: Create") },
    { id: "sidebar-ctx:select-top", label: cell("SQL: Select Top") },
    { id: "sidebar-ctx:rename", label: cell("Rename"), disabled: !options.canRename },
    { id: "sidebar-ctx:drop", label: cell("Drop") },
    { id: "sidebar-ctx:truncate", label: cell("Truncate"), disabled: !options.isTable },
    { id: "sidebar-ctx:duplicate", label: cell("Duplicate"), disabled: !options.isTable },
    { id: null, label: cell("") },
    { id: "sidebar-ctx:refresh", label: cell("Refresh") },
  ];
}

interface SidebarOptions {
  tables: TableInfo[];
  expandedTables: Set<number>;
  /** The Pinned list's own expanded rows, by table index: a table expands separately in each list, as in Beekeeper. */
  expandedPins: Set<number>;
  columnsByTable: ColumnsByTable;
  /** The open database's pins, in position order. */
  pins: Pin[];
  /** The open database's hidden entities: left out of the Entities list, counted under it. */
  hidden: HiddenEntity[];
  /** Opens the Hidden Entities dialog. */
  onViewHidden: () => void;
  /** Opens a New Table tab. */
  onNewTable: () => void;
  filterQuery: string;
  onFilterChange: (value: string) => void;
  onToggleExpand: (path: number[]) => Promise<void> | void;
  onTogglePinExpand: (path: number[]) => Promise<void> | void;
  onActivateTable: (path: number[]) => Promise<void> | void;
  onContextMenu: (index: number, position: { x: number; y: number }) => void;
  /** A terminal (cell grid): every height is a whole row. */
  compact: boolean;
}

/** A column's data type, painted right-aligned and muted after its name, as Beekeeper's entity list does. */
const COLUMN_TYPE_FG = { r: 128, g: 128, b: 128, a: 255 };
const TRANSPARENT = { r: 0, g: 0, b: 0, a: 0 };
/**
 * The mark on a pinned table's row in the Entities list. Beekeeper shows a
 * pin icon there; quadraui's bundled codicons have none, so it's a muted
 * word, or a dot on a terminal, where the sidebar is too narrow to spare a
 * word beside the table's name.
 */
function pinnedBadge(compact: boolean) {
  return { text: compact ? "\u25cf" : "pinned", fg: COLUMN_TYPE_FG, bg: TRANSPARENT };
}
/** The most rows the Pinned list shows before it scrolls. */
const PINNED_MAX_ROWS = 8;
/** A `Tree` row's height: one cell on a terminal, `TreeStyle::row_height`'s 22 px default elsewhere. */
const TREE_ROW_PX = 22;

interface TableEntry {
  table: TableInfo;
  /** This table's index into the caller's own, unfiltered `tables` array -- what `expandedTables`/`columnsByTable`/every callback here is keyed on. */
  index: number;
}

/** `tables` without the `hidden` ones, filtered to those whose name contains `filterQuery` (case-insensitive), each still carrying its original index. */
function visibleEntries(tables: TableInfo[], filterQuery: string, hidden: HiddenEntity[]): TableEntry[] {
  const query = filterQuery.trim().toLowerCase();
  return tables
    .map((table, index) => ({ table, index }))
    .filter(({ table }) => !hidden.some((h) => hiddenMatches(h, table)))
    .filter(({ table }) => query === "" || table.name.toLowerCase().includes(query));
}

/** How many of `hidden` name a table in `tables`: the count Beekeeper shows under the list. */
function hiddenCount(tables: TableInfo[], hidden: HiddenEntity[]): number {
  return tables.filter((table) => hidden.some((h) => hiddenMatches(h, table))).length;
}

/** `pins` resolved to the tables they name, in pin order; a pin whose table is gone is left out, as Beekeeper's `orderedPins` does. */
function pinnedEntries(tables: TableInfo[], pins: Pin[]): TableEntry[] {
  const entries: TableEntry[] = [];
  for (const pin of pins) {
    const index = tables.findIndex((t) => pinMatches(pin, t));
    if (index !== -1) entries.push({ table: tables[index], index });
  }
  return entries;
}

/** Whether `table` has a pin in `pins`. */
function isPinned(pins: Pin[], table: TableInfo): boolean {
  return pins.some((p) => pinMatches(p, table));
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

/** One table's row, then its columns while it is expanded. */
function tableRows(rows: unknown[], entry: TableEntry, indent: number, expanded: boolean, columnsByTable: ColumnsByTable, badge: unknown) {
  const { table, index } = entry;
  rows.push({
    path: [index],
    text: cell(table.name),
    icon: SCHEMA_OBJECT_ICONS[table.kind],
    indent,
    is_expanded: expanded,
    badge,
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
}

function treeRows(options: SidebarOptions) {
  const groups = groupBySchema(visibleEntries(options.tables, options.filterQuery, options.hidden));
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
    entries.forEach((entry) => {
      const badge = isPinned(options.pins, entry.table) ? pinnedBadge(options.compact) : null;
      tableRows(rows, entry, indent, options.expandedTables.has(entry.index), options.columnsByTable, badge);
    });
  });
  return rows;
}

/** The Pinned list's rows: every pinned table, flat and unfiltered, as Beekeeper's Pinned list is. */
function pinnedRows(options: SidebarOptions) {
  const rows: unknown[] = [];
  for (const entry of pinnedEntries(options.tables, options.pins)) {
    tableRows(rows, entry, 0, options.expandedPins.has(entry.index), options.columnsByTable, null);
  }
  return rows;
}

/** A schema-header row's own `path[0]` -- see this file's own top doc. */
function isHeaderPath(path: number[]): boolean {
  return path[0] >= HEADER_PATH_BASE;
}

/** A list heading: its title in bold, then its count, as Beekeeper's `list-heading` with its badge. */
function listHeading(id: string, title: string, count: number, compact: boolean, size?: number | string) {
  return TextDisplay([{ spans: [{ text: title, bold: true }, { text: `  ${count}` }] }], {
    id,
    size: size ?? (compact ? 16 : 26),
    style: compact ? undefined : { font_size: HEADING_PT.section },
  });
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
  // Each handler's call is returned, not just made: `_toggleTable`'s lazy
  // `listColumns` fetch and `_openTableTab` resolve after the handler
  // itself returns, and the engine's `App.drain` only ever waits on a
  // callback's own returned promise -- dropping it would leave a caller (a
  // headless test, `tools/parity-shots`'s own TUI dump) racing a render
  // that may still be mid-flight against a real `DbService`.
  const tree = Tree(treeRows(options), {
    id: "sidebar:tree",
    size: "1fr",
    onToggleExpand: (path: number[]) => {
      if (!isHeaderPath(path)) return options.onToggleExpand(path);
    },
    onActivate: (path: number[]) => {
      if (!isHeaderPath(path)) return options.onActivateTable(path);
    },
    onContextMenu: (path: number[], position: { x: number; y: number }) => {
      if (!isHeaderPath(path) && path.length === 1) options.onContextMenu(path[0], position);
    },
  });
  const shown = visibleEntries(options.tables, options.filterQuery, options.hidden).length;
  // Beekeeper's "+" menu sits in this header; here it is the one entry the menu holds that works, New Table.
  const entities = Row(
    [
      listHeading("sidebar:entities", "ENTITIES", shown, options.compact, "1fr"),
      // "New" on a terminal, where a lone "+" would read the same as the Structure tab's.
      Button(options.compact ? "New" : "+", {
        id: "sidebar:new-table",
        size: buttonWidth(options.compact ? "New" : "+"),
        variant: "Ghost",
        tooltip: "New Table",
        onClick: () => options.onNewTable(),
      }),
    ],
    { size: options.compact ? 16 : 26 },
  );
  const children: unknown[] = [filter];

  const pinned = pinnedRows(options);
  if (pinned.length > 0) {
    const rowHeight = options.compact ? 16 : TREE_ROW_PX;
    const pinCount = pinnedEntries(options.tables, options.pins).length;
    children.push(
      listHeading("sidebar:pinned-heading", "PINNED", pinCount, options.compact),
      Tree(pinned, {
        id: "sidebar:pinned",
        size: Math.min(pinned.length, PINNED_MAX_ROWS) * rowHeight,
        onToggleExpand: (path: number[]) => options.onTogglePinExpand(path),
        onActivate: (path: number[]) => options.onActivateTable(path),
        onContextMenu: (path: number[], position: { x: number; y: number }) => {
          if (path.length === 1) options.onContextMenu(path[0], position);
        },
      }),
    );
  }
  children.push(entities, tree);
  // Beekeeper's "N hidden. View hidden." line, under the list, off while
  // filtering. The terminal sidebar is too narrow for the second half of it,
  // so that's the tooltip.
  const hiddenTotal = hiddenCount(options.tables, options.hidden);
  if (hiddenTotal > 0 && options.filterQuery === "") {
    children.push(
      Button(`${hiddenTotal} hidden`, {
        id: "sidebar:hidden",
        size: options.compact ? 16 : 26,
        variant: "Ghost",
        tooltip: "View hidden",
        onClick: () => options.onViewHidden(),
      }),
    );
  }
  return Column(children, { padding: options.compact ? undefined : { x: 8, y: 6 }, gap: options.compact ? 0 : 4 });
}

module.exports = { renderSidebar, sidebarTableMenuItems };
