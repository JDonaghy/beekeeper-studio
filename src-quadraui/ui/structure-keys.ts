// A Structure tab's pending index and foreign key changes, as Beekeeper's
// `TableIndexes.vue` and `TableRelations.vue` keep them: rows added and rows
// marked for removal, nothing written until Apply sends them at once, and
// Reset drops them. An index or relation that exists can't be edited, only
// dropped (and restored until Apply); a new one's cells are all editable.
//
// Each pill keeps its own pending changes, and Apply, Reset and Copy SQL act
// on the pill showing. What can be added or dropped follows the driver
// (`TableStructure.alter`): SQLite can add and drop indexes but not foreign
// keys. A primary key's index can't be dropped. A view has neither.
//
// A new index's Columns cell is text, a comma-separated list where a column
// followed by DESC is descending (`name, qty DESC`), as Beekeeper's column
// picker shows them. A new relation's On Update and On Delete take only the
// driver's constraint actions, in any case.

import type { AlterIndexRequest, AlterRelationRequest, NewIndex, NewRelation } from "../services/db.ts";
import type { StructurePill, StructureTab } from "./types.ts";

/** A new index, its columns as the text the grid shows. */
export interface PendingIndex {
  name: string;
  unique: boolean;
  columns: string;
}

export interface PendingIndexes {
  adds: PendingIndex[];
  /** Existing indexes marked for removal, by name. */
  drops: string[];
}

export interface PendingRelations {
  adds: NewRelation[];
  /** Existing constraints marked for removal, by name. */
  drops: string[];
}

function emptyPendingIndexes(): PendingIndexes {
  return { adds: [], drops: [] };
}

function emptyPendingRelations(): PendingRelations {
  return { adds: [], drops: [] };
}

/** The pills whose grids are added to and dropped from. */
type KeyPill = "indexes" | "relations";

function isKeyPill(pill: StructurePill): pill is KeyPill {
  return pill === "indexes" || pill === "relations";
}

/** Adds and removals pending on `pill`, which Apply (N) counts; `0` for a pill that has no keys. */
function keyPendingCount(tab: StructureTab, pill: StructurePill): number {
  if (pill === "indexes") return tab.pendingIndexes.adds.length + tab.pendingIndexes.drops.length;
  if (pill === "relations") return tab.pendingRelations.adds.length + tab.pendingRelations.drops.length;
  return 0;
}

/** One row of an index or relation grid: the text in each cell, and what about it is pending. */
export interface KeyRow {
  kind: "existing" | "add";
  /** The name the row is kept by: its index or constraint name, or (for a new one) its position in `adds`. */
  key: string;
  cells: string[];
  dropped: boolean;
  /** An existing index that backs the primary key: it can't be dropped. */
  locked: boolean;
}

/** The relations grid's fields in column order; FK Schema only where the driver names schemas or a relation already has one. */
function relationFields(tab: StructureTab): string[] {
  const withSchema = tab.structure?.alter?.relationSchemas === true || (tab.structure?.relations ?? []).some((r) => r.fkSchema !== null);
  return ["name", "column", ...(withSchema ? ["fkSchema"] : []), "fkTable", "fkColumn", "onUpdate", "onDelete"];
}

/** The indexes grid's fields in column order. */
const INDEX_FIELDS = ["name", "unique", "primary", "columns"];

function check(value: boolean): string {
  return value ? "\u2713" : "";
}

/** The grid's rows for `pill`: the table's own, then the additions. */
function keyRows(tab: StructureTab, pill: KeyPill): KeyRow[] {
  const structure = tab.structure;
  if (!structure) return [];
  if (pill === "indexes") {
    const existing: KeyRow[] = structure.indexes.map((i) => ({
      kind: "existing",
      key: i.name,
      cells: [i.name, check(i.unique), check(i.primary), i.columns],
      dropped: tab.pendingIndexes.drops.includes(i.name),
      locked: i.primary,
    }));
    const added: KeyRow[] = tab.pendingIndexes.adds.map((a, i) => ({
      kind: "add",
      key: String(i),
      cells: [a.name, check(a.unique), "", a.columns],
      dropped: false,
      locked: false,
    }));
    return [...existing, ...added];
  }
  const fields = relationFields(tab);
  const existing: KeyRow[] = structure.relations.map((r) => {
    const values: Record<string, string> = {
      name: r.name, column: r.column, fkSchema: r.fkSchema ?? "", fkTable: r.fkTable, fkColumn: r.fkColumn, onUpdate: r.onUpdate ?? "", onDelete: r.onDelete ?? "",
    };
    return { kind: "existing", key: r.name, cells: fields.map((f) => values[f]), dropped: tab.pendingRelations.drops.includes(r.name), locked: false };
  });
  const added: KeyRow[] = tab.pendingRelations.adds.map((a, i) => {
    const values: Record<string, string> = {
      name: a.name, column: a.column, fkSchema: a.fkSchema ?? "", fkTable: a.fkTable, fkColumn: a.fkColumn, onUpdate: a.onUpdate, onDelete: a.onDelete,
    };
    return { kind: "add", key: String(i), cells: fields.map((f) => values[f]), dropped: false, locked: false };
  });
  return [...existing, ...added];
}

/** Whether a key can be added to `pill`'s grid: a table, on a driver that says it can. */
function keyCanAdd(tab: StructureTab, pill: StructurePill): boolean {
  if (tab.entityKind !== "table" || !isKeyPill(pill)) return false;
  const alter = tab.structure?.alter;
  return pill === "indexes" ? alter?.addIndex === true : alter?.addRelation === true;
}

/** Whether the row can be removed, or have its removal undone: a new one always, an existing one where the driver drops them. */
function keyCanDrop(tab: StructureTab, pill: KeyPill, row: number): boolean {
  const at = keyRows(tab, pill)[row];
  if (!at || tab.entityKind !== "table") return false;
  if (at.kind === "add" || at.dropped) return true;
  const alter = tab.structure?.alter;
  if (at.locked) return false;
  return pill === "indexes" ? alter?.dropIndex === true : alter?.dropRelation === true;
}

/** Whether cell `(row, col)` can be edited: any cell of a new row but an index's Primary, and none of an existing one. */
function keyCellEditable(tab: StructureTab, pill: KeyPill, row: number, col: number): boolean {
  const at = keyRows(tab, pill)[row];
  if (!at || at.kind !== "add") return false;
  return pill === "indexes" ? INDEX_FIELDS[col] !== "primary" && INDEX_FIELDS[col] !== undefined : col >= 0 && col < relationFields(tab).length;
}

/** Whether `col` is the new index's Unique cell, which flips instead of taking text. */
function isUniqueCell(pill: KeyPill, col: number): boolean {
  return pill === "indexes" && INDEX_FIELDS[col] === "unique";
}

/** The text a cell's inline edit starts from. */
function keyCellEditText(tab: StructureTab, pill: KeyPill, row: number, col: number): string {
  return keyRows(tab, pill)[row]?.cells[col] ?? "";
}

/**
 * Sets a new row's cell to `text`. A blank name (an index's may be, and gets
 * the driver's own) and a value outside the driver's constraint actions are
 * refused; an action is stored in the driver's spelling.
 */
function setKeyCell(tab: StructureTab, pill: KeyPill, row: number, col: number, text: string): void {
  const at = keyRows(tab, pill)[row];
  if (!at || !keyCellEditable(tab, pill, row, col)) return;
  const index = Number(at.key);
  if (pill === "indexes") {
    const add = tab.pendingIndexes.adds[index];
    const field = INDEX_FIELDS[col];
    if (field === "name") add.name = text.trim();
    else if (field === "columns") add.columns = text.trim();
    return;
  }
  const add = tab.pendingRelations.adds[index];
  const field = relationFields(tab)[col];
  const value = text.trim();
  if (field === "onUpdate" || field === "onDelete") {
    const actions = tab.structure?.alter?.constraintActions ?? [];
    const match = actions.find((a) => a.toLowerCase() === value.toLowerCase());
    if (match) add[field] = match;
    return;
  }
  if (field === "fkSchema") add.fkSchema = value === "" ? null : value;
  else if (field === "name" || field === "column" || field === "fkTable" || field === "fkColumn") add[field] = value;
}

/** Flips a new index's Unique cell. */
function toggleKeyUnique(tab: StructureTab, row: number): void {
  const at = keyRows(tab, "indexes")[row];
  if (at?.kind === "add") tab.pendingIndexes.adds[Number(at.key)].unique = !tab.pendingIndexes.adds[Number(at.key)].unique;
}

/** "+": a new index or relation at the end, named as Beekeeper names it. Returns its row, or `null` when none can be added. */
function addKey(tab: StructureTab, pill: StructurePill): number | null {
  if (!keyCanAdd(tab, pill) || !tab.structure) return null;
  if (pill === "indexes") {
    const count = tab.structure.indexes.length + tab.pendingIndexes.adds.length;
    tab.pendingIndexes.adds.push({ name: `${tab.tableName}_index_${count + 1}`, unique: true, columns: "" });
    return count;
  }
  const count = tab.structure.relations.length + tab.pendingRelations.adds.length;
  const action = tab.structure.alter?.constraintActions.find((a) => a.toUpperCase() === "NO ACTION") ?? "NO ACTION";
  tab.pendingRelations.adds.push({ name: `${tab.tableName}_relation_${count + 1}`, column: "", fkSchema: null, fkTable: "", fkColumn: "", onUpdate: action, onDelete: action });
  return count;
}

/** The row's trash: a new key is deleted outright, an existing one marked for removal or restored. */
function toggleKeyDrop(tab: StructureTab, pill: KeyPill, row: number): void {
  if (!keyCanDrop(tab, pill, row)) return;
  const at = keyRows(tab, pill)[row];
  const pending = pill === "indexes" ? tab.pendingIndexes : tab.pendingRelations;
  if (at.kind === "add") (pending.adds as unknown[]).splice(Number(at.key), 1);
  else if (at.dropped) pending.drops = pending.drops.filter((n) => n !== at.key);
  else pending.drops.push(at.key);
}

/** An index's Columns text as columns: split on commas, and a trailing DESC marks a descending one. Throws on an empty list. */
function parseIndexColumns(text: string): NewIndex["columns"] {
  const columns = text
    .split(",")
    .map((c) => c.trim())
    .filter((c) => c !== "")
    .map((c) => {
      const desc = /\s+desc$/i.test(c);
      return { name: c.replace(/\s+(asc|desc)$/i, "").trim(), desc };
    });
  if (columns.length === 0) throw new Error("Columns cannot be empty");
  return columns;
}

/** The request Apply and Copy SQL send for the indexes pill. Throws, as Beekeeper does, on a new index with no name or no columns. */
function buildIndexRequest(tab: StructureTab): AlterIndexRequest {
  const adds = tab.pendingIndexes.adds.map((a) => {
    if (a.name === "") throw new Error("Name cannot be empty");
    return { name: a.name, unique: a.unique, columns: parseIndexColumns(a.columns) };
  });
  return { table: tab.tableName, schema: tab.schema, adds, drops: [...tab.pendingIndexes.drops] };
}

/** The request Apply and Copy SQL send for the relations pill. Throws on a new relation that leaves a field out. */
function buildRelationRequest(tab: StructureTab): AlterRelationRequest {
  const adds = tab.pendingRelations.adds.map((a) => {
    const missing = (
      [["Name", a.name], ["Column", a.column], ["FK Table", a.fkTable], ["FK Column", a.fkColumn]] as [string, string][]
    ).find(([, value]) => value === "");
    if (missing) throw new Error(`${missing[0]} cannot be empty`);
    return { ...a };
  });
  return { table: tab.tableName, schema: tab.schema, adds, drops: [...tab.pendingRelations.drops] };
}

module.exports = {
  addKey,
  buildIndexRequest,
  buildRelationRequest,
  emptyPendingIndexes,
  emptyPendingRelations,
  isKeyPill,
  isUniqueCell,
  keyCanAdd,
  keyCanDrop,
  keyCellEditable,
  keyCellEditText,
  keyPendingCount,
  keyRows,
  relationFields,
  setKeyCell,
  toggleKeyDrop,
  toggleKeyUnique,
};
