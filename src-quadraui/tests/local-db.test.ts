// The local DbService keeps the interface's wire rule: every result
// survives a JSON round trip unchanged, whatever type the driver returns.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createLocalDbService } = require("../services/local-db.ts");

test("local results are plain JSON data", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bq-localdb-"));
  const dbPath = path.join(dir, "fixture.sqlite");
  const { DatabaseSync } = require("node:sqlite");
  const fixture = new DatabaseSync(dbPath);
  fixture.exec("create table t (i integer, r real, s text, b blob, n text);" +
    "insert into t values (9007199254740993, 1.5, 'x', x'cafe', null);");
  fixture.close();
  const session = await createLocalDbService().connect({ client: "sqlite", path: dbPath });
  try {
    const results = await session.query("select i, r, s, b, n from t");
    assert.deepEqual(JSON.parse(JSON.stringify(results)), results);
    const [result] = results;
    assert.deepEqual(result.columns, ["i", "r", "s", "b", "n"]);
    assert.equal(result.rows[0][3], "cafe");
    assert.equal(result.rows[0][4], null);
    assert.equal(result.rowCount, 1);
  } finally {
    await session.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a missing file rejects with the driver's message", async () => {
  await assert.rejects(
    createLocalDbService().connect({ client: "sqlite", path: "/nonexistent/x.sqlite" }),
    /not found/i,
  );
});

async function withSchemaFixture(run: (session: import("../services/db.ts").DbSession) => Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bq-localdb-schema-"));
  const dbPath = path.join(dir, "fixture.sqlite");
  const { DatabaseSync } = require("node:sqlite");
  const fixture = new DatabaseSync(dbPath);
  fixture.exec(`
    create table widgets (id integer not null, name text, price real, primary key (id));
    create table line_items (order_id integer not null, widget_id integer not null, qty integer not null, primary key (order_id, widget_id));
    create view widget_names as select name from widgets;
    insert into widgets (id, name, price) values (1, 'nut', 0.5), (2, 'bolt', 0.75), (3, 'washer', 0.1);
    insert into line_items (order_id, widget_id, qty) values (1, 1, 10), (1, 2, 5), (2, 3, 2);
  `);
  fixture.close();
  const session = await createLocalDbService().connect({ client: "sqlite", path: dbPath });
  try {
    await run(session);
  } finally {
    await session.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("listTables returns tables and views with the right kind", async () => {
  await withSchemaFixture(async (session) => {
    const tables = await session.listTables();
    assert.deepEqual(JSON.parse(JSON.stringify(tables)), tables);
    const byName = Object.fromEntries(tables.map((t) => [t.name, t]));
    assert.equal(byName.widgets.kind, "table");
    assert.equal(byName.widgets.schema, null);
    assert.equal(byName.line_items.kind, "table");
    assert.equal(byName.widget_names.kind, "view");
    assert.equal(tables.length, 3);
  });
});

test("listColumns reports types, nullability and primary keys", async () => {
  await withSchemaFixture(async (session) => {
    const columns = await session.listColumns("widgets");
    assert.deepEqual(JSON.parse(JSON.stringify(columns)), columns);
    const byName = Object.fromEntries(columns.map((c) => [c.name, c]));
    assert.equal(byName.id.primaryKey, true);
    assert.equal(byName.id.nullable, false);
    assert.equal(byName.name.primaryKey, false);
    assert.equal(byName.name.nullable, true);
    assert.equal(byName.price.dataType, "REAL");

    const compositeKeyColumns = await session.listColumns("line_items");
    const compositeKeyByName = Object.fromEntries(compositeKeyColumns.map((c) => [c.name, c]));
    assert.equal(compositeKeyByName.order_id.primaryKey, true);
    assert.equal(compositeKeyByName.widget_id.primaryKey, true);
    assert.equal(compositeKeyByName.qty.primaryKey, false);
  });
});

test("selectTop pages through rows", async () => {
  await withSchemaFixture(async (session) => {
    const firstPage = await session.selectTop("widgets", {
      offset: 0,
      limit: 2,
      orderBy: [{ column: "id", direction: "ASC" }],
    });
    assert.deepEqual(JSON.parse(JSON.stringify(firstPage)), firstPage);
    assert.deepEqual(firstPage.columns, ["id", "name", "price"]);
    assert.equal(firstPage.rows.length, 2);
    // Integer columns arrive as BigInt from the driver and go through
    // `toCell`, which renders a BigInt as a decimal string.
    assert.deepEqual(firstPage.rows.map((r) => r[0]), ["1", "2"]);
    assert.equal(firstPage.totalRows, 3);

    const secondPage = await session.selectTop("widgets", {
      offset: 2,
      limit: 2,
      orderBy: [{ column: "id", direction: "ASC" }],
    });
    assert.equal(secondPage.rows.length, 1);
    assert.deepEqual(secondPage.rows[0], ["3", "washer", 0.1]);
    assert.equal(secondPage.totalRows, 3);
  });
});

test("selectTop on an unknown table rejects with the driver's message", async () => {
  await withSchemaFixture(async (session) => {
    await assert.rejects(
      session.selectTop("nope", { offset: 0, limit: 10 }),
      /no such table/i,
    );
  });
});

test("selectTop's builder-mode filters narrow both the page and the reported total", async () => {
  await withSchemaFixture(async (session) => {
    const page = await session.selectTop("widgets", {
      offset: 0,
      limit: 10,
      orderBy: [{ column: "id", direction: "ASC" }],
      filters: [{ field: "price", type: ">", value: "0.4" }],
    });
    assert.deepEqual(JSON.parse(JSON.stringify(page)), page);
    assert.deepEqual(page.rows.map((r) => r[1]), ["nut", "bolt"]);
    // The total is the filtered count, not the whole table's 3 rows.
    assert.equal(page.totalRows, 2);
  });
});

test("selectTop's builder-mode filters AND/OR-join multiple clauses", async () => {
  await withSchemaFixture(async (session) => {
    const andPage = await session.selectTop("widgets", {
      offset: 0,
      limit: 10,
      filters: [
        { field: "price", type: ">", value: "0.4" },
        { field: "name", type: "=", value: "bolt", op: "AND" },
      ],
    });
    assert.deepEqual(andPage.rows.map((r) => r[1]), ["bolt"]);
    assert.equal(andPage.totalRows, 1);

    const orPage = await session.selectTop("widgets", {
      offset: 0,
      limit: 10,
      orderBy: [{ column: "id", direction: "ASC" }],
      filters: [
        { field: "name", type: "=", value: "nut" },
        { field: "name", type: "=", value: "washer", op: "OR" },
      ],
    });
    assert.deepEqual(orPage.rows.map((r) => r[1]), ["nut", "washer"]);
    assert.equal(orPage.totalRows, 2);
  });
});

test("selectTop's builder-mode filters drop an incomplete row and support is-null/in", async () => {
  await withSchemaFixture(async (session) => {
    // A second, still-blank clause (the builder's own "Add filter" row
    // before a value is typed) is dropped rather than erroring.
    const page = await session.selectTop("widgets", {
      offset: 0,
      limit: 10,
      orderBy: [{ column: "id", direction: "ASC" }],
      filters: [
        { field: "name", type: "in", value: "nut,washer" },
        { field: "price", type: "=", value: "", op: "AND" },
      ],
    });
    assert.deepEqual(page.rows.map((r) => r[1]), ["nut", "washer"]);
    assert.equal(page.totalRows, 2);

    const nullPage = await session.selectTop("line_items", {
      offset: 0,
      limit: 10,
      filters: [{ field: "qty", type: "is not" }],
    });
    assert.equal(nullPage.totalRows, 3);
  });
});

test("selectTop's raw filter mode runs the WHERE-clause body verbatim", async () => {
  await withSchemaFixture(async (session) => {
    const page = await session.selectTop("widgets", {
      offset: 0,
      limit: 10,
      orderBy: [{ column: "id", direction: "ASC" }],
      filters: "price > 0.4",
    });
    assert.deepEqual(page.rows.map((r) => r[1]), ["nut", "bolt"]);
    assert.equal(page.totalRows, 2);
  });
});

test("selectTop treats an empty filter the same as no filter at all", async () => {
  await withSchemaFixture(async (session) => {
    const emptyArray = await session.selectTop("widgets", { offset: 0, limit: 10, filters: [] });
    assert.equal(emptyArray.totalRows, 3);
    const emptyRaw = await session.selectTop("widgets", { offset: 0, limit: 10, filters: "" });
    assert.equal(emptyRaw.totalRows, 3);
  });
});

test("describeTable reports columns, indexes, foreign keys, triggers and the row count", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bq-localdb-structure-"));
  const dbPath = path.join(dir, "fixture.sqlite");
  fs.copyFileSync(path.join(__dirname, "..", "test-data", "parity", "fixture.sqlite"), dbPath);
  const session = await createLocalDbService().connect({ client: "sqlite", path: dbPath });
  try {
    const orders = await session.describeTable("orders", null, "table");
    assert.deepEqual(JSON.parse(JSON.stringify(orders)), orders);
    assert.deepEqual(
      orders.columns.map((c: { name: string; primaryKey: boolean; nullable: boolean }) => [c.name, c.primaryKey, c.nullable]),
      [["id", true, true], ["customer_id", false, false], ["total_cents", false, false], ["status", false, false]],
    );
    const index = orders.indexes.find((i: { name: string }) => i.name === "orders_customer_status");
    assert.deepEqual(index, { name: "orders_customer_status", unique: false, primary: false, columns: "customer_id, status DESC" });
    assert.equal(orders.relations.length, 1);
    assert.equal(orders.relations[0].column, "customer_id");
    assert.equal(orders.relations[0].fkTable, "customers");
    assert.equal(orders.relations[0].fkColumn, "id");
    assert.equal(orders.triggers.length, 1);
    assert.equal(orders.triggers[0].name, "orders_status_check");
    assert.match(orders.triggers[0].sql, /^CREATE TRIGGER orders_status_check/i);
    assert.ok(orders.rowCount! > 0);
    assert.equal(orders.sizeBytes, null);

    const customers = await session.describeTable("customers", null, "table");
    assert.ok(customers.indexes.some((i: { name: string; unique: boolean }) => i.name === "customers_email" && i.unique));

    const view = await session.describeTable("recent_orders", null, "view");
    assert.deepEqual(view.columns.map((c: { name: string }) => c.name), ["order_id", "customer_name", "total_cents", "status"]);
    assert.deepEqual([view.indexes, view.relations, view.triggers, view.rowCount], [[], [], [], null]);
  } finally {
    await session.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("applyChanges inserts and deletes in one transaction, and applies none of them when one fails", async () => {
  await withSchemaFixture(async (session) => {
    await session.applyChanges({
      inserts: [
        { table: "widgets", data: [{ name: "screw", price: 1.25 }] },
        { table: "widgets", data: [{}] },
      ],
      updates: [],
      deletes: [{ table: "widgets", primaryKeys: [{ column: "id", value: 2 }] }],
    });
    const [after] = await session.query("select id, name, price from widgets order by id");
    // Integer columns come back as strings, which keeps a 64-bit value exact.
    assert.deepEqual(after.rows, [["1", "nut", 0.5], ["3", "washer", 0.1], ["4", "screw", 1.25], ["5", null, null]]);

    // A delete that matches, then an insert the NOT NULL column refuses: nothing is applied.
    await assert.rejects(
      session.applyChanges({
        inserts: [{ table: "line_items", data: [{ order_id: 9 }] }],
        updates: [],
        deletes: [{ table: "widgets", primaryKeys: [{ column: "id", value: 1 }] }],
      }),
      /NOT NULL/i,
    );
    const [unchanged] = await session.query("select count(*) as n from widgets");
    assert.equal(Number(unchanged.rows[0][0]), 4);

    // A key read back from a page is that string form, and still matches.
    await session.applyChanges({ inserts: [], updates: [], deletes: [{ table: "widgets", primaryKeys: [{ column: "id", value: "3" }] }] });
    const [keyed] = await session.query("select id from widgets order by id");
    assert.deepEqual(keyed.rows, [["1"], ["4"], ["5"]]);
  });
});

test("exportTable writes each format through Beekeeper's exporters, honouring a filter", async () => {
  await withSchemaFixture(async (session) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bq-export-"));
    try {
      const base = { table: "widgets", chunkSize: 2, deleteOnAbort: true };
      const progress: { exported: number; total: number | null }[] = [];
      const csv = path.join(dir, "w.csv");
      const outcome = await session.exportTable(
        { ...base, format: "csv", filePath: csv, outputOptions: { header: true, delimiter: "," } },
        (p) => progress.push(p),
      ).done;
      assert.deepEqual(outcome, { status: "completed", exported: 3 });
      assert.equal(fs.readFileSync(csv, "utf8"), "id,name,price\n1,nut,0.5\n2,bolt,0.75\n3,washer,0.1\n");
      assert.ok(progress.length >= 2, "progress after each chunk");
      assert.equal(progress[progress.length - 1].exported, 3);

      const json = path.join(dir, "w.json");
      await session.exportTable({ ...base, format: "json", filePath: json, outputOptions: { prettyprint: false }, filters: [{ field: "price", type: ">", value: "0.2" }] }).done;
      assert.deepEqual(JSON.parse(fs.readFileSync(json, "utf8")).map((r: { name: string }) => r.name), ["nut", "bolt"]);

      const jsonl = path.join(dir, "w.jsonl");
      await session.exportTable({ ...base, format: "jsonl", filePath: jsonl, outputOptions: {}, filters: "name = 'bolt'" }).done;
      assert.deepEqual(fs.readFileSync(jsonl, "utf8").trim().split("\n").map((l: string) => JSON.parse(l).name), ["bolt"]);

      const sql = path.join(dir, "w.sql");
      await session.exportTable({ ...base, format: "sql", filePath: sql, outputOptions: { createTable: false, schema: false, preserveColumnOrder: true } }).done;
      assert.match(fs.readFileSync(sql, "utf8"), /insert into `widgets` \(`id`, `name`, `price`\) values \(1, 'nut', 0\.5\)/);

      // A table that doesn't exist fails with the driver's message and leaves no file.
      const missing = path.join(dir, "missing.csv");
      const failed = await session.exportTable({ ...base, table: "nope", format: "csv", filePath: missing, outputOptions: { header: true, delimiter: "," } }).done;
      assert.equal(failed.status, "error");
      assert.match(failed.error!, /no such table/i);
      assert.equal(fs.existsSync(missing), false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

test("create script, rename, duplicate, truncate and drop work on a real SQLite file", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bq-localdb-"));
  const dbPath = path.join(dir, "fixture.sqlite");
  const { DatabaseSync } = require("node:sqlite");
  const fixture = new DatabaseSync(dbPath);
  fixture.exec("create table t (id integer primary key, name text);" +
    "insert into t values (1, 'a'), (2, 'b');" +
    "create view v as select name from t;");
  fixture.close();
  const session = await createLocalDbService().connect({ client: "sqlite", path: dbPath });
  const names = async () => (await session.listTables()).map((t: { name: string }) => t.name).sort();
  const count = async (table: string) => Number((await session.query(`select count(*) as n from "${table}"`))[0].rows[0][0]);
  try {
    assert.match(await session.createScript("t", null, "table"), /CREATE TABLE "?t"?/i);
    assert.match(await session.createScript("v", null, "view"), /CREATE VIEW v/i);

    await session.duplicateTable("t", "t_copy", null);
    assert.deepEqual(await names(), ["t", "t_copy", "v"]);
    assert.equal(await count("t_copy"), 2);

    await session.renameElement("t_copy", "t_renamed", null, "table");
    assert.deepEqual(await names(), ["t", "t_renamed", "v"]);

    // SQLite can't rename a view; the client refuses, and the view survives.
    await assert.rejects(session.renameElement("v", "v2", null, "view"));
    assert.ok((await names()).includes("v"));

    await session.truncateTable("t_renamed", null);
    assert.equal(await count("t_renamed"), 0);
    assert.equal(await count("t"), 2);

    await session.dropElement("t_renamed", null, "table");
    await session.dropElement("v", null, "view");
    assert.deepEqual(await names(), ["t"]);
  } finally {
    await session.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("alterTable renames, adds and drops columns on a real SQLite file, and describeTable says what SQLite can alter", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bq-localdb-"));
  const dbPath = path.join(dir, "fixture.sqlite");
  const { DatabaseSync } = require("node:sqlite");
  const fixture = new DatabaseSync(dbPath);
  fixture.exec("create table t (id integer primary key, name text, spare text);insert into t values (1, 'a', 'x');");
  fixture.close();
  const session = await createLocalDbService().connect({ client: "sqlite", path: dbPath });
  const columns = async () => (await session.describeTable("t", null, "table")).columns.map((c: { name: string }) => c.name);
  try {
    const { alter } = await session.describeTable("t", null, "table");
    assert.equal(alter.renameColumn, true);
    assert.equal(alter.addColumn, true);
    assert.equal(alter.dropColumn, true);
    assert.equal(alter.alterColumn, false); // SQLite can't change a column's type, nullability or default
    assert.ok(alter.defaultColumnType);

    const request = {
      table: "t",
      schema: null,
      edits: [{ column: "name", name: "title" }],
      adds: [{ name: "score", dataType: "integer", nullable: true, defaultValue: null }],
      drops: ["spare"],
    };
    const sql = await session.alterTableSql(request);
    assert.match(sql, /RENAME COLUMN/i);
    assert.match(sql, /ADD COLUMN/i);
    assert.match(sql, /DROP COLUMN/i);
    assert.deepEqual(await columns(), ["id", "name", "spare"]); // the SQL alone changes nothing

    await session.alterTable(request);
    assert.deepEqual(await columns(), ["id", "title", "score"]);
    assert.equal((await session.query("select title from t"))[0].rows[0][0], "a");
  } finally {
    await session.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("alterIndex adds and drops indexes on a real SQLite file; alterRelation builds the SQL and SQLite refuses to run it", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bq-localdb-"));
  const dbPath = path.join(dir, "fixture.sqlite");
  const { DatabaseSync } = require("node:sqlite");
  const fixture = new DatabaseSync(dbPath);
  fixture.exec("create table t (id integer primary key, name text, qty integer);" +
    "create table owners (id integer primary key);" +
    "create index t_old on t (qty);");
  fixture.close();
  const session = await createLocalDbService().connect({ client: "sqlite", path: dbPath });
  const indexes = async () => (await session.describeTable("t", null, "table")).indexes;
  try {
    const { alter } = await session.describeTable("t", null, "table");
    assert.equal(alter.addIndex, true);
    assert.equal(alter.dropIndex, true);
    assert.equal(alter.indexDesc, true);
    assert.equal(alter.addRelation, false); // SQLite can't add or drop a constraint after the table exists
    assert.equal(alter.dropRelation, false);
    assert.equal(alter.relationSchemas, false);
    assert.ok(alter.constraintActions.includes("CASCADE"));

    const request = {
      table: "t",
      schema: null,
      adds: [{ name: "t_name_qty", unique: true, columns: [{ name: "name", desc: false }, { name: "qty", desc: true }] }],
      drops: ["t_old"],
    };
    const sql = await session.alterIndexSql(request);
    assert.match(sql, /CREATE\s+UNIQUE\s+INDEX/i);
    assert.match(sql, /DROP INDEX/i);
    assert.ok((await indexes()).some((i: { name: string }) => i.name === "t_old"), "the SQL alone changes nothing");

    await session.alterIndex(request);
    const after = await indexes();
    assert.ok(!after.some((i: { name: string }) => i.name === "t_old"));
    const created = after.find((i: { name: string }) => i.name === "t_name_qty");
    assert.equal(created.unique, true);
    assert.equal(created.columns, "name, qty DESC");

    const relation = {
      table: "t",
      schema: null,
      adds: [{ name: "t_owner", column: "qty", fkSchema: null, fkTable: "owners", fkColumn: "id", onUpdate: "NO ACTION", onDelete: "CASCADE" }],
      drops: [],
    };
    const relationSql = await session.alterRelationSql(relation);
    assert.match(relationSql, /ADD CONSTRAINT "?t_owner"?/i);
    assert.match(relationSql, /REFERENCES "?owners"?/i);
    assert.match(relationSql, /ON DELETE CASCADE/i);
    await assert.rejects(session.alterRelation(relation));
  } finally {
    await session.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("createTable: newTableDefaults says what a new table starts from; createTableSql and createTable build and run Beekeeper's CREATE TABLE on a real SQLite file", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bq-localdb-"));
  const dbPath = path.join(dir, "empty.sqlite");
  const { DatabaseSync } = require("node:sqlite");
  new DatabaseSync(dbPath).close();
  const session = await createLocalDbService().connect({ client: "sqlite", path: dbPath });
  try {
    const defaults = await session.newTableDefaults();
    assert.equal(defaults.allowed, true);
    assert.equal(defaults.name, "untitled_table");
    assert.equal(defaults.defaultSchema, null);
    assert.deepEqual(defaults.columns.map((c) => [c.name, c.dataType, c.nullable, c.primaryKey]), [
      ["id", "autoincrement", false, true],
      ["created_at", "datetime", false, false],
    ]);
    assert.equal(defaults.columns[1].defaultValue, "CURRENT_TIMESTAMP");
    assert.deepEqual([defaults.nullable, defaults.defaultValue, defaults.comments], [true, true, false]); // SQLite has no column comments

    const request = {
      name: "widgets",
      schema: null,
      columns: [
        ...defaults.columns,
        { name: "label", dataType: "text", nullable: true, defaultValue: null, primaryKey: false, comment: null },
      ],
    };
    const sql = await session.createTableSql(request);
    assert.match(sql, /create table `widgets`/i);
    assert.match(sql, /`label` text/);
    assert.deepEqual((await session.listTables()).map((t) => t.name), [], "the SQL alone creates nothing");

    await session.createTable(request);
    // An autoincrement column makes SQLite add its own sqlite_sequence table too.
    assert.deepEqual((await session.listTables()).map((t) => t.name).filter((n) => n !== "sqlite_sequence"), ["widgets"]);
    const structure = await session.describeTable("widgets", null, "table");
    assert.deepEqual(structure.columns.map((c) => c.name), ["id", "created_at", "label"]);

    await assert.rejects(session.createTable(request), /already exists/i);
  } finally {
    await session.close();
  }
});

test("selectTopSql writes the first 100 rows' query, and it runs", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bq-localdb-"));
  const dbPath = path.join(dir, "top.sqlite");
  const { DatabaseSync } = require("node:sqlite");
  const fixture = new DatabaseSync(dbPath);
  fixture.exec("create table t (id integer primary key, name text); insert into t values (1, 'a');");
  fixture.close();
  const session = await createLocalDbService().connect({ client: "sqlite", path: dbPath });
  try {
    const sql = await session.selectTopSql("t", null, ["id", "name"]);
    assert.match(sql, /select/i);
    assert.match(sql, /limit 100/i);
    assert.deepEqual((await session.query(sql))[0].rows.map((r) => [Number(r[0]), r[1]]), [[1, "a"]]);
  } finally {
    await session.close();
  }
});
