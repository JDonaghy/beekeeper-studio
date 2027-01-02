// A Structure tab's pending column changes, as Beekeeper's `TableSchema.vue`
// keeps them: cells edited, rows added, rows marked for removal, nothing
// written until Apply sends them all at once, and Reset drops them.
//
// An existing column is kept by its name as the table has it now, so an edit
// survives a rename of the same column, and new columns sit after the table's
// own, as Beekeeper adds them. The grid's rows are in that display order: the
// table's columns, then the additions.
//
// What can be edited follows the driver (`TableStructure.alter`): the Name
// cell needs rename, Type, Nullable and Default need alter, "+" needs add and
// a column's removal needs drop. A view's columns never can. A new column can
// be edited in every cell whatever the driver, as in Beekeeper. The Extra,
// Comment and Primary cells are read-only.

import type { AlterTableRequest, ColumnEdit, NewColumn, StructureColumn } from "../services/db.ts";
import type { StructureTab } from "./types.ts";

/** The fields of a column a cell edit changes; the grid's first four columns, in order. */
export type EditableField = "name" | "dataType" | "nullable" | "defaultValue";
export const EDITABLE_FIELDS: EditableField[] = ["name", "dataType", "nullable", "defaultValue"];

export interface PendingStructure {
  /** Edits to existing columns, keyed by the column's current name. */
  edits: Record<string, Partial<Pick<ColumnEdit, EditableField>>>;
  adds: NewColumn[];
  /** Existing columns marked for removal, by name. */
  drops: string[];
}

function emptyPendingStructure(): PendingStructure {
  return { edits: {}, adds: [], drops: [] };
}

/** One row of the grid: what it shows, and what about it is pending. */
export interface StructureRow {
  kind: "column" | "add";
  /** The column's current name for an existing one; the index into `adds` for a new one. */
  key: string;
  name: string;
  dataType: string;
  nullable: boolean;
  defaultValue: string | null;
  extra: string | null;
  comment: string | null;
  primaryKey: boolean;
  dropped: boolean;
  /** The fields whose value differs from the table's. */
  edited: EditableField[];
}

function editCount(pending: PendingStructure): number {
  return Object.values(pending.edits).reduce((n, e) => n + Object.keys(e).length, 0);
}

/** Beekeeper's count on its Apply button: edited cells, added rows and removed rows. */
function structurePendingCount(pending: PendingStructure): number {
  return editCount(pending) + pending.adds.length + pending.drops.length;
}

/** The grid's rows for `tab`: the loaded columns with their pending edits laid over them, then the additions. */
function structureRows(tab: StructureTab): StructureRow[] {
  const columns: StructureColumn[] = tab.structure?.columns ?? [];
  const rows: StructureRow[] = columns.map((c) => {
    const edit = tab.pending.edits[c.name] ?? {};
    return {
      kind: "column",
      key: c.name,
      name: edit.name ?? c.name,
      dataType: edit.dataType ?? c.dataType,
      nullable: edit.nullable ?? c.nullable,
      defaultValue: edit.defaultValue !== undefined ? edit.defaultValue : c.defaultValue,
      extra: c.extra,
      comment: c.comment,
      primaryKey: c.primaryKey,
      dropped: tab.pending.drops.includes(c.name),
      edited: EDITABLE_FIELDS.filter((f) => edit[f] !== undefined),
    };
  });
  tab.pending.adds.forEach((a, i) =>
    rows.push({
      kind: "add",
      key: String(i),
      name: a.name,
      dataType: a.dataType,
      nullable: a.nullable,
      defaultValue: a.defaultValue,
      extra: null,
      comment: null,
      primaryKey: false,
      dropped: false,
      edited: [],
    }),
  );
  return rows;
}

/** Why the Columns grid can't be edited, or `null` when it can: only a table's, on a driver that reports what it can alter. */
function structureEditingDisabledReason(tab: StructureTab): string | null {
  if (tab.entityKind !== "table") return "Views can't be edited";
  if (!tab.structure?.alter) return "Editing Disabled";
  return null;
}

/** Whether the Columns grid's cell `(row, col)` can be edited: see this file's top doc. */
function structureCellEditable(tab: StructureTab, row: number, col: number): boolean {
  if (structureEditingDisabledReason(tab) !== null) return false;
  const alter = tab.structure?.alter;
  const at = structureRows(tab)[row];
  if (!alter || !at || at.dropped) return false;
  const field = EDITABLE_FIELDS[col];
  if (!field) return false;
  if (at.kind === "add") return true;
  return field === "name" ? alter.renameColumn : alter.alterColumn;
}

/** The text a cell's inline edit starts from: its value, and empty for no default. */
function structureCellEditText(tab: StructureTab, row: number, col: number): string {
  const at = structureRows(tab)[row];
  const field = EDITABLE_FIELDS[col];
  if (!at || !field) return "";
  if (field === "nullable") return at.nullable ? "true" : "false";
  const value = at[field];
  return value === null ? "" : String(value);
}

/** The table's own value of `field` for the existing column `name`, or `undefined` when there's no such column. */
function originalValue(tab: StructureTab, name: string, field: EditableField): string | boolean | null | undefined {
  const column = tab.structure?.columns.find((c) => c.name === name);
  if (!column) return undefined;
  return field === "name" ? column.name : field === "dataType" ? column.dataType : field === "nullable" ? column.nullable : column.defaultValue;
}

/**
 * Sets one cell to `value`. An edit that puts back the table's own value
 * drops the pending edit, and a blank name or type is refused. A blank
 * default means none.
 */
function setStructureCell(tab: StructureTab, row: number, col: number, value: string | boolean): void {
  const at = structureRows(tab)[row];
  const field = EDITABLE_FIELDS[col];
  if (!at || !field || !structureCellEditable(tab, row, col)) return;

  let next: string | boolean | null = value;
  if (field === "defaultValue") next = typeof value === "string" && value.trim() === "" ? null : value;
  if ((field === "name" || field === "dataType") && (typeof value !== "string" || value.trim() === "")) return;
  if (typeof next === "string" && field !== "defaultValue") next = next.trim();

  if (at.kind === "add") {
    const add = tab.pending.adds[Number(at.key)];
    if (field === "name") add.name = next as string;
    else if (field === "dataType") add.dataType = next as string;
    else if (field === "nullable") add.nullable = next as boolean;
    else add.defaultValue = next as string | null;
    return;
  }

  const edit = tab.pending.edits[at.key] ?? {};
  if (originalValue(tab, at.key, field) === next) delete edit[field];
  else (edit as Record<string, unknown>)[field] = next;
  if (Object.keys(edit).length === 0) delete tab.pending.edits[at.key];
  else tab.pending.edits[at.key] = edit;
}

/** Flips a Nullable cell, which has no text to edit. */
function toggleStructureNullable(tab: StructureTab, row: number): void {
  const at = structureRows(tab)[row];
  if (at) setStructureCell(tab, row, EDITABLE_FIELDS.indexOf("nullable"), !at.nullable);
}

/** Whether "+" can add a column. */
function structureCanAdd(tab: StructureTab): boolean {
  return structureEditingDisabledReason(tab) === null && tab.structure?.alter?.addColumn === true;
}

/** Whether the row can be removed, or a removal undone. */
function structureCanDrop(tab: StructureTab, row: number): boolean {
  const at = structureRows(tab)[row];
  if (!at || structureEditingDisabledReason(tab) !== null) return false;
  return at.kind === "add" || at.dropped || tab.structure?.alter?.dropColumn === true;
}

/** "+": a column named `column_<n>` of the driver's default type, at the end, as Beekeeper adds it. Returns its row, or `null` when none can be added. */
function addStructureColumn(tab: StructureTab): number | null {
  if (!structureCanAdd(tab)) return null;
  const alter = tab.structure!.alter!;
  const count = tab.structure!.columns.length + tab.pending.adds.length;
  tab.pending.adds.push({ name: `column_${count + 1}`, dataType: alter.defaultColumnType, nullable: true, defaultValue: null });
  return count;
}

/**
 * The row's trash button: a new column is deleted outright, an existing one
 * is marked for removal (dropping its edits), or has its removal undone.
 */
function toggleStructureDrop(tab: StructureTab, row: number): void {
  if (!structureCanDrop(tab, row)) return;
  const at = structureRows(tab)[row];
  if (at.kind === "add") {
    tab.pending.adds.splice(Number(at.key), 1);
  } else if (at.dropped) {
    tab.pending.drops = tab.pending.drops.filter((n) => n !== at.key);
  } else {
    tab.pending.drops.push(at.key);
    delete tab.pending.edits[at.key];
  }
}

/** The request Apply and Copy to SQL send: the edits of columns not also being removed, the additions, and the removals. */
function buildAlterRequest(tab: StructureTab): AlterTableRequest {
  const edits: ColumnEdit[] = Object.entries(tab.pending.edits)
    .filter(([name]) => !tab.pending.drops.includes(name))
    .map(([column, edit]) => ({ column, ...edit }));
  return { table: tab.tableName, schema: tab.schema, edits, adds: tab.pending.adds.map((a) => ({ ...a })), drops: [...tab.pending.drops] };
}

module.exports = {
  EDITABLE_FIELDS,
  addStructureColumn,
  buildAlterRequest,
  emptyPendingStructure,
  setStructureCell,
  structureCanAdd,
  structureCanDrop,
  structureCellEditable,
  structureCellEditText,
  structureEditingDisabledReason,
  structurePendingCount,
  structureRows,
  toggleStructureDrop,
  toggleStructureNullable,
};
