// Editing a table's columns on its Structure tab: cells edited in place, "+"
// adding a column, the row menu removing one, Reset, Apply and Copy SQL, and
// what a driver that can only rename, add and drop (SQLite) leaves read-only.

const test = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("@quadraui/node/testing");
const { clickButton } = require("./support/click-button.ts");
const { BeekeeperQuadraui } = require("../main.ts");

type H = ReturnType<typeof harness>;

function fakeConnectionStore() {
  return {
    async list() { return []; },
    async get() { return null; },
    async save(input: unknown) { return { id: 1, ...(input as object) }; },
    async remove() {},
  };
}

const FULL = { renameColumn: true, alterColumn: true, addColumn: true, dropColumn: true, defaultColumnType: "text" };
const SQLITE_LIKE = { ...FULL, alterColumn: false };

type Col = { name: string; dataType: string; nullable: boolean; defaultValue: string | null };

/**
 * A `things` table (or view) whose columns live in `columns`, so an applied
 * change shows on the next `describeTable`. `requests` records each
 * `alterTable`; `failAlter` makes it reject.
 */
function editableDb(options: { alter?: typeof FULL | undefined; kind?: "table" | "view"; failAlter?: string } = {}) {
  const columns: Col[] = [
    { name: "id", dataType: "integer", nullable: false, defaultValue: null },
    { name: "label", dataType: "text", nullable: true, defaultValue: "'none'" },
    { name: "spare", dataType: "text", nullable: true, defaultValue: null },
  ];
  const requests: any[] = [];
  const alter = "alter" in options ? options.alter : FULL;
  const db = {
    async connect() {
      return {
        async query() { return []; },
        async listTables() { return [{ name: "things", schema: null, kind: options.kind ?? "table" }]; },
        async listColumns() { return []; },
        async describeTable() {
          return {
            columns: columns.map((c) => ({ ...c, extra: null, comment: null, primaryKey: c.name === "id" })),
            indexes: [], relations: [], triggers: [], rowCount: 0, sizeBytes: null,
            alter,
          };
        },
        async alterTableSql(request: any) {
          return `ALTER TABLE things -- ${JSON.stringify(request.drops)} ${request.adds.map((a: Col) => a.name)}`;
        },
        async alterTable(request: any) {
          requests.push(request);
          if (options.failAlter) throw new Error(options.failAlter);
          for (const drop of request.drops) columns.splice(columns.findIndex((c) => c.name === drop), 1);
          for (const edit of request.edits) {
            const col = columns.find((c) => c.name === edit.column)!;
            if (edit.name !== undefined) col.name = edit.name;
            if (edit.dataType !== undefined) col.dataType = edit.dataType;
            if (edit.nullable !== undefined) col.nullable = edit.nullable;
            if (edit.defaultValue !== undefined) col.defaultValue = edit.defaultValue;
          }
          for (const add of request.adds) columns.push({ name: add.name, dataType: add.dataType, nullable: add.nullable, defaultValue: add.defaultValue });
        },
        async selectTop() { return { columns: ["id"], rows: [], rowCount: 0, totalRows: 0 }; },
        async close() {},
      };
    },
  };
  return { db, requests };
}

async function openStructure(db: unknown) {
  const bq = new BeekeeperQuadraui(120, 40, db, fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  bq.form.path = "mem";
  clickButton(h, "conn:connect");
  await bq.app.drain(5000);
  h.refresh();
  h.tick(24);
  h.refresh();
  const spots: [number, number][] = h.locateAll("things");
  h.rightClickText("things", spots.reduce((best, spot, i) => (spot[0] < spots[best][0] ? i : best), 0));
  h.refresh();
  h.clickText("View Structure");
  await bq.app.drain(5000);
  h.refresh();
  return { bq, h, tab: bq.tabs[bq.activeTabIndex] };
}

const grid = (h: H, tab: { id: string }) => h.find({ id: `${tab.id}:grid:columns` });
const gridRows = (h: H, tab: { id: string }): string[][] => grid(h, tab).rows.map((r: { cells: string[] }) => r.cells);
const cellBg = (h: H, tab: { id: string }, row: number, col: number) => grid(h, tab).rows[row].descriptor.cells[col].spans[0].bg ?? null;
const footer = (tab: { id: string }, name: string) => ({ id: `${tab.id}:footer:${name}` });

/** Double-clicks `text` (its `nth` place on screen) to edit that cell and moves the caret to the end. */
function editCell(h: H, text: string, nth?: number) {
  h.doubleClickText(text, nth);
  h.refresh();
  h.press("End");
}

function retype(h: H, length: number, text: string) {
  for (let i = 0; i < length; i++) h.press("Backspace");
  h.type(text);
}

async function settle(bq: { app: { drain(ms: number): Promise<void> } }, h: H) {
  await bq.app.drain(5000);
  h.refresh();
}

async function untilShown(bq: { app: { drain(ms: number): Promise<void> } }, h: H, text: string) {
  for (let i = 0; i < 100; i++) {
    await bq.app.drain(50);
    h.refresh();
    if (h.screen().includes(text)) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  h.assertText(text);
}

test("a double-click edits a cell; Enter keeps it as a pending change on the edited-cell background; putting the value back drops it", async () => {
  const { db } = editableDb();
  const { bq, h, tab } = await openStructure(db);
  try {
    h.assertNotText("Apply");
    editCell(h, "label");
    assert.deepEqual(tab.editing && { row: tab.editing.row, col: tab.editing.col, text: tab.editing.edit.text }, { row: 1, col: 0, text: "label" });
    retype(h, "label".length, "title");
    h.press("Enter");
    h.refresh();
    assert.equal(tab.editing, null);
    assert.equal(gridRows(h, tab)[1][0], "title");
    assert.ok(cellBg(h, tab, 1, 0), "the edited cell is tinted");
    assert.equal(cellBg(h, tab, 1, 1), null, "only the edited cell");
    assert.equal(h.find(footer(tab, "apply")).textOf("label"), "Apply (1)");

    editCell(h, "title");
    retype(h, "title".length, "label");
    h.press("Enter");
    await settle(bq, h);
    assert.equal(cellBg(h, tab, 1, 0), null, "back to the table's own value");
    h.assertNotText("Apply");
  } finally {
    h.close();
  }
});

test("Escape drops an edit, and a blank name is refused", async () => {
  const { db } = editableDb();
  const { h, tab } = await openStructure(db);
  try {
    editCell(h, "label");
    h.type("x");
    h.press("Escape");
    h.refresh();
    assert.equal(tab.editing, null);
    assert.equal(gridRows(h, tab)[1][0], "label");

    editCell(h, "label");
    retype(h, "label".length, "");
    h.press("Enter");
    h.refresh();
    assert.equal(gridRows(h, tab)[1][0], "label");
    h.assertNotText("Apply");
  } finally {
    h.close();
  }
});

test("a blank default means none, and the Nullable cell flips on a double-click", async () => {
  const { db } = editableDb();
  const { h, tab } = await openStructure(db);
  try {
    editCell(h, "'none'");
    retype(h, "'none'".length, "");
    h.press("Enter");
    h.refresh();
    assert.equal(gridRows(h, tab)[1][3], "(NULL)");

    // `label` is nullable (a tick in its Nullable cell): a double-click clears it, with no text edit.
    const ticks = h.locateAll("\u2713").length;
    h.doubleClickText("\u2713", ticks - 2); // the last two ticks are `label`'s and `spare`'s Nullable cells
    h.refresh();
    assert.equal(tab.editing, null, "no text edit opens on Nullable");
    assert.deepEqual(tab.pending.edits, { label: { defaultValue: null, nullable: false } });
    assert.equal(gridRows(h, tab)[1][2], "");
    assert.equal(h.find(footer(tab, "apply")).textOf("label"), "Apply (2)");
  } finally {
    h.close();
  }
});

test("+ adds a column after the table's own, and Apply sends the change and reloads the structure", async () => {
  const { db, requests } = editableDb();
  const { bq, h, tab } = await openStructure(db);
  try {
    clickButton(h, `${tab.id}:footer:add-column`);
    h.refresh();
    assert.deepEqual(gridRows(h, tab)[3].slice(0, 4), ["column_4", "text", "\u2713", "(NULL)"]);
    assert.ok(cellBg(h, tab, 3, 0), "a new row is tinted");
    assert.equal(h.find(footer(tab, "apply")).textOf("label"), "Apply (1)");

    editCell(h, "column_4");
    retype(h, "column_4".length, "score");
    h.press("Enter");
    h.refresh();
    editCell(h, "text");
    // A new column's type is editable whatever the driver.
    h.press("Escape");
    h.refresh();

    h.clickWidget(footer(tab, "apply").id);
    await untilShown(bq, h, "things Updated");
    assert.deepEqual(requests, [
      { table: "things", schema: null, edits: [], adds: [{ name: "score", dataType: "text", nullable: true, defaultValue: null }], drops: [] },
    ]);
    assert.equal(tab.pending.adds.length, 0);
    assert.deepEqual(gridRows(h, tab).map((r) => r[0]), ["id", "label", "spare", "score"]);
    assert.equal(cellBg(h, tab, 3, 0), null, "nothing pending after Apply");
    h.assertNotText("Apply");
  } finally {
    h.close();
  }
});

test("the row menu removes a column (dimmed, restorable) and deletes a new one", async () => {
  const { db, requests } = editableDb();
  const { bq, h, tab } = await openStructure(db);
  try {
    h.rightClickText("spare");
    h.refresh();
    h.clickText("Remove column");
    await settle(bq, h);
    assert.deepEqual(tab.pending.drops, ["spare"]);
    assert.ok(cellBg(h, tab, 2, 0), "a removed row is tinted");
    assert.equal(h.find(footer(tab, "apply")).textOf("label"), "Apply (1)");

    h.rightClickText("spare");
    h.refresh();
    h.clickText("Restore column");
    await settle(bq, h);
    assert.deepEqual(tab.pending.drops, []);

    clickButton(h, `${tab.id}:footer:add-column`);
    h.refresh();
    h.rightClickText("column_4");
    h.refresh();
    h.clickText("Delete column");
    await settle(bq, h);
    assert.equal(tab.pending.adds.length, 0);

    h.rightClickText("spare");
    h.refresh();
    h.clickText("Remove column");
    await settle(bq, h);
    h.clickWidget(footer(tab, "apply").id);
    await untilShown(bq, h, "things Updated");
    assert.deepEqual(requests[0].drops, ["spare"]);
    assert.deepEqual(gridRows(h, tab).map((r) => r[0]), ["id", "label"]);
  } finally {
    h.close();
  }
});

test("a removed column's edits are dropped with it, and Reset discards everything", async () => {
  const { db, requests } = editableDb();
  const { bq, h, tab } = await openStructure(db);
  try {
    editCell(h, "label");
    retype(h, "label".length, "title");
    h.press("Enter");
    h.refresh();
    h.rightClickText("title");
    h.refresh();
    h.clickText("Remove column");
    await settle(bq, h);
    assert.deepEqual(tab.pending.edits, {});
    assert.equal(h.find(footer(tab, "apply")).textOf("label"), "Apply (1)");

    clickButton(h, `${tab.id}:footer:add-column`);
    h.refresh();
    h.clickWidget(footer(tab, "reset").id);
    await settle(bq, h);
    assert.deepEqual(tab.pending, { edits: {}, adds: [], drops: [] });
    h.assertNotText("Apply");
    assert.deepEqual(gridRows(h, tab).map((r) => r[0]), ["id", "label", "spare"]);
    assert.deepEqual(requests, []);
  } finally {
    h.close();
  }
});

test("a failed Apply keeps the changes pending and shows the driver's message", async () => {
  const { db } = editableDb({ failAlter: "column is in use" });
  const { bq, h, tab } = await openStructure(db);
  try {
    clickButton(h, `${tab.id}:footer:add-column`);
    h.refresh();
    h.clickWidget(footer(tab, "apply").id);
    await untilShown(bq, h, "column is in use");
    assert.equal(tab.pending.adds.length, 1);
    h.assertText("Apply (1)", "column_4");
  } finally {
    h.close();
  }
});

test("Copy SQL opens the ALTER statements in a new query tab", async () => {
  const { db, requests } = editableDb();
  const { bq, h, tab } = await openStructure(db);
  try {
    clickButton(h, `${tab.id}:footer:add-column`);
    h.refresh();
    h.clickWidget(footer(tab, "sql").id);
    for (let i = 0; i < 100 && bq.tabs[bq.activeTabIndex].kind !== "query"; i++) await bq.app.drain(50);
    const query = bq.tabs[bq.activeTabIndex];
    assert.equal(query.kind, "query");
    assert.match(query.doc.getText(), /ALTER\s+TABLE\s+things/i);
    assert.deepEqual(requests, [], "the SQL alone changes nothing");
  } finally {
    h.close();
  }
});

test("Ctrl+S applies, and a Structure tab with pending changes asks before it closes", async () => {
  const { db, requests } = editableDb();
  const { bq, h, tab } = await openStructure(db);
  try {
    clickButton(h, `${tab.id}:footer:add-column`);
    h.refresh();
    assert.ok(h.find({ id: "tabs" }).tabs[bq.activeTabIndex].descriptor.is_dirty);
    h.press("s", { ctrl: true });
    await untilShown(bq, h, "things Updated");
    assert.equal(requests.length, 1);
    assert.ok(!h.find({ id: "tabs" }).tabs[bq.activeTabIndex].descriptor.is_dirty);
  } finally {
    h.close();
  }
});

test("a driver that can't alter columns leaves type, nullable and default read-only, but renames, adds and drops", async () => {
  const { db } = editableDb({ alter: SQLITE_LIKE });
  const { bq, h, tab } = await openStructure(db);
  try {
    editCell(h, "'none'");
    h.type("x");
    h.refresh();
    assert.equal(tab.editing, null, "the default can't be edited");

    editCell(h, "label");
    assert.ok(tab.editing, "the name can");
    h.press("Escape");
    h.refresh();

    clickButton(h, `${tab.id}:footer:add-column`);
    h.refresh();
    assert.equal(gridRows(h, tab).length, 4);
    // A new column's own cells can all be edited.
    editCell(h, "text", h.locateAll("text").length - 1); // the new column's is the last on screen
    assert.ok(tab.editing, "a new column's type can");
    h.press("Escape");
    await settle(bq, h);
  } finally {
    h.close();
  }
});

test("a view's columns can't be edited", async () => {
  const { db } = editableDb({ kind: "view", alter: undefined });
  const { h, tab } = await openStructure(db);
  try {
    editCell(h, "label");
    assert.equal(tab.editing, null);
    h.assertNotText("Apply");
    // A view has no "+" at all.
    assert.equal(h.locateAll(`[ + ]`).length, 0);
  } finally {
    h.close();
  }
});

test("a session that doesn't say what it can alter leaves the columns read-only and \"+\" dimmed", async () => {
  const { db } = editableDb({ alter: undefined });
  const { h, tab } = await openStructure(db);
  try {
    editCell(h, "label");
    assert.equal(tab.editing, null);
    clickButton(h, `${tab.id}:footer:add-column`);
    h.refresh();
    assert.equal(gridRows(h, tab).length, 3);
  } finally {
    h.close();
  }
});
