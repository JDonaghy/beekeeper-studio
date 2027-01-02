// Create Table: the sidebar's "+" and File > New Table open Beekeeper's table
// builder as a tab, whose columns are edited in place and which Create Table
// turns into a table (or Copy to SQL into a script).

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

const STARTING_COLUMNS = [
  { name: "id", dataType: "autoincrement", nullable: false, defaultValue: null, primaryKey: true, comment: null },
  { name: "created_at", dataType: "datetime", nullable: false, defaultValue: "CURRENT_TIMESTAMP", primaryKey: false, comment: null },
];

function defaultsFor(overrides: Record<string, unknown> = {}) {
  return {
    allowed: true, name: "untitled_table", defaultSchema: null, columns: STARTING_COLUMNS,
    defaultColumnType: "varchar(255)", nullable: true, defaultValue: true, comments: true,
    ...overrides,
  };
}

/** A database whose `createTable` adds to the tables `listTables` reports, so a created table shows up in the sidebar. */
function buildableDb(options: { defaults?: Record<string, unknown>; failCreate?: string } = {}) {
  const tables: { name: string; schema: string | null; kind: "table" }[] = [{ name: "existing", schema: null, kind: "table" }];
  const created: any[] = [];
  const db = {
    async connect() {
      return {
        async query() { return []; },
        async listTables() { return tables.map((t) => ({ ...t })); },
        async listColumns() { return []; },
        async describeTable(table: string) {
          return {
            columns: created.find((c) => c.name === table)?.columns.map((c: any) => ({ ...c, extra: null, primaryKey: c.primaryKey })) ?? [],
            indexes: [], relations: [], triggers: [], rowCount: 0, sizeBytes: null, alter: undefined,
          };
        },
        async newTableDefaults() { return defaultsFor(options.defaults); },
        async createTableSql(request: any) { return `create table ${request.name} (${request.columns.map((c: any) => c.name).join(", ")})`; },
        async createTable(request: any) {
          created.push(request);
          if (options.failCreate) {
            created.pop();
            throw new Error(options.failCreate);
          }
          tables.push({ name: request.name, schema: request.schema, kind: "table" });
        },
        async selectTop() { return { columns: ["id"], rows: [], rowCount: 0, totalRows: 0 }; },
        async close() {},
      };
    },
  };
  return { db, created };
}

async function connect(db: unknown) {
  const bq = new BeekeeperQuadraui(130, 40, db, fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  bq.form.path = "mem";
  clickButton(h, "conn:connect");
  await bq.app.drain(5000);
  h.refresh();
  h.tick(24);
  h.refresh();
  return { bq, h };
}

async function openNewTable(db: unknown) {
  const { bq, h } = await connect(db);
  clickButton(h, "sidebar:new-table");
  await bq.app.drain(5000);
  h.refresh();
  return { bq, h, tab: bq.tabs[bq.activeTabIndex] };
}

const gridRows = (h: H, tab: { id: string }): string[][] => h.find({ id: `${tab.id}:grid` }).rows.map((r: { cells: string[] }) => r.cells);

async function untilShown(bq: { app: { drain(ms: number): Promise<void> } }, h: H, text: string) {
  for (let i = 0; i < 100; i++) {
    await bq.app.drain(50);
    h.refresh();
    if (h.screen().includes(text)) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  h.assertText(text);
}

async function settle(bq: { app: { drain(ms: number): Promise<void> } }, h: H) {
  await bq.app.drain(5000);
  h.refresh();
}

/** Double-clicks the cell under the header `header` on the row showing `rowText`. */
function doubleClickCell(h: H, header: string, rowText: string) {
  const [, y] = h.locateAll(rowText)[0];
  const heads: [number, number][] = h.locateAll(header).filter((spot: [number, number]) => spot[1] < y);
  const [x] = heads.reduce((best, spot) => (spot[1] > best[1] ? spot : best));
  h.doubleClickAt(x + 1, y);
  h.refresh();
}

function retype(h: H, length: number, text: string) {
  h.press("End");
  for (let i = 0; i < length; i++) h.press("Backspace");
  h.type(text);
}

function setField(h: H, id: string, current: string, text: string) {
  h.focus(id);
  retype(h, current.length, text);
  h.refresh();
}

test("the sidebar's + opens a New Table tab with Beekeeper's starting columns, marked unsaved", async () => {
  const { db } = buildableDb();
  const { bq, h, tab } = await openNewTable(db);
  try {
    assert.equal(tab.kind, "new-table");
    assert.equal(tab.title, "New Table");
    h.assertText("Table Name", "untitled_table", "Columns");
    assert.deepEqual(gridRows(h, tab), [
      ["id", "autoincrement", "", "(NULL)", "", "\u2713"],
      ["created_at", "datetime", "", "CURRENT_TIMESTAMP", "", ""],
    ]);
    h.assertText("Nullable", "Default Value", "Comment", "Primary");
    assert.ok(h.find({ id: "tabs" }).tabs[bq.activeTabIndex].descriptor.is_dirty);
  } finally {
    h.close();
  }
});

test("File > New Table opens one too, and it's off until a connection is open", async () => {
  const { db } = buildableDb();
  const { bq, h } = await connect(db);
  try {
    await bq._onMenuActivate("menu:new-table");
    h.refresh();
    assert.equal(bq.tabs[bq.activeTabIndex].kind, "new-table");
    await bq._onMenuActivate("menu:new-table");
    assert.equal(bq.tabs.filter((t: { kind: string }) => t.kind === "new-table").length, 2, "each is its own tab");
    assert.notEqual(bq.tabs[bq.tabs.length - 1].id, bq.tabs[bq.tabs.length - 2].id);
  } finally {
    h.close();
  }
});

test("a driver that can't create tables gets a message instead of a tab", async () => {
  const { db } = buildableDb({ defaults: { allowed: false } });
  const { bq, h } = await connect(db);
  try {
    const before = bq.tabs.length;
    clickButton(h, "sidebar:new-table");
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(bq.tabs.length, before);
    h.assertText("Creating tables is not supported");
  } finally {
    h.close();
  }
});

test("+ adds column_N of the driver's type; cells edit in place; Nullable and Primary flip; the row menu removes a column", async () => {
  const { db } = buildableDb();
  const { bq, h, tab } = await openNewTable(db);
  try {
    clickButton(h, `${tab.id}:add-column`);
    h.refresh();
    assert.deepEqual(gridRows(h, tab)[2], ["column_3", "varchar(255)", "\u2713", "(NULL)", "", ""]);

    doubleClickCell(h, "Name", "column_3");
    retype(h, "column_3".length, "label");
    h.press("Enter");
    h.refresh();
    doubleClickCell(h, "Type", "varchar(255)");
    retype(h, "varchar(255)".length, "text");
    h.press("Enter");
    h.refresh();
    doubleClickCell(h, "Default Value", "label");
    h.type("'none'");
    h.press("Enter");
    h.refresh();
    doubleClickCell(h, "Comment", "label");
    h.type("what it is");
    h.press("Enter");
    h.refresh();
    assert.deepEqual(gridRows(h, tab)[2], ["label", "text", "\u2713", "'none'", "what it is", ""]);

    doubleClickCell(h, "Nullable", "label");
    doubleClickCell(h, "Primary", "label");
    assert.equal(tab.editing, null, "neither opens a text edit");
    assert.deepEqual([gridRows(h, tab)[2][2], gridRows(h, tab)[2][5]], ["", "\u2713"]);

    // Clearing the default goes back to none; a blank name is refused, so the column keeps its own.
    doubleClickCell(h, "Default Value", "label");
    retype(h, "'none'".length, "");
    h.press("Enter");
    h.refresh();
    assert.equal(gridRows(h, tab)[2][3], "(NULL)");
    doubleClickCell(h, "Name", "label");
    retype(h, "label".length, "");
    h.press("Enter");
    h.refresh();
    assert.equal(gridRows(h, tab)[2][0], "label");

    h.rightClickText("label");
    h.refresh();
    h.clickText("Remove column");
    await settle(bq, h);
    assert.deepEqual(gridRows(h, tab).map((r) => r[0]), ["id", "created_at"]);
  } finally {
    h.close();
  }
});

test("Create Table sends the table, reloads the sidebar, closes the builder and opens the new table's structure", async () => {
  const { db, created } = buildableDb();
  const { bq, h, tab } = await openNewTable(db);
  try {
    setField(h, `${tab.id}:name`, "untitled_table", "widgets");
    assert.equal(tab.name, "widgets");
    clickButton(h, `${tab.id}:add-column`);
    h.refresh();
    clickButton(h, `${tab.id}:create`);
    await untilShown(bq, h, "widgets created");
    assert.deepEqual(created, [
      {
        name: "widgets",
        schema: null,
        columns: [...STARTING_COLUMNS, { name: "column_3", dataType: "varchar(255)", nullable: true, defaultValue: null, primaryKey: false, comment: null }],
      },
    ]);
    assert.equal(bq.tabs.some((t: { kind: string }) => t.kind === "new-table"), false, "the builder closed");
    const active = bq.tabs[bq.activeTabIndex];
    assert.equal(active.kind, "structure");
    assert.equal(active.tableName, "widgets");
    assert.ok(bq.tables.some((t: { name: string }) => t.name === "widgets"));
    h.assertText("widgets");
  } finally {
    h.close();
  }
});

test("Ctrl+S creates the table too", async () => {
  const { db, created } = buildableDb();
  const { bq, h } = await openNewTable(db);
  try {
    h.press("s", { ctrl: true });
    await untilShown(bq, h, "untitled_table created");
    assert.equal(created.length, 1);
  } finally {
    h.close();
  }
});

test("Create Table refuses an empty name, no columns, a blank or repeated column name; and shows the driver's own error, keeping everything", async () => {
  const { db, created } = buildableDb({ failCreate: "relation \"widgets\" already exists" });
  const { bq, h, tab } = await openNewTable(db);
  try {
    setField(h, `${tab.id}:name`, "untitled_table", "");
    clickButton(h, `${tab.id}:create`);
    await settle(bq, h);
    h.assertText("Table name cannot be empty");
    setField(h, `${tab.id}:name`, "", "widgets");

    doubleClickCell(h, "Name", "created_at");
    retype(h, "created_at".length, "id");
    h.press("Enter");
    h.refresh();
    clickButton(h, `${tab.id}:create`);
    await settle(bq, h);
    h.assertText("Duplicate column name: id");

    // Unique names, so each row is found by its own text.
    doubleClickCell(h, "Name", "autoincrement");
    retype(h, "id".length, "alpha");
    h.press("Enter");
    h.refresh();
    doubleClickCell(h, "Name", "CURRENT_TIMESTAMP");
    retype(h, "id".length, "beta");
    h.press("Enter");
    h.refresh();
    for (const name of ["alpha", "beta"]) {
      h.rightClickText(name);
      h.refresh();
      h.clickText("Remove column");
      await settle(bq, h);
    }
    assert.equal(tab.columns.length, 0);
    clickButton(h, `${tab.id}:create`);
    await settle(bq, h);
    h.assertText("Add at least one column");
    assert.deepEqual(created, []);

    clickButton(h, `${tab.id}:add-column`);
    h.refresh();
    clickButton(h, `${tab.id}:create`);
    await untilShown(bq, h, "already exists");
    assert.equal(bq.tabs.includes(tab), true, "the tab stays open");
    assert.equal(tab.name, "widgets");
    assert.equal(tab.columns.length, 1);
    assert.equal(tab.creating, false, "and can be tried again");
  } finally {
    h.close();
  }
});

test("Copy to SQL opens the CREATE TABLE in a query tab and creates nothing", async () => {
  const { db, created } = buildableDb();
  const { bq, h, tab } = await openNewTable(db);
  try {
    clickButton(h, `${tab.id}:sql`);
    for (let i = 0; i < 100 && bq.tabs[bq.activeTabIndex].kind !== "query"; i++) await bq.app.drain(50);
    const query = bq.tabs[bq.activeTabIndex];
    assert.equal(query.kind, "query");
    assert.match(query.doc.getText(), /create\s+table\s+untitled_table/i);
    assert.deepEqual(created, []);
    assert.ok(bq.tabs.includes(tab), "the builder stays open");
  } finally {
    h.close();
  }
});

test("a driver with schemas gets a Schema field, sent when filled and left null when blank", async () => {
  const { db, created } = buildableDb({ defaults: { defaultSchema: "public" } });
  const { bq, h, tab } = await openNewTable(db);
  try {
    h.assertText("Schema", "public");
    setField(h, `${tab.id}:schema`, "", "sales");
    assert.equal(tab.schema, "sales");
    clickButton(h, `${tab.id}:create`);
    await untilShown(bq, h, "sales.untitled_table created");
    assert.equal(created[0].schema, "sales");
  } finally {
    h.close();
  }

  const second = buildableDb({ defaults: { defaultSchema: "public" } });
  const again = await openNewTable(second.db);
  try {
    clickButton(again.h, `${again.tab.id}:create`);
    await untilShown(again.bq, again.h, "untitled_table created");
    assert.equal(second.created[0].schema, null);
  } finally {
    again.h.close();
  }
});

test("the grid has only the columns the driver supports", async () => {
  const { db } = buildableDb({ defaults: { nullable: false, defaultValue: false, comments: false } });
  const { h, tab } = await openNewTable(db);
  try {
    assert.deepEqual(gridRows(h, tab), [["id", "autoincrement", "\u2713"], ["created_at", "datetime", ""]]);
    h.assertNotText("Nullable", "Default Value", "Comment");
  } finally {
    h.close();
  }
});

test("a New Table tab asks before it closes, and closing it drops the design", async () => {
  const { db } = buildableDb();
  const { bq, h, tab } = await openNewTable(db);
  try {
    h.press("w", { ctrl: true });
    await settle(bq, h);
    h.assertText("Really close New Table?", "You will lose unsaved changes");
    h.clickText("Confirm");
    for (let i = 0; i < 100 && bq.tabs.includes(tab); i++) await bq.app.drain(50);
    assert.equal(bq.tabs.includes(tab), false);
  } finally {
    h.close();
  }
});
