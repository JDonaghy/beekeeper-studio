// Headless coverage of a table tab's row edits (ui/table-edits.ts, the
// footer and row menu in ui/tabs.ts, main.ts's `_onTable*` handlers): new
// rows at the top, rows marked for deletion, Apply sending them all through
// `DbSession.applyChanges`, Reset, and the confirmation before a sort
// would discard them.

const test = require("node:test");
const assert = require("node:assert/strict");
const edits = require("../ui/table-edits.ts");
const { createTableTab } = require("../ui/tabs.ts");

const { editableDb, gridPlus, gridRows, hasWidget, openWidgets, rowBg, until, widgets } = require("./support/table-tab.ts");

test("Add row puts an empty row at the top; Apply inserts it and reloads", async () => {
  const { db, applied } = editableDb(widgets());
  const { bq, h, tab } = await openWidgets(db);
  try {
    h.clickWidget(`${tab.id}:footer:add-row`);
    h.refresh();
    assert.deepEqual(gridRows(h, tab)[0], ["+", "NULL", "NULL", "NULL"]);
    assert.deepEqual(gridRows(h, tab)[1], ["1", "1", "nut", "0.5"]);
    assert.ok(rowBg(h, tab, 0), "the new row is tinted");
    assert.equal(rowBg(h, tab, 1), null);
    assert.equal(h.find({ id: `${tab.id}:footer:apply` }).textOf("label"), "Apply (1)");

    h.clickWidget(`${tab.id}:footer:apply`);
    await bq.app.drain(5000);
    h.refresh();
    assert.deepEqual(applied, [
      { inserts: [{ table: "widgets", schema: undefined, data: [{}] }], updates: [], deletes: [] },
    ]);
    assert.equal(bq.status, "1 change successfully applied");
    assert.ok(!hasWidget(h, `${tab.id}:footer:apply`));
    const rows = gridRows(h, tab);
    assert.equal(rows.length, 4);
    assert.deepEqual(rows[3], ["4", "4", "NULL", "NULL"]);
  } finally {
    h.close();
  }
});

test("Delete row marks a row; Reset drops it; Apply deletes it by its primary key", async () => {
  const { db, applied } = editableDb(widgets());
  const { bq, h, tab } = await openWidgets(db);
  try {
    h.rightClickText("bolt");
    h.refresh();
    h.clickText("Delete row");
    await until(() => tab.pending.deletes.length === 1);
    h.refresh();
    assert.ok(rowBg(h, tab, 1), "the marked row is tinted");
    assert.equal(h.find({ id: `${tab.id}:results:${tab.reloadSeq}` }).rows[1].descriptor.decoration, "Muted");
    assert.equal(h.find({ id: `${tab.id}:footer:apply` }).textOf("label"), "Apply (1)");

    h.clickWidget(`${tab.id}:footer:reset`);
    h.refresh();
    assert.equal(rowBg(h, tab, 1), null);
    assert.ok(!hasWidget(h, `${tab.id}:footer:apply`));

    h.rightClickText("bolt");
    h.refresh();
    h.clickText("Delete row");
    await until(() => tab.pending.deletes.length === 1);
    // Ctrl+S arrives through `onEvent`, which `drain` doesn't wait on.
    h.press("s", { ctrl: true });
    await until(() => tab.rows.length === 2);
    h.refresh();
    assert.deepEqual(applied, [
      { inserts: [], updates: [], deletes: [{ table: "widgets", schema: undefined, primaryKeys: [{ column: "id", value: 2 }] }] },
    ]);
    assert.deepEqual(gridRows(h, tab).map((r) => r[2]), ["nut", "washer"]);
  } finally {
    h.close();
  }
});

test("Ctrl+D clones the selected row without its primary key; deleting a new row just drops it", async () => {
  const { db, applied } = editableDb(widgets());
  const { bq, h, tab } = await openWidgets(db);
  try {
    h.clickText("washer");
    h.refresh();
    h.press("d", { ctrl: true });
    h.refresh();
    assert.deepEqual(gridRows(h, tab)[0], ["+", "NULL", "washer", "0.1"]);

    // A second new row, then delete it again: it's dropped, not sent.
    h.press("n", { ctrl: true });
    h.refresh();
    assert.equal(tab.pending.inserts.length, 2);
    h.rightClickAt(...gridPlus(h, tab));
    h.refresh();
    h.clickText("Delete row");
    await until(() => tab.pending.inserts.length === 1);

    h.clickWidget(`${tab.id}:footer:apply`);
    await bq.app.drain(5000);
    h.refresh();
    assert.deepEqual(applied, [
      { inserts: [{ table: "widgets", schema: undefined, data: [{ name: "washer", price: 0.1 }] }], updates: [], deletes: [] },
    ]);
    assert.deepEqual(gridRows(h, tab)[3], ["4", "4", "washer", "0.1"]);
  } finally {
    h.close();
  }
});

test("a sort with pending changes asks first; Cancel keeps them, Discard Changes drops them and sorts", async () => {
  const { db, selects } = editableDb(widgets());
  const { bq, h, tab } = await openWidgets(db);
  try {
    h.clickWidget(`${tab.id}:footer:add-row`);
    h.refresh();
    const before = selects.length;

    // The header's "name TEXT" (the filter bar also shows "name").
    h.clickText("name TEXT");
    h.refresh();
    h.assertText("Sorting or Filtering will discard 1 pending change(s) to widgets. Are you sure?");
    h.press("Escape");
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(tab.pending.inserts.length, 1);
    assert.equal(selects.length, before, "nothing reloaded");

    h.clickText("name TEXT");
    h.refresh();
    h.press("Enter");
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(tab.pending.inserts.length, 0);
    assert.deepEqual(selects[selects.length - 1].orderBy, [{ column: "name", direction: "ASC" }]);
  } finally {
    h.close();
  }
});

test("a failed Apply keeps the changes and says why", async () => {
  const { db } = editableDb(widgets(), { failApply: "NOT NULL constraint failed: widgets.name" });
  const { bq, h, tab } = await openWidgets(db);
  try {
    h.clickWidget(`${tab.id}:footer:add-row`);
    h.clickWidget(`${tab.id}:footer:apply`);
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(bq.status, "Apply failed: NOT NULL constraint failed: widgets.name");
    assert.equal(tab.pending.inserts.length, 1);
    assert.equal(h.find({ id: `${tab.id}:footer:apply` }).textOf("label"), "Apply (1)");
  } finally {
    h.close();
  }
});

test("a view can't be edited: the footer says so and the row actions are dimmed", async () => {
  const { db } = editableDb(widgets(), { kind: "view" });
  const { h, tab } = await openWidgets(db);
  try {
    assert.equal(h.find({ id: `${tab.id}:footer:read-only` }).text, "Editing Disabled");
    h.press("n", { ctrl: true });
    h.refresh();
    assert.equal(tab.pending.inserts.length, 0);
    h.rightClickText("bolt");
    h.refresh();
    h.clickText("Delete row");
    h.refresh();
    assert.equal(tab.pending.deletes.length, 0);
  } finally {
    h.close();
  }
});

test("display rows map past the pending inserts, in a window that starts further down too", () => {
  const tab = createTableTab("t", "widgets", null);
  tab.columns = ["id", "name"];
  tab.columnInfo = [
    { name: "id", dataType: "integer", nullable: false, primaryKey: true },
    { name: "name", dataType: "text", nullable: true, primaryKey: false },
  ];
  tab.rows = [[1, "a"], [2, "b"]];
  edits.addRow(tab);
  edits.addRow(tab);
  assert.deepEqual(edits.displayRowAt(tab, 1), { kind: "insert", index: 1 });
  assert.deepEqual(edits.displayRowAt(tab, 3), { kind: "row", index: 1 });
  assert.equal(edits.tableOffsetFor(tab, 1), 0);
  assert.equal(edits.tableOffsetFor(tab, 52), 50);

  tab.windowStart = 50;
  tab.rows = [[51, "x"], [52, "y"]];
  assert.equal(edits.displayWindowStart(tab), 52);
  assert.deepEqual(edits.visibleInserts(tab), []);
  assert.equal(edits.displayRowAt(tab, 0), null, "inserts aren't loaded in this window");
  assert.deepEqual(edits.displayRowAt(tab, 53), { kind: "row", index: 1 });
  assert.ok(edits.deleteRow(tab, 53));
  assert.deepEqual(tab.pending.deletes, [[{ column: "id", value: 52 }]]);
  assert.ok(edits.isPendingDelete(tab, 1));
});
