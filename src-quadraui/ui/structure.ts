// A table's Structure tab, after Beekeeper's `TabTableProperties.vue`: a row
// of pills (Columns, Indexes, Relations, Triggers) over one read-only grid,
// and a footer with a Data button, the row count and size, and Refresh.
//
// Beekeeper's Columns, Indexes and Relations grids are also editors that
// alter the table. This one only shows them.
//
// A view has only the Columns pill, so the pill row is left out, as
// Beekeeper does when there is a single pill.

import type { StructureColumn, StructureIndex, StructureRelation, StructureTrigger, TableStructure } from "../services/db.ts";
import type { StructurePill, StructureTab } from "./types.ts";

const { getCurrentCtx } = require("@quadraui/node");
const { Button, Column, Row, Table, Text, TextDisplay, ToolbarStrip } = require("@quadraui/node/app");
const { cell } = require("./util.ts");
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

function columnsGrid(columns: StructureColumn[]): Grid {
  return {
    titles: ["Name", "Type", "Nullable", "Default Value", "Extra", "Comment", "Primary"],
    rows: columns.map((c) => [c.name, c.dataType, check(c.nullable), defaultText(c.defaultValue), text(c.extra), text(c.comment), check(c.primaryKey)]),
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

function pillGrid(structure: TableStructure, pill: StructurePill): Grid {
  if (pill === "indexes") return indexesGrid(structure.indexes);
  if (pill === "relations") return relationsGrid(structure.relations);
  if (pill === "triggers") return triggersGrid(structure.triggers);
  return columnsGrid(structure.columns);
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

function renderGrid(tab: StructureTab, structure: TableStructure) {
  const grid = pillGrid(structure, tab.activePill);
  const widths = structureWidths(grid);
  const compact = getCurrentCtx()?.cellGrid() ?? true;
  const table = Table(
    grid.titles.map((title, i) => ({ title, width: widths[i] })),
    grid.rows.map((row) => ({ cells: row.map(cell) })),
    {
      // One widget per pill, so each keeps its own scroll position.
      id: `${tab.id}:grid:${tab.activePill}`,
      size: "EqualShare",
      bordered: false,
      striped: true,
      rowHeight: compact ? RESULT_ROW_HEIGHT_PX : STRUCTURE_ROW_HEIGHT_PX,
      cellPaddingX: resultCellPaddingX(),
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
  return Row(
    [
      Button(dataLabel, { id: `${tab.id}:footer:data`, size: buttonWidth(dataLabel), variant: "Ghost", tooltip: "View Data", onClick: () => handlers.onOpenData() }),
      // A leading space: the terminal layout has no gap after the button.
      Text(` ${facts.join("   ")}`, { size: "content", valign: "Center" }),
      Text("", { size: "EqualShare" }),
      Button("Refresh", { id: `${tab.id}:footer:refresh`, size: buttonWidth("Refresh"), variant: "Secondary", onClick: () => handlers.onRefresh() }),
    ],
    { size: filterRowHeight() + (compact ? 0 : 12), gap: filterGap(), padding: compact ? undefined : { x: 8, y: 6 } },
  );
}

function renderStructureTabContent(tab: StructureTab, handlers: StructureTabHandlers) {
  let body;
  if (tab.error) {
    body = TextDisplay([{ spans: [{ text: ` ${tab.error}`, fg: null, bg: null }], decoration: "Error" }], { size: "EqualShare" });
  } else if (!tab.structure) {
    body = Text(" Loading...", { size: "EqualShare" });
  } else {
    body = renderGrid(tab, tab.structure);
  }
  const header = tab.entityKind === "table" ? [renderPills(tab, handlers)] : [];
  return Column([...header, body, renderFooter(tab, handlers)], { size: "EqualShare" });
}

/** A Structure tab for `tableName`, before its structure loads. */
function createStructureTab(id: string, tableName: string, schema: string | null, entityKind: "table" | "view"): StructureTab {
  return { kind: "structure", id, title: tableName, tableName, schema, entityKind, structure: null, error: null, activePill: "columns" };
}

module.exports = { createStructureTab, renderStructureTabContent, STRUCTURE_PILLS };
