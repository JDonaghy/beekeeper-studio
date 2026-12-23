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
