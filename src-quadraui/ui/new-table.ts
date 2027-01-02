// Beekeeper's table builder (`TabTableBuilder.vue`), as a tab: a table name
// (and a schema where the driver has one) over a grid of the columns the
// table will have. The grid starts from Beekeeper's `BasicTable` template,
// an `id` primary key and `created_at`, and "+" adds `column_N`. Text cells
// edit in place; Nullable and Primary flip on a double-click. The row menu
// removes a column. Create Table sends it all at once.
//
// This is the pure model: the tab's data and what editing it does. The
// widgets are in `ui/new-table-view.ts`, the handlers in `main.ts`.

import type { CreateTableRequest, NewTableColumn, NewTableDefaults } from "../services/db.ts";
import type { NewTableTab } from "./types.ts";

type Field = "name" | "dataType" | "nullable" | "defaultValue" | "comment" | "primaryKey";

const TITLES: Record<Field, string> = {
  name: "Name",
  dataType: "Type",
  nullable: "Nullable",
  defaultValue: "Default Value",
  comment: "Comment",
  primaryKey: "Primary",
};

/** The grid's columns, in Beekeeper's order, minus what the driver doesn't have (`defaults` says which). Before the defaults load: none. */
function newTableFields(tab: NewTableTab): Field[] {
  const d = tab.defaults;
  if (!d) return [];
  const fields: Field[] = ["name", "dataType"];
  if (d.nullable) fields.push("nullable");
  if (d.defaultValue) fields.push("defaultValue");
  if (d.comments) fields.push("comment");
  fields.push("primaryKey");
  return fields;
}

function newTableTitles(tab: NewTableTab): string[] {
  return newTableFields(tab).map((f) => TITLES[f]);
}

/** A boolean cell as Beekeeper's checkbox reads at a glance: a tick for true, blank for false. */
function check(value: boolean): string {
  return value ? "\u2713" : "";
}

/** The grid's painted cells. A column with no default shows `(NULL)`, as the Structure tab does. */
function newTableRows(tab: NewTableTab): string[][] {
  const fields = newTableFields(tab);
  return tab.columns.map((c) =>
    fields.map((f) => {
      if (f === "nullable" || f === "primaryKey") return check(c[f]);
      if (f === "defaultValue") return c.defaultValue ?? "(NULL)";
      return c[f] ?? "";
    }),
  );
}

function fieldAt(tab: NewTableTab, row: number, col: number): Field | null {
  if (!tab.columns[row]) return null;
  return newTableFields(tab)[col] ?? null;
}

/** Whether a cell flips on a double-click instead of taking text. */
function isNewTableToggle(tab: NewTableTab, col: number): boolean {
  const field = newTableFields(tab)[col];
  return field === "nullable" || field === "primaryKey";
}

/** The text an edit of the cell starts from: the value itself, not its painted `(NULL)`. */
function newTableCellEditText(tab: NewTableTab, row: number, col: number): string {
  const field = fieldAt(tab, row, col);
  if (!field || field === "nullable" || field === "primaryKey") return "";
  return tab.columns[row][field] ?? "";
}

/** The cell takes `text`; a blank default or comment means none. A blank name or type is refused, so the column keeps its own. */
function setNewTableCell(tab: NewTableTab, row: number, col: number, text: string): void {
  const field = fieldAt(tab, row, col);
  const column = tab.columns[row];
  if (!field || !column) return;
  if (field === "nullable" || field === "primaryKey") return;
  if (field === "defaultValue" || field === "comment") column[field] = text === "" ? null : text;
  else if (text.trim() !== "") column[field] = text.trim();
}

/** Flips a Nullable or Primary cell. */
function toggleNewTableCell(tab: NewTableTab, row: number, col: number): void {
  const field = fieldAt(tab, row, col);
  const column = tab.columns[row];
  if (!column || (field !== "nullable" && field !== "primaryKey")) return;
  column[field] = !column[field];
}

/** "+": a column named `column_<n>` of the driver's default type, nullable, at the end, as Beekeeper adds it. Returns its row, or `null` before the defaults load. */
function addNewTableColumn(tab: NewTableTab): number | null {
  if (!tab.defaults) return null;
  const column: NewTableColumn = {
    name: `column_${tab.columns.length + 1}`,
    dataType: tab.defaults.defaultColumnType,
    nullable: true,
    defaultValue: null,
    primaryKey: false,
    comment: null,
  };
  tab.columns.push(column);
  return tab.columns.length - 1;
}

/** The row's trash button. */
function removeNewTableColumn(tab: NewTableTab, row: number): void {
  if (tab.columns[row]) tab.columns.splice(row, 1);
}

/** The schema shown as `schema.table`, or the bare name. */
function qualifiedName(tab: NewTableTab): string {
  return tab.schema.trim() !== "" ? `${tab.schema.trim()}.${tab.name.trim()}` : tab.name.trim();
}

/**
 * The request Create Table and Copy to SQL send. Throws the message to show
 * when the table can't be built: no name, no columns, or a column with none.
 */
function buildCreateRequest(tab: NewTableTab): CreateTableRequest {
  if (tab.name.trim() === "") throw new Error("Table name cannot be empty");
  if (tab.columns.length === 0) throw new Error("Add at least one column");
  const names = new Set<string>();
  for (const c of tab.columns) {
    if (c.name.trim() === "") throw new Error("Column name cannot be empty");
    if (names.has(c.name)) throw new Error(`Duplicate column name: ${c.name}`);
    names.add(c.name);
  }
  const defaults = tab.defaults as NewTableDefaults;
  return {
    name: tab.name.trim(),
    schema: defaults.defaultSchema !== null && tab.schema.trim() !== "" ? tab.schema.trim() : null,
    columns: tab.columns.map((c) => ({ ...c })),
  };
}

/** A tab for a table not yet designed; `defaults` fills it in once the session answers. */
function createNewTableTab(id: string): NewTableTab {
  return {
    kind: "new-table",
    id,
    title: "New Table",
    defaults: null,
    name: "untitled_table",
    schema: "",
    columns: [],
    selectedRow: null,
    editing: null,
    error: null,
    creating: false,
  };
}

/** Fills `tab` from the driver's starting point. */
function applyNewTableDefaults(tab: NewTableTab, defaults: NewTableDefaults): void {
  tab.defaults = defaults;
  tab.name = defaults.name;
  tab.columns = defaults.columns.map((c) => ({ ...c }));
}

module.exports = {
  addNewTableColumn,
  applyNewTableDefaults,
  buildCreateRequest,
  createNewTableTab,
  isNewTableToggle,
  newTableCellEditText,
  newTableFields,
  newTableRows,
  newTableTitles,
  qualifiedName,
  removeNewTableColumn,
  setNewTableCell,
  toggleNewTableCell,
};
