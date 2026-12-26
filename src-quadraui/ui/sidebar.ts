// The left sidebar: a `Tree` of the connected database's tables/views --
// only rendered once the connections screen (ui/connections.ts) has
// handed off to the workspace, so there is always a live session by the
// time this runs. A table's columns load lazily, through
// `DbSession.listColumns`, the first time it expands -- `columnsByTable`
// caches them (and "loading" while the call is in flight) so re-expanding
// doesn't refetch. Activating a table row (Enter, or a double-click) opens
// it as a table tab (main.ts's `_openTableTab`).

import type { ColumnInfo, TableInfo } from "../services/db.ts";
import { SCHEMA_OBJECT_ICONS } from "./icons.ts";

const { SidebarPanel, Tree } = require("@quadraui/node/app");
const { cell } = require("./util.ts");

export type ColumnsByTable = Map<number, ColumnInfo[] | "loading">;

interface SidebarOptions {
  tables: TableInfo[];
  expandedTables: Set<number>;
  columnsByTable: ColumnsByTable;
  onToggleExpand: (path: number[]) => void;
  onActivateTable: (path: number[]) => void;
}

function treeRows(tables: TableInfo[], expandedTables: Set<number>, columnsByTable: ColumnsByTable) {
  const rows: unknown[] = [];
  tables.forEach((table, i) => {
    const expanded = expandedTables.has(i);
    rows.push({
      path: [i],
      text: cell(table.kind === "view" ? `${table.name} (view)` : table.name),
      icon: SCHEMA_OBJECT_ICONS[table.kind],
      indent: 0,
      is_expanded: expanded,
    });
    if (!expanded) return;
    const columns = columnsByTable.get(i);
    if (columns === undefined || columns === "loading") {
      rows.push({ path: [i, 0], text: cell("Loading..."), indent: 1, is_expanded: null });
      return;
    }
    columns.forEach((column, j) => {
      const label = `${column.name} (${column.dataType})${column.primaryKey ? " PK" : ""}`;
      const icon = column.primaryKey ? SCHEMA_OBJECT_ICONS["column-primary-key"] : SCHEMA_OBJECT_ICONS.column;
      rows.push({ path: [i, j], text: cell(label), icon, indent: 1, is_expanded: null });
    });
  });
  return rows;
}

function renderSidebar(options: SidebarOptions) {
  const content = Tree(treeRows(options.tables, options.expandedTables, options.columnsByTable), {
    id: "sidebar:tree",
    onToggleExpand: (path: number[]) => options.onToggleExpand(path),
    onActivate: (path: number[]) => options.onActivateTable(path),
  });
  return SidebarPanel(content, { id: "sidebar" });
}

module.exports = { renderSidebar };
