// The left sidebar: the M1 connect field before a connection, a `Tree` of
// the connected database's tables/views after one. A table's columns load
// lazily, through `DbSession.listColumns`, the first time it expands --
// `columnsByTable` caches them (and "loading" while the call is in
// flight) so re-expanding doesn't refetch. Activating a table row (Enter,
// or a double-click) opens it as a table tab (main.ts's `_openTableTab`).

import type { ColumnInfo, TableInfo } from "../services/db.ts";

const { Button, Column, SidebarPanel, Tree, TextField } = require("@quadraui/node/app");
const { cell } = require("./util.ts");

export type ColumnsByTable = Map<number, ColumnInfo[] | "loading">;

interface SidebarOptions {
  connected: boolean;
  dbPath: string;
  onPathChange: (value: string) => void;
  onConnect: () => void;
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
      rows.push({ path: [i, j], text: cell(label), indent: 1, is_expanded: null });
    });
  });
  return rows;
}

function renderSidebar(options: SidebarOptions) {
  const content = options.connected
    ? Tree(treeRows(options.tables, options.expandedTables, options.columnsByTable), {
        id: "sidebar:tree",
        onToggleExpand: (path: number[]) => options.onToggleExpand(path),
        onActivate: (path: number[]) => options.onActivateTable(path),
      })
    : Column([
        TextField(options.dbPath, {
          id: "db:path",
          placeholder: "/path/to/database.sqlite",
          onChange: options.onPathChange,
          onSubmit: options.onConnect,
        }),
        Button("Connect", { id: "db:connect", onClick: options.onConnect }),
      ]);
  return SidebarPanel(content, { id: "sidebar" });
}

module.exports = { renderSidebar };
