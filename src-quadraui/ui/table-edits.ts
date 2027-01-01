// A table tab's pending edits, as Beekeeper's table view keeps them
// (`TableTable.vue`'s `pendingChanges`): rows to insert, cells to update,
// rows to delete, nothing written until Apply sends them all in one
// transaction, and Reset drops them.
//
// New rows sit at the top of the grid, above the table's own rows, as
// Beekeeper adds them. The grid's rows are therefore numbered in "display"
// order: indices `0..inserts.length` are the pending inserts, and display
// index `d` past those is the table's own row `d - inserts.length`. The
// results `Table` is windowed, so only the window starting at the table's
// first row shows the inserts; a window further down is shifted by their
// count.
//
// A row to delete, and a cell to update, is kept by its row's primary-key
// values, not by its position, so it stays marked when the grid reloads or
// scrolls.
//
// A cell is edited in place, as in Beekeeper: any cell of a new row, and
// any cell of a row of the table except its primary key, a row marked for
// deletion, and the row-number column. An edit that puts back a cell's
// original value drops its update. Set as NULL changes a cell the same
// way, to NULL.

import type { CellValue, ColumnInfo, PrimaryKeyValue, TableChanges } from "../services/db.ts";
import type { TableTab } from "./types.ts";

/** A row to insert: one value per `TableTab.columns` entry, `undefined` for a column it leaves to the table's default. */
export interface PendingInsert {
  values: (CellValue | undefined)[];
}

/** A cell of a row of the table set to `value`; `original` is what the table holds, kept to tell when an edit puts it back. */
export interface PendingUpdate {
  primaryKeys: PrimaryKeyValue[];
  column: string;
  value: CellValue;
  original: CellValue;
}

export interface PendingChanges {
  inserts: PendingInsert[];
  updates: PendingUpdate[];
  deletes: PrimaryKeyValue[][];
}

function emptyPendingChanges(): PendingChanges {
  return { inserts: [], updates: [], deletes: [] };
}

function pendingCount(pending: PendingChanges): number {
  return pending.inserts.length + pending.updates.length + pending.deletes.length;
}

/** `tab`'s primary-key columns, in `columnInfo` order. Empty until the column info loads, and for a table with no primary key. */
function primaryKeyColumns(columnInfo: ColumnInfo[]): string[] {
  return columnInfo.filter((c) => c.primaryKey).map((c) => c.name);
}

/**
 * Why `tab` can't be edited, or `null` when it can: a view never can, and
 * a table only once its primary key is known, since that is what a delete
 * targets. Beekeeper disables editing in the same cases.
 */
function editingDisabledReason(tab: TableTab): string | null {
  if (tab.entityKind === "view") return "Views can't be edited.";
  if (tab.columnInfo.length === 0) return "Loading columns...";
  if (primaryKeyColumns(tab.columnInfo).length === 0) return "This table has no primary key, so its rows can't be edited.";
  return null;
}

/** The pending inserts shown in the loaded window: all of them when it starts at the table's first row, none otherwise. */
function visibleInserts(tab: TableTab): PendingInsert[] {
  return tab.windowStart === 0 ? tab.pending.inserts : [];
}

/** The display index of the loaded window's first row, as the results `Table`'s `window.start` wants it. */
function displayWindowStart(tab: TableTab): number {
  return tab.windowStart === 0 ? 0 : tab.windowStart + tab.pending.inserts.length;
}

/** The table offset a `RowsRequested` for display row `start` asks for: the inserts above the table's rows aren't fetched. */
function tableOffsetFor(tab: TableTab, displayStart: number): number {
  return Math.max(0, displayStart - tab.pending.inserts.length);
}

/** What display row `d` is: a pending insert, a loaded row of the table (by its index into `tab.rows`), or nothing loaded. */
type DisplayRow = { kind: "insert"; index: number } | { kind: "row"; index: number } | null;

function displayRowAt(tab: TableTab, d: number): DisplayRow {
  const inserts = tab.pending.inserts.length;
  if (d < inserts) return tab.windowStart === 0 ? { kind: "insert", index: d } : null;
  const index = d - inserts - tab.windowStart;
  return index >= 0 && index < tab.rows.length ? { kind: "row", index } : null;
}

/** The values of display row `d` as the grid shows them, for copying and cloning: an insert's unset columns read as `null`, and a row of the table carries its pending updates. */
function displayRowValues(tab: TableTab, d: number): CellValue[] | null {
  const at = displayRowAt(tab, d);
  if (!at) return null;
  if (at.kind === "row") return editedRow(tab, at.index);
  return tab.pending.inserts[at.index].values.map((v) => (v === undefined ? null : v));
}

/** Loaded row `index` with its pending updates applied. */
function editedRow(tab: TableTab, index: number): CellValue[] {
  const row = tab.rows[index];
  const key = tab.pending.updates.length ? primaryKeyOf(tab, index) : null;
  if (!key) return row;
  return row.map((value, col) => {
    const update = findUpdate(tab, key, tab.columns[col]);
    return update ? update.value : value;
  });
}

function findUpdate(tab: TableTab, key: PrimaryKeyValue[], column: string): PendingUpdate | undefined {
  return tab.pending.updates.find((u) => u.column === column && samePrimaryKey(u.primaryKeys, key));
}

/** Whether column `col` (a `tab.columns` index) of loaded row `index` has a pending update: the cells Beekeeper tints as edited. */
function isCellEdited(tab: TableTab, index: number, col: number): boolean {
  const key = tab.pending.updates.length ? primaryKeyOf(tab, index) : null;
  return key !== null && findUpdate(tab, key, tab.columns[col]) !== undefined;
}

/**
 * Whether column `col` (a `tab.columns` index) of display row `d` can be
 * edited in place, as `TableTable.vue`'s `cellEditCheck` decides: only in
 * a table that can be edited at all; any column of a new row; not a
 * primary-key column, or any column of a row marked for deletion.
 */
function cellEditable(tab: TableTab, d: number, col: number): boolean {
  if (editingDisabledReason(tab) !== null || col < 0 || col >= tab.columns.length) return false;
  const at = displayRowAt(tab, d);
  if (!at) return false;
  if (at.kind === "insert") return true;
  if (primaryKeyColumns(tab.columnInfo).includes(tab.columns[col])) return false;
  return primaryKeyOf(tab, at.index) !== null && !isPendingDelete(tab, at.index);
}

/** The text an edit of column `col` of display row `d` starts from: the value as the grid shows it, empty for NULL or an unset column of a new row. */
function cellEditText(tab: TableTab, d: number, col: number): string {
  const value = displayRowValues(tab, d)?.[col];
  return value === null || value === undefined ? "" : String(value);
}

/**
 * Sets column `col` of display row `d` to `text`, as a committed inline
 * edit does. A new row takes the value; a row of the table gets a pending
 * update, dropped again when `text` is its original value. Committing the
 * empty text a NULL cell starts from leaves it NULL. Returns whether
 * anything changed.
 */
function setCell(tab: TableTab, d: number, col: number, text: string): boolean {
  if (text === "" && displayRowValues(tab, d)?.[col] === null) return false;
  return setCellValue(tab, d, col, text);
}

/** Set as NULL: column `col` of display row `d` becomes NULL, as a pending change. Returns whether anything changed. */
function setCellNull(tab: TableTab, d: number, col: number): boolean {
  return setCellValue(tab, d, col, null);
}

/** Whether two cell values are the same value: both NULL, or the same text. */
function sameValue(a: CellValue, b: CellValue): boolean {
  return a === null || b === null ? a === b : String(a) === String(b);
}

function setCellValue(tab: TableTab, d: number, col: number, value: CellValue): boolean {
  if (!cellEditable(tab, d, col)) return false;
  const at = displayRowAt(tab, d) as NonNullable<DisplayRow>;
  const shown = displayRowValues(tab, d)?.[col] ?? null;
  // An unset column of a new row shows NULL but is still worth setting to NULL explicitly.
  const unset = at.kind === "insert" && tab.pending.inserts[at.index].values[col] === undefined;
  if (sameValue(shown, value) && !(unset && value === null)) return false;
  if (at.kind === "insert") {
    tab.pending.inserts[at.index].values[col] = value;
    return true;
  }
  const key = primaryKeyOf(tab, at.index) as PrimaryKeyValue[];
  const column = tab.columns[col];
  const original = tab.rows[at.index][col];
  tab.pending.updates = tab.pending.updates.filter((u) => !(u.column === column && samePrimaryKey(u.primaryKeys, key)));
  if (!sameValue(original, value)) tab.pending.updates.push({ primaryKeys: key, column, value, original });
  return true;
}

/** Loaded row `index`'s primary-key values, or `null` when the key or one of its columns isn't known. */
function primaryKeyOf(tab: TableTab, index: number): PrimaryKeyValue[] | null {
  const row = tab.rows[index];
  const keys = primaryKeyColumns(tab.columnInfo);
  if (!row || keys.length === 0) return null;
  const selectors: PrimaryKeyValue[] = [];
  for (const column of keys) {
    const col = tab.columns.indexOf(column);
    if (col === -1) return null;
    selectors.push({ column, value: row[col] });
  }
  return selectors;
}

function samePrimaryKey(a: PrimaryKeyValue[], b: PrimaryKeyValue[]): boolean {
  return a.length === b.length && a.every((s, i) => s.column === b[i].column && s.value === b[i].value);
}

/** Whether loaded row `index` is marked for deletion. */
function isPendingDelete(tab: TableTab, index: number): boolean {
  const key = primaryKeyOf(tab, index);
  return key !== null && tab.pending.deletes.some((d) => samePrimaryKey(d, key));
}

/** Adds an empty row at the top. */
function addRow(tab: TableTab): void {
  tab.pending.inserts.unshift({ values: tab.columns.map(() => undefined) });
}

/** Adds a copy of a row (its `displayRowValues`) at the top, without its primary key, which the new row gets from the table, as Beekeeper's Clone does. */
function cloneRow(tab: TableTab, values: CellValue[]): void {
  const keys = new Set(primaryKeyColumns(tab.columnInfo));
  tab.pending.inserts.unshift({ values: tab.columns.map((name, col) => (keys.has(name) ? undefined : values[col])) });
}

/** Deletes display row `d`: a pending insert is simply dropped; a row of the table is marked, to be deleted on Apply. */
function deleteRow(tab: TableTab, d: number): boolean {
  const at = displayRowAt(tab, d);
  if (!at) return false;
  if (at.kind === "insert") {
    tab.pending.inserts.splice(at.index, 1);
    return true;
  }
  const key = primaryKeyOf(tab, at.index);
  if (!key) return false;
  if (!tab.pending.deletes.some((k) => samePrimaryKey(k, key))) tab.pending.deletes.push(key);
  // A row to delete keeps none of its edits, as Beekeeper discards them.
  tab.pending.updates = tab.pending.updates.filter((u) => !samePrimaryKey(u.primaryKeys, key));
  return true;
}

/** `tab`'s pending edits in the shape `DbSession.applyChanges` takes. An insert sends only the columns it sets. */
function buildTableChanges(tab: TableTab): TableChanges {
  const schema = tab.schema ?? undefined;
  return {
    inserts: tab.pending.inserts.map((insert) => {
      const data: Record<string, CellValue> = {};
      tab.columns.forEach((name, col) => {
        const value = insert.values[col];
        if (value !== undefined) data[name] = value;
      });
      return { table: tab.tableName, schema, data: [data] };
    }),
    updates: tab.pending.updates.map(({ primaryKeys, column, value }) => ({ table: tab.tableName, schema, column, primaryKeys, value })),
    deletes: tab.pending.deletes.map((primaryKeys) => ({ table: tab.tableName, schema, primaryKeys })),
  };
}

module.exports = {
  addRow,
  buildTableChanges,
  cellEditable,
  cellEditText,
  cloneRow,
  deleteRow,
  displayRowAt,
  displayRowValues,
  displayWindowStart,
  editedRow,
  editingDisabledReason,
  emptyPendingChanges,
  isCellEdited,
  isPendingDelete,
  pendingCount,
  setCell,
  setCellNull,
  tableOffsetFor,
  visibleInserts,
};
