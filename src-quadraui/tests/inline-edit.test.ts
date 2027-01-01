// Headless coverage of editing a table tab's cells in place (the grid's
// `editing` in ui/tabs.ts, `setCell`/`cellEditable` in ui/table-edits.ts,
// main.ts's `_onTableEdit*` handlers): a double-click or F2 starts an edit,
// Enter commits it as a pending update on the edited-cell background,
// Escape drops it, Set as NULL (the cell menu, or Backspace) nulls a cell,
// and Apply sends the updates with the other changes.

const test = require("node:test");
const assert = require("node:assert/strict");
const edits = require("../ui/table-edits.ts");
const { createTableTab } = require("../ui/tabs.ts");
const { editableDb, gridRows, openWidgets, until, widgets } = require("./support/table-tab.ts");

type H = import("./support/table-tab.ts").H;

/** The background of grid row `i`'s cell `col` (0 is the row numbers), or `null` when it has none. */
function cellBg(h: H, tab: { id: string; reloadSeq: number }, i: number, col: number) {
  return h.find({ id: `${tab.id}:results:${tab.reloadSeq}` }).rows[i].descriptor.cells[col].spans[0].bg ?? null;
}

/** Double-clicks `text` in the grid to edit that cell, renders the edit, and moves its caret, which starts where the click landed, to the end. */
function editCell(h: H, text: string, nth?: number) {
  h.doubleClickText(text, nth);
  h.refresh();
  h.press("End");
}

/** Replaces the whole text of the edit in progress with `text`, the way a user selects it all and types. */
function retype(h: H, length: number, text: string) {
  for (let i = 0; i < length; i++) h.press("Backspace");
  h.type(text);
}

test("a double-click edits a cell; Enter keeps the new value as a pending update; Apply sends it", async () => {
  const { db, applied } = editableDb(widgets());
  const { bq, h, tab } = await openWidgets(db);
  try {
    editCell(h, "bolt");
    assert.deepEqual(tab.editing && { row: tab.editing.row, col: tab.editing.col, text: tab.editing.edit.text }, { row: 1, col: 1, text: "bolt" });

    h.type("s");
    h.refresh();
    assert.equal(tab.editing.edit.text, "bolts");
    h.press("Enter");
    h.refresh();
    assert.equal(tab.editing, null);
    assert.deepEqual(gridRows(h, tab)[1], ["2", "2", "bolts", "0.75"]);
    assert.ok(cellBg(h, tab, 1, 2), "the edited cell is tinted");
    assert.equal(cellBg(h, tab, 1, 3), null, "only the edited cell");
    assert.equal(h.find({ id: `${tab.id}:footer:apply` }).textOf("label"), "Apply (1)");

    h.clickWidget(`${tab.id}:footer:apply`);
    await bq.app.drain(5000);
    h.refresh();
    assert.deepEqual(applied, [
      {
        inserts: [],
        updates: [{ table: "widgets", schema: undefined, column: "name", primaryKeys: [{ column: "id", value: 2 }], value: "bolts" }],
        deletes: [],
      },
    ]);
    assert.equal(bq.status, "1 change successfully applied");
    assert.deepEqual(gridRows(h, tab)[1], ["2", "2", "bolts", "0.75"]);
    assert.equal(cellBg(h, tab, 1, 2), null, "nothing pending after Apply");
  } finally {
    h.close();
  }
});

test("Escape drops an edit; putting back a cell's value drops its update", async () => {
  const { db } = editableDb(widgets());
  const { bq, h, tab } = await openWidgets(db);
  try {
    editCell(h, "washer");
    h.type("x");
    h.press("Escape");
    h.refresh();
    assert.equal(tab.editing, null);
    assert.equal(tab.pending.updates.length, 0);
    assert.deepEqual(gridRows(h, tab)[2], ["3", "3", "washer", "0.1"]);
    // The grid claims the Escape, so the app's quit keys never see it.
    assert.equal((bq.app as unknown as { _quitRequested: boolean })._quitRequested, false, "Escape in an edit doesn't quit");

    editCell(h, "washer");
    retype(h, "washer".length, "spring");
    h.press("Enter");
    h.refresh();
    assert.deepEqual(tab.pending.updates.map((u: { value: unknown }) => u.value), ["spring"]);

    editCell(h, "spring");
    retype(h, "spring".length, "washer");
    h.press("Enter");
    h.refresh();
    assert.equal(tab.pending.updates.length, 0, "back to the table's own value");
    assert.equal(cellBg(h, tab, 2, 2), null);
  } finally {
    h.close();
  }
});

test("F2 edits the cell under the grid's cursor", async () => {
  const { db } = editableDb(widgets());
  const { h, tab } = await openWidgets(db);
  try {
    // A double-click and Escape leave the cursor on nut's price.
    editCell(h, "0.5");
    h.press("Escape");
    h.refresh();
    assert.equal(tab.editing, null);
    h.press("F2");
    h.refresh();
    assert.deepEqual(tab.editing && { row: tab.editing.row, col: tab.editing.col, text: tab.editing.edit.text }, { row: 0, col: 2, text: "0.5" });
    retype(h, 3, "0.55");
    h.press("Enter");
    h.refresh();
    assert.deepEqual(gridRows(h, tab)[0], ["1", "1", "nut", "0.55"]);
  } finally {
    h.close();
  }
});

test("a new row's cells start empty and set the values it inserts", async () => {
  const { db, applied } = editableDb(widgets());
  const { bq, h, tab } = await openWidgets(db);
  try {
    h.clickWidget(`${tab.id}:footer:add-row`);
    h.refresh();
    // The new row's name cell: the second NULL on screen after its own id.
    editCell(h, "NULL", 1);
    assert.deepEqual(tab.editing && { row: tab.editing.row, col: tab.editing.col, text: tab.editing.edit.text }, { row: 0, col: 1, text: "" });
    h.type("gear");
    h.press("Enter");
    h.refresh();
    assert.deepEqual(gridRows(h, tab)[0], ["+", "NULL", "gear", "NULL"]);
    assert.equal(tab.pending.updates.length, 0, "a new row's value isn't an update");

    h.clickWidget(`${tab.id}:footer:apply`);
    await bq.app.drain(5000);
    assert.deepEqual(applied, [{ inserts: [{ table: "widgets", schema: undefined, data: [{ name: "gear" }] }], updates: [], deletes: [] }]);
  } finally {
    h.close();
  }
});

test("deleting a row drops its edits; a view's cells can't be edited", async () => {
  const { db } = editableDb(widgets());
  const { h, tab } = await openWidgets(db);
  try {
    editCell(h, "bolt");
    h.type("s");
    h.press("Enter");
    h.refresh();
    assert.equal(tab.pending.updates.length, 1);
    h.rightClickText("bolts");
    h.refresh();
    h.clickText("Delete row");
    await until(() => tab.pending.deletes.length === 1);
    assert.equal(tab.pending.updates.length, 0);
    h.refresh();
    assert.deepEqual(gridRows(h, tab)[1], ["2", "2", "bolt", "0.75"]);

    editCell(h, "bolt");
    assert.equal(tab.editing, null, "a row marked for deletion can't be edited");
  } finally {
    h.close();
  }

  const view = await openWidgets(editableDb(widgets(), { kind: "view" }).db);
  try {
    editCell(view.h, "bolt");
    assert.equal(view.tab.editing, null);
  } finally {
    view.h.close();
  }
});

test("Set as NULL on the cell menu nulls that cell; Apply sends NULL", async () => {
  const { db, applied } = editableDb(widgets());
  const { bq, h, tab } = await openWidgets(db);
  try {
    h.rightClickText("0.75");
    h.refresh();
    h.clickText("Set as NULL");
    await until(() => tab.pending.updates.length === 1);
    h.refresh();
    assert.deepEqual(gridRows(h, tab)[1], ["2", "2", "bolt", "NULL"]);
    assert.ok(cellBg(h, tab, 1, 3), "the nulled cell is tinted");

    h.clickWidget(`${tab.id}:footer:apply`);
    await bq.app.drain(5000);
    assert.deepEqual((applied[0] as { updates: unknown[] }).updates, [
      { table: "widgets", schema: undefined, column: "price", primaryKeys: [{ column: "id", value: 2 }], value: null },
    ]);
  } finally {
    h.close();
  }
});

test("Set as NULL is dimmed on a primary key; Backspace nulls the cell under the grid's cursor", async () => {
  const { db } = editableDb(widgets());
  const { h, tab } = await openWidgets(db);
  try {
    // Washer's id: a primary key, so the item does nothing.
    const grid = h.widgetRect(`${tab.id}:results:${tab.reloadSeq}`);
    const [, y] = h.locateAll("washer")[0];
    const [x] = h.locateAll("3").find(([cx, cy]: [number, number]) => cy === y && cx > grid.x + 5);
    h.rightClickAt(x, y);
    h.refresh();
    h.clickText("Set as NULL");
    h.refresh();
    assert.equal(tab.pending.updates.length, 0);
    assert.ok(h.screen().includes("Set as NULL"), "a dimmed item leaves the menu open");
    h.press("Escape");
    h.refresh();

    // A click puts the grid's cursor on nut's name; Backspace nulls it.
    h.clickText("nut");
    h.refresh();
    h.press("Backspace");
    h.refresh();
    assert.deepEqual(gridRows(h, tab)[0], ["1", "1", "NULL", "0.5"]);

    // In an edit, Backspace edits the text instead.
    editCell(h, "bolt");
    h.press("Backspace");
    h.refresh();
    assert.equal(tab.editing.edit.text, "bol");
    h.press("Escape");
  } finally {
    h.close();
  }
});

test("which cells can be edited, and what an edit starts from", () => {
  const tab = createTableTab("t", "widgets", null);
  tab.columns = ["id", "name"];
  tab.columnInfo = [
    { name: "id", dataType: "integer", nullable: false, primaryKey: true },
    { name: "name", dataType: "text", nullable: true, primaryKey: false },
  ];
  tab.rows = [[1, null], [2, "b"]];
  assert.equal(edits.cellEditable(tab, 0, 0), false, "a primary key");
  assert.equal(edits.cellEditable(tab, 0, 1), true);
  assert.equal(edits.cellEditText(tab, 0, 1), "", "NULL starts empty");
  assert.equal(edits.setCell(tab, 0, 1, ""), false, "an empty edit leaves NULL alone");
  assert.equal(edits.cellEditable(tab, 5, 1), false, "a row that isn't loaded");

  edits.addRow(tab);
  assert.equal(edits.cellEditable(tab, 0, 0), true, "a new row's primary key");
  assert.ok(edits.setCell(tab, 0, 0, "7"));
  assert.deepEqual(tab.pending.inserts[0].values, ["7", undefined]);

  assert.ok(edits.setCell(tab, 2, 1, "c"));
  assert.deepEqual(edits.displayRowValues(tab, 2), [2, "c"]);
  assert.ok(edits.isCellEdited(tab, 1, 1));
  assert.equal(edits.pendingCount(tab.pending), 2);

  assert.ok(edits.setCellNull(tab, 2, 1), "nulls the edited cell");
  assert.deepEqual(edits.displayRowValues(tab, 2), [2, null]);
  assert.equal(edits.setCellNull(tab, 2, 1), false, "already NULL");
  assert.ok(edits.setCell(tab, 2, 1, "b"), "back to the table's own value");
  assert.equal(tab.pending.updates.length, 0);
  assert.ok(edits.setCellNull(tab, 0, 1), "a new row's unset column, set to NULL explicitly");
  assert.deepEqual(tab.pending.inserts[0].values, ["7", null]);
});
