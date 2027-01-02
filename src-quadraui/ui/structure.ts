// A table's Structure tab, after Beekeeper's `TabTableProperties.vue`: a row
// of pills (Columns, Indexes, Relations, Triggers) over one read-only grid,
// and a footer with a Data button, the row count and size, and Refresh.
//
// Beekeeper's Columns, Indexes and Relations grids are also editors that
// alter the table. Only the Columns grid is one here (`ui/structure-edits.ts`):
// its cells are edited in place, "+" adds a column, the row menu removes one,
// and the footer's Reset, Apply and Copy SQL finish or drop the changes.
//
// A view has only the Columns pill, so the pill row is left out, as
// Beekeeper does when there is a single pill.

import type { CellEditState } from "@quadraui/node/wire";
import type { StructureIndex, StructureRelation, StructureTrigger, TableStructure } from "../services/db.ts";
import type { AppColors } from "./themes.generated.ts";
import type { StructureRow } from "./structure-edits.ts";
import type { StructurePill, StructureTab } from "./types.ts";

const { getCurrentCtx } = require("@quadraui/node");
const { Button, Column, Row, Table, Text, TextDisplay, ToolbarStrip } = require("@quadraui/node/app");
const { cell, hexColor } = require("./util.ts");
const { emptyPendingStructure, structureCanAdd, structurePendingCount, structureRows } = require("./structure-edits.ts");
const { buttonWidth, contentWidths, filterGap, filterRowHeight, RESULT_ROW_HEIGHT_PX, resultCellPaddingX } = require("./grid.ts");

/** The pills, in Beekeeper's order, with its labels. */
const STRUCTURE_PILLS: { id: StructurePill; label: string }[] = [
  { id: "columns", label: "Columns" },
  { id: "indexes", label: "Indexes" },
  { id: "relations", label: "Relations" },
  { id: "triggers", label: "Triggers" },
];

/** A boolean cell, the way Beekeeper's checkbox formatter reads at a glance: a tick for true, blank for false. */
function check(value: boolean): string {
  return value ? "\u2713" : "";
}

function text(value: string | null): string {
  return value ?? "";
}

/** A column default as Beekeeper's grid shows it: `(NULL)` when there is none. */
function defaultText(value: string | null): string {
  return value ?? "(NULL)";
}

interface Grid {
  titles: string[];
  rows: string[][];
}

function columnsGrid(rows: StructureRow[]): Grid {
  return {
    titles: ["Name", "Type", "Nullable", "Default Value", "Extra", "Comment", "Primary"],
    rows: rows.map((c) => [c.name, c.dataType, check(c.nullable), defaultText(c.defaultValue), text(c.extra), text(c.comment), check(c.primaryKey)]),
  };
}

function indexesGrid(indexes: StructureIndex[]): Grid {
  return {
    titles: ["Name", "Unique", "Primary", "Columns"],
    rows: indexes.map((i) => [i.name, check(i.unique), check(i.primary), i.columns]),
  };
}

/** The FK Schema column only when some relation has one: SQLite has no schemas. */
function relationsGrid(relations: StructureRelation[]): Grid {
  const withSchema = relations.some((r) => r.fkSchema !== null);
  return {
    titles: ["Name", "Column", ...(withSchema ? ["FK Schema"] : []), "FK Table", "FK Column", "On Update", "On Delete"],
    rows: relations.map((r) => [
      r.name,
      r.column,
      ...(withSchema ? [text(r.fkSchema)] : []),
      r.fkTable,
      r.fkColumn,
      text(r.onUpdate),
      text(r.onDelete),
    ]),
  };
}

/** SQLite reports a trigger as its `CREATE TRIGGER` statement; other drivers report its parts. Beekeeper shows whichever it has. */
function triggersGrid(triggers: StructureTrigger[]): Grid {
  if (triggers.some((t) => t.sql !== null)) {
    return { titles: ["Name", "SQL"], rows: triggers.map((t) => [t.name, oneLine(text(t.sql))]) };
  }
  return {
    titles: ["Name", "Timing", "Manipulation", "Action", "Condition"],
    rows: triggers.map((t) => [t.name, text(t.timing), text(t.manipulation), text(t.action), text(t.condition)]),
  };
}

/** A multi-line SQL statement on one grid row, its whitespace runs collapsed. */
function oneLine(sql: string): string {
  return sql.replace(/\s+/g, " ").trim();
}

function pillGrid(tab: StructureTab, structure: TableStructure, pill: StructurePill): Grid {
  if (pill === "indexes") return indexesGrid(structure.indexes);
  if (pill === "relations") return relationsGrid(structure.relations);
  if (pill === "triggers") return triggersGrid(structure.triggers);
  return columnsGrid(structureRows(tab));
}

/** Bytes as Beekeeper's footer shows them: the largest unit that keeps the number at or above 1. */
function humanSize(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
}

interface StructureTabHandlers {
  onPillSelect: (pill: StructurePill) => void;
  onOpenData: () => Promise<void> | void;
  onRefresh: () => Promise<void> | void;
  /** The Columns grid's row selection moved. */
  onSelect: (row: number) => void;
  /** F2 on a cell. */
  onEditRequest: (row: number, col: number) => void;
  /** A double-click began an inline edit of a cell, seeded with its painted text. */
  onEditStart: (row: number, col: number, edit: CellEditState) => void;
  onEditChange: (edit: CellEditState) => void;
  /** Enter or Tab confirmed the inline edit. */
  onEditCommit: (row: number, col: number, text: string) => void;
  /** Escape dropped the inline edit. */
  onEditCancel: () => void;
  /** A right-click on a row of the Columns grid. */
  onContextMenu: (row: number, position: { x: number; y: number }) => void;
  onAdd: () => void;
  onApply: () => Promise<void> | void;
  onReset: () => void;
  onCopySql: () => Promise<void> | void;
}

function renderPills(tab: StructureTab, handlers: StructureTabHandlers) {
  const compact = getCurrentCtx()?.cellGrid() ?? true;
  // Centred, as Beekeeper's pills are.
  return Row(
    [
      Text("", { size: "1fr" }),
      ToolbarStrip(
        [
          {
            Group: {
              id: `${tab.id}:pills`,
              exclusive: true,
              items: STRUCTURE_PILLS.map((p) => ({ Action: { id: `${tab.id}:pill:${p.id}`, label: p.label, is_active: p.id === tab.activePill } })),
            },
          },
        ],
        {
          id: `${tab.id}:pill-strip`,
          size: "content",
          valign: "Center",
          onGroupSelect: (_group: string, id: string) => {
            const pill = STRUCTURE_PILLS.find((p) => id === `${tab.id}:pill:${p.id}`);
            if (pill) handlers.onPillSelect(pill.id);
          },
        },
      ),
      Text("", { size: "1fr" }),
    ],
    { size: filterRowHeight() + (compact ? 0 : 12), padding: compact ? undefined : { x: 8, y: 6 } },
  );
}

/** Beekeeper's structure grids have taller rows than its data grids. */
const STRUCTURE_ROW_HEIGHT_PX = 41;

/**
 * Column widths for a structure grid. On the desktop the columns fill the
 * pane, as Beekeeper's do, each taking a share in proportion to its content.
 * On a terminal they stay fitted to their content, since a shrunk column
 * would cut its text.
 */
function structureWidths(grid: Grid): unknown[] {
  const fitted = contentWidths(grid.titles, grid.rows) as ({ Native: number } | unknown)[];
  if (getCurrentCtx()?.cellGrid() ?? true) return fitted;
  return fitted.map((w) => (w && typeof w === "object" && "Native" in w ? { Flex: (w as { Native: number }).Native } : w));
}

type GridCells = { cells: { spans: { bg: unknown }[] }[]; decoration?: string };

/**
 * The Columns grid's rows with their pending changes painted on: a cell
 * edited gets the edited-cell background, a new column's row the added-row
 * one, and a column marked for removal the deleted-row one and is dimmed
 * (which `Table` does paint, unlike a cell background on some backends).
 */
function columnRows(tab: StructureTab, grid: Grid, colors: AppColors): GridCells[] {
  const rows = structureRows(tab);
  return grid.rows.map((cells, i) => {
    const out: GridCells = { cells: cells.map(cell) };
    const at = rows[i];
    const tint = (col: number | null, bg: string) => {
      for (const [c, spanned] of out.cells.entries()) {
        if (col !== null && c !== col) continue;
        for (const span of spanned.spans) span.bg = hexColor(bg);
      }
    };
    if (!at) return out;
    if (at.kind === "add") tint(null, colors.table_row_added_bg);
    else if (at.dropped) {
      tint(null, colors.table_row_deleted_bg);
      out.decoration = "Muted";
    } else at.edited.forEach((field) => tint(["name", "dataType", "nullable", "defaultValue"].indexOf(field), colors.table_cell_edited_bg));
    return out;
  });
}

function renderGrid(tab: StructureTab, structure: TableStructure, handlers: StructureTabHandlers, colors: AppColors) {
  const grid = pillGrid(tab, structure, tab.activePill);
  const widths = structureWidths(grid);
  const compact = getCurrentCtx()?.cellGrid() ?? true;
  const columns = tab.activePill === "columns";
  const table = Table(
    grid.titles.map((title, i) => ({ title, width: widths[i] })),
    columns ? columnRows(tab, grid, colors) : grid.rows.map((row) => ({ cells: row.map(cell) })),
    {
      // One widget per pill, so each keeps its own scroll position.
      id: `${tab.id}:grid:${tab.activePill}`,
      size: "EqualShare",
      bordered: false,
      striped: true,
      rowHeight: compact ? RESULT_ROW_HEIGHT_PX : STRUCTURE_ROW_HEIGHT_PX,
      cellPaddingX: resultCellPaddingX(),
      // The Columns grid is the one that edits. The inline edit is the host's to keep: the grid paints one only while `editing` is set.
      ...(columns
        ? {
            selected: tab.selectedRow ?? undefined,
            onSelect: handlers.onSelect,
            editing: tab.editing?.edit ?? null,
            onEditRequest: handlers.onEditRequest,
            onEditStart: handlers.onEditStart,
            onEditChange: (_row: number, _col: number, edit: CellEditState) => handlers.onEditChange(edit),
            onEditCommit: handlers.onEditCommit,
            onEditCancel: handlers.onEditCancel,
            onContextMenu: (row: number, position: { x: number; y: number }) => handlers.onContextMenu(row, position),
          }
        : {}),
    },
  );
  // Beekeeper sets its grid in from the pane's edges on the desktop.
  return compact ? table : Column([table], { size: "EqualShare", padding: { x: 20, y: 8 } });
}

function renderFooter(tab: StructureTab, handlers: StructureTabHandlers) {
  const compact = getCurrentCtx()?.cellGrid() ?? true;
  const structure = tab.structure;
  const facts: string[] = [];
  if (structure?.rowCount != null) facts.push(`${structure.rowCount} rows`);
  if (structure?.sizeBytes != null) facts.push(humanSize(structure.sizeBytes));
  const dataLabel = "Data \u2197";
  const count = structurePendingCount(tab.pending);
  const apply = `Apply (${count})`;
  return Row(
    [
      Button(dataLabel, { id: `${tab.id}:footer:data`, size: buttonWidth(dataLabel), variant: "Ghost", tooltip: "View Data", onClick: () => handlers.onOpenData() }),
      // A leading space: the terminal layout has no gap after the button.
      Text(` ${facts.join("   ")}`, { size: "content", valign: "Center" }),
      Text("", { size: "EqualShare" }),
      ...(count > 0
        ? [
            Button("Reset", { id: `${tab.id}:footer:reset`, size: buttonWidth("Reset"), variant: "Ghost", tooltip: "Discard pending changes", onClick: () => handlers.onReset() }),
            Button("Copy SQL", { id: `${tab.id}:footer:sql`, size: buttonWidth("Copy SQL"), variant: "Secondary", tooltip: "Open the SQL in a query tab", onClick: () => handlers.onCopySql() }),
            Button(apply, { id: `${tab.id}:footer:apply`, size: buttonWidth(apply), variant: "Primary", tooltip: "Apply changes (Ctrl+S)", onClick: () => handlers.onApply() }),
          ]
        : []),
      Button(compact ? "\u21bb" : "Refresh", { id: `${tab.id}:footer:refresh`, size: buttonWidth(compact ? "\u21bb" : "Refresh"), variant: "Secondary", tooltip: "Refresh", onClick: () => handlers.onRefresh() }),
      ...(tab.entityKind === "table"
        ? [
            Button("+", {
              id: `${tab.id}:footer:add-column`,
              size: buttonWidth("+"),
              variant: "Ghost",
              disabled: !structureCanAdd(tab) || tab.activePill !== "columns",
              tooltip: "Add column",
              onClick: () => handlers.onAdd(),
            }),
          ]
        : []),
    ],
    { size: filterRowHeight() + (compact ? 0 : 12), gap: filterGap(), padding: compact ? undefined : { x: 8, y: 6 } },
  );
}

function renderStructureTabContent(tab: StructureTab, handlers: StructureTabHandlers, colors: AppColors) {
  let body;
  if (tab.error) {
    body = TextDisplay([{ spans: [{ text: ` ${tab.error}`, fg: null, bg: null }], decoration: "Error" }], { size: "EqualShare" });
  } else if (!tab.structure) {
    body = Text(" Loading...", { size: "EqualShare" });
  } else {
    body = renderGrid(tab, tab.structure, handlers, colors);
  }
  const header = tab.entityKind === "table" ? [renderPills(tab, handlers)] : [];
  // A failed Apply or Copy to SQL: the driver's message, between the grid and the footer.
  const failure = tab.applyError
    ? [TextDisplay([{ spans: [{ text: ` ${tab.applyError}`, fg: null, bg: null }], decoration: "Error" }], { id: `${tab.id}:apply-error`, size: "content" })]
    : [];
  return Column([...header, body, ...failure, renderFooter(tab, handlers)], { size: "EqualShare" });
}

/** A Structure tab for `tableName`, before its structure loads. */
function createStructureTab(id: string, tableName: string, schema: string | null, entityKind: "table" | "view"): StructureTab {
  return {
    kind: "structure",
    id,
    title: tableName,
    tableName,
    schema,
    entityKind,
    structure: null,
    error: null,
    activePill: "columns",
    pending: emptyPendingStructure(),
    selectedRow: null,
    editing: null,
    applyError: null,
  };
}

module.exports = { createStructureTab, renderStructureTabContent, STRUCTURE_PILLS };
