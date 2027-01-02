// The local DbService's PostgreSQL driver, exercised against a throwaway
// Postgres: `PGHOST` (and friends) point at a CI service container when
// set; otherwise this starts one with Docker, if Docker is available, and
// tears it down afterwards. With neither, every test here skips with a
// clear message instead of failing.

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createLocalDbService } = require("../services/local-db.ts");
import type { DbSession, ServerConnectionSpec } from "../services/db.ts";

type PgSpec = ServerConnectionSpec;

let dbConfig: PgSpec | null = null;
let skipReason = "";
let startedContainerName: string | null = null;

function configFromEnv(): PgSpec | null {
  if (!process.env.PGHOST) return null;
  return {
    client: "postgresql",
    host: process.env.PGHOST,
    port: Number(process.env.PGPORT ?? 5432),
    user: process.env.PGUSER ?? "postgres",
    password: process.env.PGPASSWORD ?? "postgres",
    database: process.env.PGDATABASE ?? "postgres",
  };
}

function dockerAvailable(): boolean {
  try {
    execFileSync("docker", ["info"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

async function startDockerPostgres(): Promise<PgSpec> {
  const name = `bq-pg-test-${process.pid}`;
  execFileSync(
    "docker",
    [
      "run", "-d", "--name", name,
      "-e", "POSTGRES_PASSWORD=postgres",
      "-e", "POSTGRES_USER=postgres",
      "-e", "POSTGRES_DB=postgres",
      "-p", "127.0.0.1::5432",
      "postgres:16-alpine",
    ],
    { stdio: "ignore" },
  );
  startedContainerName = name;
  const portMapping = execFileSync("docker", ["port", name, "5432/tcp"]).toString().trim().split("\n")[0];
  const port = Number(portMapping.split(":").pop());
  return { client: "postgresql", host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" };
}

async function waitUntilReady(config: PgSpec, attempts: number): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    try {
      const session = await createLocalDbService().connect(config);
      await session.close();
      return true;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  return false;
}

before(async () => {
  const fromEnv = configFromEnv();
  if (fromEnv) {
    dbConfig = (await waitUntilReady(fromEnv, 10)) ? fromEnv : null;
    if (!dbConfig) skipReason = `Could not reach Postgres at ${fromEnv.host}:${fromEnv.port} (from PGHOST/PGPORT).`;
    return;
  }

  if (!dockerAvailable()) {
    skipReason = "No PGHOST set and Docker isn't available locally; skipping the PostgreSQL driver tests.";
    return;
  }

  const started = await startDockerPostgres();
  dbConfig = (await waitUntilReady(started, 30)) ? started : null;
  if (!dbConfig) skipReason = "Started a local Postgres container with Docker, but it never became ready.";
});

after(async () => {
  if (!startedContainerName) return;
  try {
    execFileSync("docker", ["rm", "-f", startedContainerName], { stdio: "ignore" });
  } catch {
    // best effort; a leaked throwaway container isn't worth failing the run over.
  }
});

/** Skips `fn` (with `skipReason`) when no Postgres is available; otherwise
 * runs it against a fresh schema, torn down afterward either way. */
function pgTest(name: string, schema: string, setupSql: string, fn: (session: DbSession) => Promise<void>) {
  test(name, async (t) => {
    if (!dbConfig) {
      t.skip(skipReason);
      return;
    }
    const session = await createLocalDbService().connect(dbConfig);
    try {
      await session.query(`drop schema if exists ${schema} cascade; create schema ${schema};`);
      await session.query(setupSql);
      await fn(session);
    } finally {
      await session.query(`drop schema if exists ${schema} cascade;`).catch(() => {});
      await session.close();
    }
  });
}

pgTest(
  "query results survive a JSON round trip and cover each non-JSON type family",
  "bq_pg_types",
  `
    create table bq_pg_types.widgets (
      id bigint primary key,
      price numeric(10,2),
      tags text[],
      meta jsonb,
      made_at timestamptz,
      photo bytea
    );
    insert into bq_pg_types.widgets values (
      9223372036854775807,
      12.50,
      ARRAY['a','b'],
      '{"x":1}'::jsonb,
      '2024-01-02 03:04:05+00',
      '\\xcafe'::bytea
    );
  `,
  async (session) => {
    const [result] = await session.query("select * from bq_pg_types.widgets");
    assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
    const row = Object.fromEntries(result.columns.map((c, i) => [c, result.rows[0][i]]));
    // bigint near 2^63: rendered as a decimal string, no precision loss.
    assert.equal(row.id, "9223372036854775807");
    // numeric: pre-stringified by the driver.
    assert.equal(row.price, "12.50");
    // array: not JSON from Postgres' point of view, re-stringified to JSON text.
    assert.equal(row.tags, '["a","b"]');
    // jsonb: already a parsed object/array, re-stringified to JSON text.
    assert.equal(row.meta, '{"x":1}');
    // timestamptz: left as text, not parsed into a JS Date.
    assert.equal(row.made_at, "2024-01-02 03:04:05+00");
    // bytea: hex-encoded the same way as SQLite's blob.
    assert.equal(row.photo, "cafe");
  },
);

pgTest(
  "listTables reports real schemas",
  "bq_pg_schema",
  `
    create table bq_pg_schema.widgets (id int primary key);
    create view bq_pg_schema.widget_names as select id from bq_pg_schema.widgets;
  `,
  async (session) => {
    const tables = await session.listTables();
    assert.deepEqual(JSON.parse(JSON.stringify(tables)), tables);
    const widgets = tables.find((t) => t.name === "widgets" && t.schema === "bq_pg_schema");
    assert.ok(widgets, "expected a widgets table in bq_pg_schema");
    assert.equal(widgets.kind, "table");
    const view = tables.find((t) => t.name === "widget_names" && t.schema === "bq_pg_schema");
    assert.ok(view, "expected a widget_names view in bq_pg_schema");
    assert.equal(view.kind, "view");
  },
);

pgTest(
  "listColumns reports types, nullability and primary keys",
  "bq_pg_columns",
  `
    create table bq_pg_columns.widgets (id int not null, name text, price numeric(10,2), primary key (id));
    create table bq_pg_columns.line_items (order_id int not null, widget_id int not null, qty int not null, primary key (order_id, widget_id));
  `,
  async (session) => {
    const columns = await session.listColumns("widgets", "bq_pg_columns");
    assert.deepEqual(JSON.parse(JSON.stringify(columns)), columns);
    const byName = Object.fromEntries(columns.map((c) => [c.name, c]));
    assert.equal(byName.id.primaryKey, true);
    assert.equal(byName.id.nullable, false);
    assert.equal(byName.name.primaryKey, false);
    assert.equal(byName.name.nullable, true);

    const compositeColumns = await session.listColumns("line_items", "bq_pg_columns");
    const compositeByName = Object.fromEntries(compositeColumns.map((c) => [c.name, c]));
    assert.equal(compositeByName.order_id.primaryKey, true);
    assert.equal(compositeByName.widget_id.primaryKey, true);
    assert.equal(compositeByName.qty.primaryKey, false);
  },
);

pgTest(
  "selectTop pages through rows in a schema",
  "bq_pg_select",
  `
    create table bq_pg_select.widgets (id int primary key, name text);
    insert into bq_pg_select.widgets (id, name) values (1, 'nut'), (2, 'bolt'), (3, 'washer');
  `,
  async (session) => {
    const firstPage = await session.selectTop("widgets", {
      offset: 0,
      limit: 2,
      orderBy: [{ column: "id", direction: "ASC" }],
      schema: "bq_pg_select",
    });
    assert.deepEqual(JSON.parse(JSON.stringify(firstPage)), firstPage);
    assert.deepEqual(firstPage.columns, ["id", "name"]);
    assert.deepEqual(firstPage.rows, [[1, "nut"], [2, "bolt"]]);
    assert.equal(firstPage.totalRows, 3);

    const secondPage = await session.selectTop("widgets", {
      offset: 2,
      limit: 2,
      orderBy: [{ column: "id", direction: "ASC" }],
      schema: "bq_pg_select",
    });
    assert.deepEqual(secondPage.rows, [[3, "washer"]]);
    assert.equal(secondPage.totalRows, 3);
  },
);

pgTest(
  "selectTop's builder-mode filters narrow both the page and the reported total",
  "bq_pg_filter",
  `
    create table bq_pg_filter.widgets (id int primary key, name text, price numeric(10,2));
    insert into bq_pg_filter.widgets (id, name, price) values (1, 'nut', 0.5), (2, 'bolt', 0.75), (3, 'washer', 0.1);
  `,
  async (session) => {
    const page = await session.selectTop("widgets", {
      offset: 0,
      limit: 10,
      orderBy: [{ column: "id", direction: "ASC" }],
      schema: "bq_pg_filter",
      filters: [{ field: "price", type: ">", value: "0.4" }],
    });
    assert.deepEqual(JSON.parse(JSON.stringify(page)), page);
    assert.deepEqual(page.rows.map((r) => r[1]), ["nut", "bolt"]);
    // The total is the filtered count, not the whole table's 3 rows.
    assert.equal(page.totalRows, 2);
  },
);

pgTest(
  "selectTop's builder-mode filters AND/OR-join multiple clauses",
  "bq_pg_filter_join",
  `
    create table bq_pg_filter_join.widgets (id int primary key, name text, price numeric(10,2));
    insert into bq_pg_filter_join.widgets (id, name, price) values (1, 'nut', 0.5), (2, 'bolt', 0.75), (3, 'washer', 0.1);
  `,
  async (session) => {
    const andPage = await session.selectTop("widgets", {
      offset: 0,
      limit: 10,
      schema: "bq_pg_filter_join",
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
      schema: "bq_pg_filter_join",
      filters: [
        { field: "name", type: "=", value: "nut" },
        { field: "name", type: "=", value: "washer", op: "OR" },
      ],
    });
    assert.deepEqual(orPage.rows.map((r) => r[1]), ["nut", "washer"]);
    assert.equal(orPage.totalRows, 2);
  },
);

pgTest(
  "selectTop's builder-mode filters drop an incomplete row and support is-null/in",
  "bq_pg_filter_misc",
  `
    create table bq_pg_filter_misc.widgets (id int primary key, name text, price numeric(10,2));
    insert into bq_pg_filter_misc.widgets (id, name, price) values (1, 'nut', 0.5), (2, 'bolt', 0.75), (3, 'washer', 0.1);
    create table bq_pg_filter_misc.line_items (order_id int not null, widget_id int not null, qty int not null, primary key (order_id, widget_id));
    insert into bq_pg_filter_misc.line_items (order_id, widget_id, qty) values (1, 1, 10), (1, 2, 5), (2, 3, 2);
  `,
  async (session) => {
    const page = await session.selectTop("widgets", {
      offset: 0,
      limit: 10,
      orderBy: [{ column: "id", direction: "ASC" }],
      schema: "bq_pg_filter_misc",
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
      schema: "bq_pg_filter_misc",
      filters: [{ field: "qty", type: "is not" }],
    });
    assert.equal(nullPage.totalRows, 3);
  },
);

pgTest(
  "selectTop's raw filter mode runs the WHERE-clause body verbatim, and an empty filter means none at all",
  "bq_pg_filter_raw",
  `
    create table bq_pg_filter_raw.widgets (id int primary key, name text, price numeric(10,2));
    insert into bq_pg_filter_raw.widgets (id, name, price) values (1, 'nut', 0.5), (2, 'bolt', 0.75), (3, 'washer', 0.1);
  `,
  async (session) => {
    const page = await session.selectTop("widgets", {
      offset: 0,
      limit: 10,
      orderBy: [{ column: "id", direction: "ASC" }],
      schema: "bq_pg_filter_raw",
      filters: "price > 0.4",
    });
    assert.deepEqual(page.rows.map((r) => r[1]), ["nut", "bolt"]);
    assert.equal(page.totalRows, 2);

    const emptyRaw = await session.selectTop("widgets", { offset: 0, limit: 10, schema: "bq_pg_filter_raw", filters: "" });
    assert.equal(emptyRaw.totalRows, 3);
  },
);

test("a bad password rejects with the driver's message", async (t) => {
  if (!dbConfig) {
    t.skip(skipReason);
    return;
  }
  await assert.rejects(
    createLocalDbService().connect({ ...dbConfig, password: "definitely-wrong" }),
    /password authentication failed/i,
  );
});

pgTest(
  "alterTable renames, retypes, re-defaults, adds and drops columns, and describeTable says Postgres can alter them all",
  "bq_pg_alter",
  `create table bq_pg_alter.things (id integer primary key, label text, qty integer, spare text);`,
  async (session) => {
    const structure = await session.describeTable("things", "bq_pg_alter", "table");
    const { renameColumn, alterColumn, addColumn, dropColumn } = structure.alter!;
    assert.deepEqual({ renameColumn, alterColumn, addColumn, dropColumn }, { renameColumn: true, alterColumn: true, addColumn: true, dropColumn: true });

    const request = {
      table: "things",
      schema: "bq_pg_alter",
      edits: [
        { column: "label", name: "title", nullable: false, defaultValue: "'untitled'" },
        { column: "qty", dataType: "bigint" },
      ],
      adds: [{ name: "score", dataType: "integer", nullable: true, defaultValue: null }],
      drops: ["spare"],
    };
    const sql = await session.alterTableSql(request);
    assert.match(sql, /RENAME COLUMN/i);
    assert.match(sql, /ADD COLUMN/i);
    assert.match(sql, /DROP COLUMN/i);

    await session.alterTable(request);
    const after = await session.describeTable("things", "bq_pg_alter", "table");
    assert.deepEqual(after.columns.map((c) => c.name), ["id", "title", "qty", "score"]);
    const byName = Object.fromEntries(after.columns.map((c) => [c.name, c]));
    assert.equal(byName.title.nullable, false);
    assert.ok(byName.title.defaultValue?.includes("untitled"));
    // Postgres reports bigint as int8(64,0) through Beekeeper's column listing; it was integer (int4) before.
    assert.match(byName.qty.dataType, /^(bigint|int8)/i);
  },
);

pgTest(
  "alterIndex and alterRelation add and drop indexes and foreign keys, and describeTable says Postgres can do both",
  "bq_pg_keys",
  `
    create table bq_pg_keys.owners (id integer primary key);
    create table bq_pg_keys.things (id integer primary key, owner_id integer, label text);
    create index things_label_idx on bq_pg_keys.things (label);
  `,
  async (session) => {
    const { alter } = await session.describeTable("things", "bq_pg_keys", "table");
    assert.equal(alter?.addIndex, true);
    assert.equal(alter?.dropIndex, true);
    assert.equal(alter?.addRelation, true);
    assert.equal(alter?.dropRelation, true);
    assert.equal(alter?.relationSchemas, true);
    assert.ok(alter?.constraintActions.includes("CASCADE"));

    const indexRequest = {
      table: "things",
      schema: "bq_pg_keys",
      adds: [{ name: "things_owner_label", unique: false, columns: [{ name: "owner_id", desc: false }, { name: "label", desc: true }] }],
      drops: ["things_label_idx"],
    };
    await session.alterIndex(indexRequest);
    const indexes = (await session.describeTable("things", "bq_pg_keys", "table")).indexes.map((i) => i.name);
    assert.ok(indexes.includes("things_owner_label"));
    assert.ok(!indexes.includes("things_label_idx"));

    const relationRequest = {
      table: "things",
      schema: "bq_pg_keys",
      adds: [{ name: "things_owner_fk", column: "owner_id", fkSchema: "bq_pg_keys", fkTable: "owners", fkColumn: "id", onUpdate: "NO ACTION", onDelete: "CASCADE" }],
      drops: [],
    };
    await session.alterRelation(relationRequest);
    const relations = (await session.describeTable("things", "bq_pg_keys", "table")).relations;
    assert.deepEqual(relations.map((r) => [r.name, r.column, r.fkTable, r.fkColumn, r.onDelete]), [["things_owner_fk", "owner_id", "owners", "id", "CASCADE"]]);

    await session.alterRelation({ table: "things", schema: "bq_pg_keys", adds: [], drops: ["things_owner_fk"] });
    assert.deepEqual((await session.describeTable("things", "bq_pg_keys", "table")).relations, []);
  },
);

pgTest(
  "createTable builds and runs Beekeeper's CREATE TABLE in a schema, and newTableDefaults names the default schema",
  "bq_pg_create",
  `select 1`,
  async (session) => {
    const defaults = await session.newTableDefaults();
    assert.equal(defaults.allowed, true);
    assert.ok(defaults.defaultSchema, "Postgres has a default schema"); // usually public; depends on the search_path
    assert.deepEqual([defaults.nullable, defaults.defaultValue, defaults.comments], [true, true, true]);

    const request = {
      name: "made",
      schema: "bq_pg_create",
      columns: [
        ...defaults.columns,
        { name: "label", dataType: "text", nullable: true, defaultValue: null, primaryKey: false, comment: "what it is" },
      ],
    };
    const sql = await session.createTableSql(request);
    assert.match(sql, /create table "bq_pg_create"\."made"/i);
    assert.match(sql, /"id" serial/);

    await session.createTable(request);
    const structure = await session.describeTable("made", "bq_pg_create", "table");
    assert.deepEqual(structure.columns.map((c) => c.name), ["id", "created_at", "label"]);
    assert.equal(structure.columns.find((c) => c.name === "id")?.primaryKey, true);
    assert.equal(structure.columns.find((c) => c.name === "label")?.comment, "what it is");

    await assert.rejects(session.createTable(request), /already exists/i);
  },
);
