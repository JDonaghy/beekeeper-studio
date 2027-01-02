// Adding and dropping indexes and foreign keys on a Structure tab's Indexes
// and Relations pills: "+" adds a row whose cells are edited in place, the row
// menu removes or restores one, each pill keeps its own pending changes, and
// Apply, Reset and Copy SQL act on the pill showing.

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

const ACTIONS = ["NO ACTION", "CASCADE", "SET NULL", "SET DEFAULT", "RESTRICT"];
const FULL = {
  renameColumn: true, alterColumn: true, addColumn: true, dropColumn: true, defaultColumnType: "text",
  addIndex: true, dropIndex: true, indexDesc: true, addRelation: true, dropRelation: true,
  constraintActions: ACTIONS, relationSchemas: false,
};
const SQLITE_LIKE = { ...FULL, alterColumn: false, addRelation: false, dropRelation: false };

type Index = { name: string; unique: boolean; primary: boolean; columns: string };
type Relation = { name: string; column: string; fkSchema: string | null; fkTable: string; fkColumn: string; onUpdate: string | null; onDelete: string | null };

/** A `things` table whose indexes and foreign keys live in arrays, so an applied change shows on the next `describeTable`. */
function editableDb(options: { alter?: typeof FULL; failRelation?: string } = {}) {
  const indexes: Index[] = [
    { name: "things_pkey", unique: true, primary: true, columns: "id" },
    { name: "things_label_idx", unique: false, primary: false, columns: "label" },
  ];
  const relations: Relation[] = [
    { name: "things_owner_fk", column: "owner_id", fkSchema: null, fkTable: "owners", fkColumn: "id", onUpdate: "NO ACTION", onDelete: "CASCADE" },
  ];
  const indexRequests: any[] = [];
  const relationRequests: any[] = [];
  const alter = "alter" in options ? options.alter : FULL;
  const db = {
    async connect() {
      return {
        async query() { return []; },
        async listTables() { return [{ name: "things", schema: null, kind: "table" }]; },
        async listColumns() { return []; },
        async describeTable() {
          return {
            columns: [{ name: "id", dataType: "integer", nullable: false, defaultValue: null, extra: null, comment: null, primaryKey: true }],
            indexes: indexes.map((i) => ({ ...i })),
            relations: relations.map((r) => ({ ...r })),
            triggers: [], rowCount: 0, sizeBytes: null, alter,
          };
        },
        async alterIndexSql(request: any) { return `CREATE INDEX -- ${JSON.stringify(request.adds.map((a: any) => a.name))}`; },
        async alterIndex(request: any) {
          indexRequests.push(request);
          for (const drop of request.drops) indexes.splice(indexes.findIndex((i) => i.name === drop), 1);
          for (const add of request.adds) {
            indexes.push({
              name: add.name, unique: add.unique, primary: false,
              columns: add.columns.map((c: any) => `${c.name}${c.desc ? " DESC" : ""}`).join(", "),
            });
          }
        },
        async alterRelationSql(request: any) { return `ALTER TABLE things -- ${request.adds.map((a: any) => a.name)}`; },
        async alterRelation(request: any) {
          relationRequests.push(request);
          if (options.failRelation) throw new Error(options.failRelation);
          for (const drop of request.drops) relations.splice(relations.findIndex((r) => r.name === drop), 1);
          for (const add of request.adds) {
            relations.push({ name: add.name, column: add.column, fkSchema: add.fkSchema, fkTable: add.fkTable, fkColumn: add.fkColumn, onUpdate: add.onUpdate, onDelete: add.onDelete });
          }
        },
        async selectTop() { return { columns: ["id"], rows: [], rowCount: 0, totalRows: 0 }; },
        async close() {},
      };
    },
  };
  return { db, indexRequests, relationRequests };
}

async function openStructure(db: unknown) {
  const bq = new BeekeeperQuadraui(130, 40, db, fakeConnectionStore());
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

const grid = (h: H, tab: { id: string }, pill: string) => h.find({ id: `${tab.id}:grid:${pill}` });
const gridRows = (h: H, tab: { id: string }, pill: string): string[][] => grid(h, tab, pill).rows.map((r: { cells: string[] }) => r.cells);
const cellBg = (h: H, tab: { id: string }, pill: string, row: number) => grid(h, tab, pill).rows[row].descriptor.cells[0].spans[0].bg ?? null;
const applyLabel = (h: H, tab: { id: string }) => h.find({ id: `${tab.id}:footer:apply` }).textOf("label");

function editCell(h: H, text: string, nth?: number) {
  h.doubleClickText(text, nth);
  h.refresh();
  h.press("End");
}

/** Double-clicks the cell under the header `header` on the row showing `rowText`, found by where each painted: for a cell with no text of its own. */
function doubleClickCell(h: H, header: string, rowText: string) {
  const [, y] = h.locateAll(rowText)[0];
  // The header is the nearest place the text painted above the row: a pill or an error line can paint it too.
  const heads: [number, number][] = h.locateAll(header).filter((spot: [number, number]) => spot[1] < y);
  const [x] = heads.reduce((best, spot) => (spot[1] > best[1] ? spot : best));
  h.doubleClickAt(x + 1, y);
  h.refresh();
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

function pill(h: H, label: string) {
  h.clickText(label);
  h.refresh();
}

test("+ on Indexes adds a named, unique row; its cells edit in place; Apply sends it and reloads", async () => {
  const { db, indexRequests } = editableDb();
  const { bq, h, tab } = await openStructure(db);
  try {
    pill(h, "Indexes");
    clickButton(h, `${tab.id}:footer:add-column`);
    h.refresh();
    assert.deepEqual(gridRows(h, tab, "indexes")[2], ["things_index_3", "\u2713", "", ""]);
    assert.ok(cellBg(h, tab, "indexes", 2), "a new row is tinted");
    assert.equal(applyLabel(h, tab), "Apply (1)");

    editCell(h, "things_index_3");
    retype(h, "things_index_3".length, "things_pair");
    h.press("Enter");
    h.refresh();
    doubleClickCell(h, "Columns", "things_pair");
    h.type("label, id DESC");
    h.press("Enter");
    h.refresh();
    assert.equal(gridRows(h, tab, "indexes")[2][3], "label, id DESC");

    h.clickWidget(`${tab.id}:footer:apply`);
    await untilShown(bq, h, "Indexes Updated");
    assert.deepEqual(indexRequests, [
      { table: "things", schema: null, adds: [{ name: "things_pair", unique: true, columns: [{ name: "label", desc: false }, { name: "id", desc: true }] }], drops: [] },
    ]);
    assert.deepEqual(gridRows(h, tab, "indexes").map((r) => r[0]), ["things_pkey", "things_label_idx", "things_pair"]);
    assert.equal(gridRows(h, tab, "indexes")[2][3], "label, id DESC");
    h.assertNotText("Apply");
  } finally {
    h.close();
  }
});

test("Apply refuses a new index with no columns, and shows why", async () => {
  const { db, indexRequests } = editableDb();
  const { bq, h, tab } = await openStructure(db);
  try {
    pill(h, "Indexes");
    clickButton(h, `${tab.id}:footer:add-column`);
    h.refresh();
    h.clickWidget(`${tab.id}:footer:apply`);
    await settle(bq, h);
    h.assertText("Columns cannot be empty", "Apply (1)");
    assert.deepEqual(indexRequests, []);

    editCell(h, "things_index_3");
    retype(h, "things_index_3".length, "");
    h.press("Enter");
    h.refresh();
    h.clickWidget(`${tab.id}:footer:apply`);
    await settle(bq, h);
    h.assertText("Name cannot be empty");
  } finally {
    h.close();
  }
});

test("a new index's Unique flips on a double-click", async () => {
  const { db } = editableDb();
  const { h, tab } = await openStructure(db);
  try {
    pill(h, "Indexes");
    clickButton(h, `${tab.id}:footer:add-column`);
    h.refresh();
    const ticks = h.locateAll("\u2713");
    // The last tick is the new row's Unique; the others are the table's own.
    const [x, y] = ticks.reduce((best: [number, number], spot: [number, number]) => (spot[1] > best[1] ? spot : best));
    h.doubleClickAt(x, y);
    h.refresh();
    assert.equal(tab.editing, null, "no text edit opens on Unique");
    assert.equal(gridRows(h, tab, "indexes")[2][1], "");
    assert.equal(tab.pendingIndexes.adds[0].unique, false);
  } finally {
    h.close();
  }
});

test("an existing index can't be edited, only removed and restored; the primary key's can't be removed", async () => {
  const { db, indexRequests } = editableDb();
  const { bq, h, tab } = await openStructure(db);
  try {
    pill(h, "Indexes");
    editCell(h, "things_label_idx");
    assert.equal(tab.editing, null);

    h.rightClickText("things_label_idx");
    h.refresh();
    h.clickText("Remove index");
    await settle(bq, h);
    assert.deepEqual(tab.pendingIndexes.drops, ["things_label_idx"]);
    assert.ok(cellBg(h, tab, "indexes", 1), "a removed row is tinted");
    assert.equal(applyLabel(h, tab), "Apply (1)");

    h.rightClickText("things_label_idx");
    h.refresh();
    h.clickText("Restore index");
    await settle(bq, h);
    assert.deepEqual(tab.pendingIndexes.drops, []);

    h.rightClickText("things_pkey");
    h.refresh();
    h.clickText("Remove index"); // dimmed: the primary key's index
    await settle(bq, h);
    assert.deepEqual(tab.pendingIndexes.drops, []);
    h.press("Escape");
    await settle(bq, h);

    h.rightClickText("things_label_idx");
    h.refresh();
    h.clickText("Remove index");
    await settle(bq, h);
    h.clickWidget(`${tab.id}:footer:apply`);
    await untilShown(bq, h, "Indexes Updated");
    assert.deepEqual(indexRequests, [{ table: "things", schema: null, adds: [], drops: ["things_label_idx"] }]);
    assert.deepEqual(gridRows(h, tab, "indexes").map((r) => r[0]), ["things_pkey"]);
  } finally {
    h.close();
  }
});

test("+ on Relations adds a row; On Update and On Delete take only the driver's actions; Apply sends it", async () => {
  const { db, relationRequests } = editableDb();
  const { bq, h, tab } = await openStructure(db);
  try {
    pill(h, "Relations");
    clickButton(h, `${tab.id}:footer:add-column`);
    h.refresh();
    assert.deepEqual(gridRows(h, tab, "relations")[1], ["things_relation_2", "", "", "", "NO ACTION", "NO ACTION"]);
    assert.ok(cellBg(h, tab, "relations", 1));

    h.clickWidget(`${tab.id}:footer:apply`);
    await settle(bq, h);
    h.assertText("Column cannot be empty");
    assert.deepEqual(relationRequests, []);

    doubleClickCell(h, "Column", "things_relat");
    h.type("label");
    h.press("Enter");
    h.refresh();
    doubleClickCell(h, "FK Table", "things_relat");
    h.type("people");
    h.press("Enter");
    h.refresh();
    doubleClickCell(h, "FK Column", "things_relat");
    h.type("id");
    h.press("Enter");
    h.refresh();

    // A value that isn't one of the driver's actions is refused; a known one is stored in the driver's own spelling.
    editCell(h, "NO ACTION", h.locateAll("NO ACTION").length - 1);
    retype(h, "NO ACTION".length, "bogus");
    h.press("Enter");
    h.refresh();
    assert.equal(gridRows(h, tab, "relations")[1][5], "NO ACTION");
    editCell(h, "NO ACTION", h.locateAll("NO ACTION").length - 1);
    retype(h, "NO ACTION".length, "set null");
    h.press("Enter");
    h.refresh();
    assert.equal(gridRows(h, tab, "relations")[1][5], "SET NULL");

    h.clickWidget(`${tab.id}:footer:apply`);
    await untilShown(bq, h, "Relations Updated");
    assert.deepEqual(relationRequests, [
      {
        table: "things", schema: null, drops: [],
        adds: [{ name: "things_relation_2", column: "label", fkSchema: null, fkTable: "people", fkColumn: "id", onUpdate: "NO ACTION", onDelete: "SET NULL" }],
      },
    ]);
    assert.deepEqual(gridRows(h, tab, "relations").map((r) => r[0]), ["things_owner_fk", "things_relation_2"]);
  } finally {
    h.close();
  }
});

test("a relation is removed and restored from the row menu, and a failed Apply keeps it pending", async () => {
  const { db, relationRequests } = editableDb({ failRelation: "constraint is in use" });
  const { bq, h, tab } = await openStructure(db);
  try {
    pill(h, "Relations");
    h.rightClickText("things_owner_fk");
    h.refresh();
    h.clickText("Remove relation");
    await settle(bq, h);
    assert.deepEqual(tab.pendingRelations.drops, ["things_owner_fk"]);
    h.rightClickText("things_owner_fk");
    h.refresh();
    h.clickText("Restore relation");
    await settle(bq, h);
    assert.deepEqual(tab.pendingRelations.drops, []);

    h.rightClickText("things_owner_fk");
    h.refresh();
    h.clickText("Remove relation");
    await settle(bq, h);
    h.clickWidget(`${tab.id}:footer:apply`);
    await untilShown(bq, h, "constraint is in use");
    assert.deepEqual(tab.pendingRelations.drops, ["things_owner_fk"]);
    assert.equal(relationRequests.length, 1);
    h.assertText("Apply (1)");
  } finally {
    h.close();
  }
});

test("each pill keeps its own pending changes; Reset and Apply act on the pill showing", async () => {
  const { db, indexRequests } = editableDb();
  const { bq, h, tab } = await openStructure(db);
  try {
    pill(h, "Indexes");
    clickButton(h, `${tab.id}:footer:add-column`);
    h.refresh();
    assert.ok(h.find({ id: "tabs" }).tabs[bq.activeTabIndex].descriptor.is_dirty);

    pill(h, "Relations");
    h.assertNotText("Apply");
    assert.ok(h.find({ id: "tabs" }).tabs[bq.activeTabIndex].descriptor.is_dirty, "the tab is dirty while another pill has changes");
    clickButton(h, `${tab.id}:footer:add-column`);
    h.refresh();
    h.clickWidget(`${tab.id}:footer:reset`);
    await settle(bq, h);
    assert.equal(tab.pendingRelations.adds.length, 0);
    assert.equal(tab.pendingIndexes.adds.length, 1, "Reset left the Indexes pill alone");

    pill(h, "Indexes");
    h.assertText("Apply (1)", "things_index_3");
    assert.deepEqual(indexRequests, []);
  } finally {
    h.close();
  }
});

test("Copy SQL on an Indexes or Relations pill opens that pill's statements in a query tab", async () => {
  const { db, indexRequests } = editableDb();
  const { bq, h, tab } = await openStructure(db);
  try {
    pill(h, "Indexes");
    clickButton(h, `${tab.id}:footer:add-column`);
    h.refresh();
    editCell(h, "things_index_3");
    retype(h, "things_index_3".length, "things_copy");
    h.press("Enter");
    h.refresh();
    doubleClickCell(h, "Columns", "things_copy");
    h.type("label");
    h.press("Enter");
    h.refresh();
    h.clickWidget(`${tab.id}:footer:sql`);
    for (let i = 0; i < 100 && bq.tabs[bq.activeTabIndex].kind !== "query"; i++) await bq.app.drain(50);
    const query = bq.tabs[bq.activeTabIndex];
    assert.equal(query.kind, "query");
    assert.match(query.doc.getText(), /CREATE\s+INDEX/i);
    assert.match(query.doc.getText(), /things_copy/);
    assert.deepEqual(indexRequests, [], "the SQL alone changes nothing");
  } finally {
    h.close();
  }
});

test("a driver that can add indexes but not foreign keys: Relations' + is dimmed and a relation can't be removed", async () => {
  const { db } = editableDb({ alter: SQLITE_LIKE });
  const { bq, h, tab } = await openStructure(db);
  try {
    pill(h, "Relations");
    clickButton(h, `${tab.id}:footer:add-column`);
    h.refresh();
    assert.equal(tab.pendingRelations.adds.length, 0);

    h.rightClickText("things_owner_fk");
    h.refresh();
    h.clickText("Remove relation"); // dimmed
    await settle(bq, h);
    assert.deepEqual(tab.pendingRelations.drops, []);
    h.press("Escape");
    await settle(bq, h);

    pill(h, "Indexes");
    clickButton(h, `${tab.id}:footer:add-column`);
    h.refresh();
    assert.equal(tab.pendingIndexes.adds.length, 1);
  } finally {
    h.close();
  }
});

test("the Relations grid names a schema column where the driver does", async () => {
  const { db } = editableDb({ alter: { ...FULL, relationSchemas: true } });
  const { h, tab } = await openStructure(db);
  try {
    pill(h, "Relations");
    h.assertText("FK Schema");
    clickButton(h, `${tab.id}:footer:add-column`);
    h.refresh();
    assert.equal(gridRows(h, tab, "relations")[1].length, 7);
  } finally {
    h.close();
  }
});

test("a session that doesn't say what it can alter leaves Indexes and Relations read-only", async () => {
  const { db } = editableDb({ alter: undefined });
  const { h, tab } = await openStructure(db);
  try {
    for (const label of ["Indexes", "Relations"]) {
      pill(h, label);
      clickButton(h, `${tab.id}:footer:add-column`);
      h.refresh();
      h.assertNotText("Apply");
    }
    assert.equal(tab.pendingIndexes.adds.length + tab.pendingRelations.adds.length, 0);
  } finally {
    h.close();
  }
});
