// The widgets of a New Table tab (`ui/new-table.ts` has the model): the name
// (and schema) fields, a "Columns" heading with Beekeeper's "+", the grid,
// and the footer's Copy to SQL and Create Table.

import type { CellEditState } from "@quadraui/node/wire";
import type { NewTableTab } from "./types.ts";

const { getCurrentCtx } = require("@quadraui/node");
const { Button, Column, Row, Table, Text, TextDisplay, TextField } = require("@quadraui/node/app");
const { cell } = require("./util.ts");
const { newTableRows, newTableTitles } = require("./new-table.ts");
const { STRUCTURE_ROW_HEIGHT_PX, structureWidths } = require("./structure.ts");
const { buttonWidth, filterGap, filterRowHeight, RESULT_ROW_HEIGHT_PX, resultCellPaddingX } = require("./grid.ts");

interface NewTableHandlers {
  onName: (value: string) => void;
  onSchema: (value: string) => void;
  onSelect: (row: number) => void;
  onEditRequest: (row: number, col: number) => void;
  onEditStart: (row: number, col: number, edit: CellEditState) => void;
  onEditChange: (edit: CellEditState) => void;
  onEditCommit: (row: number, col: number, text: string) => void;
  onEditCancel: () => void;
  onContextMenu: (row: number, position: { x: number; y: number }) => void;
  onAdd: () => void;
  onCreate: () => Promise<void> | void;
  onCopySql: () => Promise<void> | void;
}

function renderHeader(tab: NewTableTab, handlers: NewTableHandlers) {
  const compact = getCurrentCtx()?.cellGrid() ?? true;
  const schema = tab.defaults?.defaultSchema != null;
  const label = (text: string) => Text(` ${text} `, { size: "content", valign: "Center" });
  return Row(
    [
      ...(schema
        ? [
            label("Schema"),
            TextField(tab.schema, { id: `${tab.id}:schema`, size: "1fr", placeholder: tab.defaults?.defaultSchema ?? "", onChange: (v: string) => handlers.onSchema(v) }),
          ]
        : []),
      label("Table Name"),
      TextField(tab.name, { id: `${tab.id}:name`, size: "1fr", placeholder: "untitled_table", onChange: (v: string) => handlers.onName(v) }),
    ],
    { size: filterRowHeight() + (compact ? 0 : 12), gap: filterGap(), padding: compact ? undefined : { x: 8, y: 6 } },
  );
}

function renderColumnsHeading(tab: NewTableTab, handlers: NewTableHandlers) {
  const compact = getCurrentCtx()?.cellGrid() ?? true;
  return Row(
    [
      TextDisplay([{ spans: [{ text: " Columns", bold: true }] }], { id: `${tab.id}:heading`, size: "1fr" }),
      Button("+", { id: `${tab.id}:add-column`, size: buttonWidth("+"), variant: "Ghost", disabled: !tab.defaults, tooltip: "Add column", onClick: () => handlers.onAdd() }),
    ],
    { size: filterRowHeight() + (compact ? 0 : 8), gap: filterGap(), padding: compact ? undefined : { x: 8, y: 4 } },
  );
}

function renderGrid(tab: NewTableTab, handlers: NewTableHandlers) {
  const compact = getCurrentCtx()?.cellGrid() ?? true;
  const titles = newTableTitles(tab);
  const rows = newTableRows(tab);
  const widths = structureWidths({ titles, rows });
  const table = Table(
    titles.map((title: string, i: number) => ({ title, width: widths[i] })),
    rows.map((row: string[]) => ({ cells: row.map(cell) })),
    {
      id: `${tab.id}:grid`,
      size: "EqualShare",
      bordered: false,
      striped: true,
      rowHeight: compact ? RESULT_ROW_HEIGHT_PX : STRUCTURE_ROW_HEIGHT_PX,
      cellPaddingX: resultCellPaddingX(),
      selected: tab.selectedRow ?? undefined,
      onSelect: handlers.onSelect,
      editing: tab.editing?.edit ?? null,
      onEditRequest: handlers.onEditRequest,
      onEditStart: handlers.onEditStart,
      onEditChange: (_row: number, _col: number, edit: CellEditState) => handlers.onEditChange(edit),
      onEditCommit: handlers.onEditCommit,
      onEditCancel: handlers.onEditCancel,
      onContextMenu: (row: number, position: { x: number; y: number }) => handlers.onContextMenu(row, position),
    },
  );
  return compact ? table : Column([table], { size: "EqualShare", padding: { x: 20, y: 8 } });
}

function renderFooter(tab: NewTableTab, handlers: NewTableHandlers) {
  const compact = getCurrentCtx()?.cellGrid() ?? true;
  return Row(
    [
      Text("", { size: "EqualShare" }),
      Button("Copy to SQL", { id: `${tab.id}:sql`, size: buttonWidth("Copy to SQL"), variant: "Secondary", disabled: !tab.defaults, tooltip: "Open the SQL in a query tab", onClick: () => handlers.onCopySql() }),
      Button("Create Table", {
        id: `${tab.id}:create`,
        size: buttonWidth("Create Table"),
        variant: "Primary",
        disabled: !tab.defaults || tab.creating,
        tooltip: "Create the table (Ctrl+S)",
        onClick: () => handlers.onCreate(),
      }),
    ],
    { size: filterRowHeight() + (compact ? 0 : 12), gap: filterGap(), padding: compact ? undefined : { x: 8, y: 6 } },
  );
}

function renderNewTableTabContent(tab: NewTableTab, handlers: NewTableHandlers) {
  const failure = tab.error
    ? [TextDisplay([{ spans: [{ text: ` ${tab.error}`, fg: null, bg: null }], decoration: "Error" }], { id: `${tab.id}:error`, size: "content" })]
    : [];
  const body = tab.defaults ? renderGrid(tab, handlers) : Text(" Loading...", { size: "EqualShare" });
  return Column([renderHeader(tab, handlers), renderColumnsHeading(tab, handlers), body, ...failure, renderFooter(tab, handlers)], { size: "EqualShare" });
}

module.exports = { renderNewTableTabContent };
