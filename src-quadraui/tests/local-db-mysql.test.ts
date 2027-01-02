// The local DbService's MySQL driver, exercised against a throwaway MySQL:
// `MYHOST` (and friends) point at a CI service container when set;
// otherwise this starts one with Docker, if Docker is available, and tears
// it down afterwards. With neither, every test here skips with a clear
// message instead of failing.
//
// A MySQL "schema" is a database, and a session is bound to the one it
// connected to, so these tests use tables (every `schema` argument is
// `null`), each test naming its own and dropping them afterwards.

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createLocalDbService } = require("../services/local-db.ts");
import type { DbSession, ServerConnectionSpec } from "../services/db.ts";

let dbConfig: ServerConnectionSpec | null = null;
let skipReason = "";
let startedContainerName: string | null = null;

function configFromEnv(): ServerConnectionSpec | null {
  if (!process.env.MYHOST) return null;
  return {
    client: "mysql",
    host: process.env.MYHOST,
    port: Number(process.env.MYPORT ?? 3306),
    user: process.env.MYUSER ?? "root",
    password: process.env.MYPASSWORD ?? "mysql",
    database: process.env.MYDATABASE ?? "bq",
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

async function startDockerMysql(): Promise<ServerConnectionSpec> {
  const name = `bq-my-test-${process.pid}`;
  execFileSync(
    "docker",
    ["run", "-d", "--name", name, "-e", "MYSQL_ROOT_PASSWORD=mysql", "-e", "MYSQL_DATABASE=bq", "-p", "127.0.0.1::3306", "mysql:8"],
    { stdio: "ignore" },
  );
  startedContainerName = name;
  const portMapping = execFileSync("docker", ["port", name, "3306/tcp"]).toString().trim().split("\n")[0];
  const port = Number(portMapping.split(":").pop());
  return { client: "mysql", host: "127.0.0.1", port, user: "root", password: "mysql", database: "bq" };
}

async function waitUntilReady(config: ServerConnectionSpec, attempts: number): Promise<boolean> {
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
    dbConfig = (await waitUntilReady(fromEnv, 30)) ? fromEnv : null;
    if (!dbConfig) skipReason = `Could not reach MySQL at ${fromEnv.host}:${fromEnv.port} (from MYHOST/MYPORT).`;
    return;
  }

  if (!dockerAvailable()) {
    skipReason = "No MYHOST set and Docker isn't available locally; skipping the MySQL driver tests.";
    return;
  }

  const started = await startDockerMysql();
  // MySQL's first start initialises its data directory and restarts once, so it takes a while.
  dbConfig = (await waitUntilReady(started, 90)) ? started : null;
  if (!dbConfig) skipReason = "Started a local MySQL container with Docker, but it never became ready.";
});

after(async () => {
  if (!startedContainerName) return;
  try {
    execFileSync("docker", ["rm", "-f", startedContainerName], { stdio: "ignore" });
  } catch {
    // best effort; a leaked throwaway container isn't worth failing the run over.
  }
});

/** Runs `fn` against a fresh session with `tables` dropped first and after (views too, and with foreign keys unchecked so any order works). Skips, with `skipReason`, when there's no MySQL. */
function myTest(name: string, tables: string[], setupSql: string, fn: (session: DbSession) => Promise<void>) {
  test(name, async (t) => {
    if (!dbConfig) {
      t.skip(skipReason);
      return;
    }
    const session = await createLocalDbService().connect(dbConfig);
    const cleanup = async () => {
      await session.query("set foreign_key_checks = 0");
      for (const table of tables) {
        await session.query(`drop view if exists \`${table}\``).catch(() => {});
        await session.query(`drop table if exists \`${table}\``).catch(() => {});
      }
      await session.query("set foreign_key_checks = 1");
    };
    try {
      await cleanup();
      if (setupSql) await session.query(setupSql);
      await fn(session);
    } finally {
      await cleanup().catch(() => {});
      await session.close();
    }
  });
}

myTest(
  "query results survive a JSON round trip and cover each non-JSON type family",
  ["my_types"],
  `
    create table my_types (
      id bigint primary key,
      price decimal(10,2),
      meta json,
      made_at datetime,
      born date,
      photo blob,
      flag tinyint(1),
      note text
    );
    insert into my_types values (9223372036854775807, 12.50, '{"x": 1}', '2024-01-02 03:04:05', '2024-01-02', x'cafe', 1, null);
  `,
  async (session) => {
    const [result] = await session.query("select * from my_types");
    assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
    const row = Object.fromEntries(result.columns.map((c, i) => [c, result.rows[0][i]]));
    // bigint near 2^63: a decimal string, no precision loss.
    assert.equal(row.id, "9223372036854775807");
    // decimal: pre-stringified by the driver.
    assert.equal(row.price, "12.50");
    // json: re-stringified to JSON text.
    assert.equal(JSON.parse(row.meta as string).x, 1);
    // datetime and date: text, not a JS Date shifted by the local time zone.
    assert.equal(row.made_at, "2024-01-02 03:04:05");
    assert.equal(row.born, "2024-01-02");
    // blob: hex-encoded the same way as SQLite's and Postgres' binary.
    assert.equal(row.photo, "cafe");
    assert.equal(row.flag, 1);
    assert.equal(row.note, null);
  },
);

myTest(
  "listTables reports tables and views, with no schema",
  ["my_widgets", "my_widget_names"],
  `
    create table my_widgets (id int primary key);
    create view my_widget_names as select id from my_widgets;
  `,
  async (session) => {
    const tables = await session.listTables();
    assert.deepEqual(JSON.parse(JSON.stringify(tables)), tables);
    const widgets = tables.find((t) => t.name === "my_widgets");
    assert.ok(widgets, "expected a my_widgets table");
    assert.equal(widgets.kind, "table");
    assert.equal(widgets.schema, null);
    const view = tables.find((t) => t.name === "my_widget_names");
    assert.ok(view, "expected a my_widget_names view");
    assert.equal(view.kind, "view");
  },
);

myTest(
  "listColumns reports types, nullability and primary keys",
  ["my_cols", "my_line_items"],
  `
    create table my_cols (id int not null, name varchar(40), price decimal(10,2), primary key (id));
    create table my_line_items (order_id int not null, widget_id int not null, qty int not null, primary key (order_id, widget_id));
  `,
  async (session) => {
    const columns = await session.listColumns("my_cols", null);
    assert.deepEqual(JSON.parse(JSON.stringify(columns)), columns);
    const byName = Object.fromEntries(columns.map((c) => [c.name, c]));
    assert.equal(byName.id.primaryKey, true);
    assert.equal(byName.id.nullable, false);
    assert.equal(byName.name.primaryKey, false);
    assert.equal(byName.name.nullable, true);
    assert.equal(byName.name.dataType, "varchar(40)");
    assert.equal(byName.price.dataType, "decimal(10,2)");

    const composite = Object.fromEntries((await session.listColumns("my_line_items", null)).map((c) => [c.name, c]));
    assert.equal(composite.order_id.primaryKey, true);
    assert.equal(composite.widget_id.primaryKey, true);
    assert.equal(composite.qty.primaryKey, false);
  },
);

myTest(
  "selectTop pages through rows",
  ["my_select"],
  `
    create table my_select (id int primary key, name varchar(20));
    insert into my_select (id, name) values (1, 'nut'), (2, 'bolt'), (3, 'washer');
  `,
  async (session) => {
    const orderBy = [{ column: "id", direction: "ASC" as const }];
    const first = await session.selectTop("my_select", { offset: 0, limit: 2, orderBy, schema: null });
    assert.deepEqual(JSON.parse(JSON.stringify(first)), first);
    assert.deepEqual(first.columns, ["id", "name"]);
    assert.deepEqual(first.rows, [[1, "nut"], [2, "bolt"]]);
    assert.equal(first.totalRows, 3);

    const second = await session.selectTop("my_select", { offset: 2, limit: 2, orderBy, schema: null });
    assert.deepEqual(second.rows, [[3, "washer"]]);
    assert.equal(second.totalRows, 3);
  },
);

myTest(
  "selectTopSql writes the query with MySQL's own quoting, and it runs",
  ["my_top"],
  `create table my_top (id int primary key, \`order\` varchar(10)); insert into my_top values (1, 'first');`,
  async (session) => {
    const sql = await session.selectTopSql("my_top", null, ["id", "order"]);
    assert.match(sql, /`my_top`/);
    assert.match(sql, /`order`/);
    assert.deepEqual((await session.query(sql))[0].rows, [[1, "first"]]);
    assert.match(await session.selectTopSql("my_top", null, []), /\*/, "no columns selects them all");
  },
);

myTest(
  "selectTop's builder-mode filters narrow the page and the total, AND/OR-join, drop an incomplete row, and support is-null and in",
  ["my_filter", "my_filter_items"],
  `
    create table my_filter (id int primary key, name varchar(20), price decimal(10,2));
    insert into my_filter (id, name, price) values (1, 'nut', 0.5), (2, 'bolt', 0.75), (3, 'washer', 0.1);
    create table my_filter_items (order_id int not null, widget_id int not null, qty int not null, primary key (order_id, widget_id));
    insert into my_filter_items values (1, 1, 10), (1, 2, 5), (2, 3, 2);
  `,
  async (session) => {
    const orderBy = [{ column: "id", direction: "ASC" as const }];
    const page = await session.selectTop("my_filter", { offset: 0, limit: 10, orderBy, schema: null, filters: [{ field: "price", type: ">", value: "0.4" }] });
    assert.deepEqual(page.rows.map((r) => r[1]), ["nut", "bolt"]);
    assert.equal(page.totalRows, 2);

    const and = await session.selectTop("my_filter", {
      offset: 0, limit: 10, schema: null,
      filters: [{ field: "price", type: ">", value: "0.4" }, { field: "name", type: "=", value: "bolt", op: "AND" }],
    });
    assert.deepEqual(and.rows.map((r) => r[1]), ["bolt"]);

    const or = await session.selectTop("my_filter", {
      offset: 0, limit: 10, orderBy, schema: null,
      filters: [{ field: "name", type: "=", value: "nut" }, { field: "name", type: "=", value: "washer", op: "OR" }],
    });
    assert.deepEqual(or.rows.map((r) => r[1]), ["nut", "washer"]);

    const incomplete = await session.selectTop("my_filter", {
      offset: 0, limit: 10, orderBy, schema: null,
      filters: [{ field: "name", type: "in", value: "nut,washer" }, { field: "price", type: "=", value: "", op: "AND" }],
    });
    assert.deepEqual(incomplete.rows.map((r) => r[1]), ["nut", "washer"]);

    const notNull = await session.selectTop("my_filter_items", { offset: 0, limit: 10, schema: null, filters: [{ field: "qty", type: "is not" }] });
    assert.equal(notNull.totalRows, 3);
  },
);

myTest(
  "selectTop's raw filter mode runs the WHERE-clause body verbatim, and an empty filter means none at all",
  ["my_raw"],
  `
    create table my_raw (id int primary key, name varchar(20), price decimal(10,2));
    insert into my_raw (id, name, price) values (1, 'nut', 0.5), (2, 'bolt', 0.75), (3, 'washer', 0.1);
  `,
  async (session) => {
    const page = await session.selectTop("my_raw", { offset: 0, limit: 10, orderBy: [{ column: "id", direction: "ASC" }], schema: null, filters: "price > 0.4" });
    assert.deepEqual(page.rows.map((r) => r[1]), ["nut", "bolt"]);
    assert.equal(page.totalRows, 2);
    assert.equal((await session.selectTop("my_raw", { offset: 0, limit: 10, schema: null, filters: "" })).totalRows, 3);
  },
);

test("a bad password rejects with the driver's message", async (t) => {
  if (!dbConfig) {
    t.skip(skipReason);
    return;
  }
  await assert.rejects(createLocalDbService().connect({ ...dbConfig, password: "definitely-wrong" }), /access denied|authentication/i);
});

myTest(
  "create script, duplicate, rename, truncate and drop work on tables and views",
  ["my_el", "my_el_copy", "my_el_renamed", "my_el_view"],
  `
    create table my_el (id int primary key, name varchar(20));
    insert into my_el values (1, 'a'), (2, 'b');
    create view my_el_view as select name from my_el;
  `,
  async (session) => {
    const names = async () => (await session.listTables()).map((t) => t.name).filter((n) => n.startsWith("my_el")).sort();
    const count = async (table: string) => Number((await session.query(`select count(*) as n from \`${table}\``))[0].rows[0][0]);

    assert.match(await session.createScript("my_el", null, "table"), /CREATE TABLE `my_el`/i);
    assert.match(await session.createScript("my_el_view", null, "view"), /CREATE .*VIEW `?my_el_view/i);

    await session.duplicateTable("my_el", "my_el_copy", null);
    assert.equal(await count("my_el_copy"), 2);

    await session.renameElement("my_el_copy", "my_el_renamed", null, "table");
    assert.deepEqual(await names(), ["my_el", "my_el_renamed", "my_el_view"]);

    await session.truncateTable("my_el_renamed", null);
    assert.equal(await count("my_el_renamed"), 0);
    assert.equal(await count("my_el"), 2);

    await session.dropElement("my_el_renamed", null, "table");
    await session.dropElement("my_el_view", null, "view");
    assert.deepEqual(await names(), ["my_el"]);
  },
);

myTest(
  "alterTable renames, retypes, re-defaults, adds and drops columns, and describeTable says MySQL can alter them all",
  ["my_alter"],
  `create table my_alter (id int primary key, label varchar(20), qty int, spare varchar(10));`,
  async (session) => {
    const structure = await session.describeTable("my_alter", null, "table");
    const { renameColumn, alterColumn, addColumn, dropColumn } = structure.alter!;
    assert.deepEqual({ renameColumn, alterColumn, addColumn, dropColumn }, { renameColumn: true, alterColumn: true, addColumn: true, dropColumn: true });

    const request = {
      table: "my_alter",
      schema: null,
      edits: [
        { column: "label", name: "title", nullable: false, defaultValue: "'untitled'" },
        { column: "qty", dataType: "bigint" },
      ],
      adds: [{ name: "score", dataType: "int", nullable: true, defaultValue: null }],
      drops: ["spare"],
    };
    const sql = await session.alterTableSql(request);
    assert.match(sql, /ALTER TABLE/i);
    assert.match(sql, /score/);

    await session.alterTable(request);
    const after = await session.describeTable("my_alter", null, "table");
    assert.deepEqual(after.columns.map((c) => c.name), ["id", "title", "qty", "score"]);
    const byName = Object.fromEntries(after.columns.map((c) => [c.name, c]));
    assert.equal(byName.title.nullable, false);
    assert.ok(byName.title.defaultValue?.includes("untitled"));
    assert.equal(byName.qty.dataType.toLowerCase(), "bigint");
  },
);

myTest(
  "alterIndex and alterRelation add and drop indexes and foreign keys, and describeTable says MySQL can do both",
  ["my_keys", "my_owners"],
  `
    create table my_owners (id int primary key) engine = InnoDB;
    create table my_keys (id int primary key, owner_id int, label varchar(20), index my_keys_label_idx (label)) engine = InnoDB;
  `,
  async (session) => {
    const { alter } = await session.describeTable("my_keys", null, "table");
    assert.equal(alter?.addIndex, true);
    assert.equal(alter?.dropIndex, true);
    assert.equal(alter?.addRelation, true);
    assert.equal(alter?.dropRelation, true);
    assert.equal(alter?.relationSchemas, false);

    await session.alterIndex({
      table: "my_keys",
      schema: null,
      adds: [{ name: "my_keys_owner_label", unique: false, columns: [{ name: "owner_id", desc: false }, { name: "label", desc: true }] }],
      drops: ["my_keys_label_idx"],
    });
    const indexes = (await session.describeTable("my_keys", null, "table")).indexes.map((i) => i.name);
    assert.ok(indexes.includes("my_keys_owner_label"));
    assert.ok(!indexes.includes("my_keys_label_idx"));

    await session.alterRelation({
      table: "my_keys",
      schema: null,
      adds: [{ name: "my_keys_owner_fk", column: "owner_id", fkSchema: null, fkTable: "my_owners", fkColumn: "id", onUpdate: "NO ACTION", onDelete: "CASCADE" }],
      drops: [],
    });
    const relations = (await session.describeTable("my_keys", null, "table")).relations;
    assert.deepEqual(relations.map((r) => [r.name, r.column, r.fkTable, r.fkColumn, r.onDelete]), [["my_keys_owner_fk", "owner_id", "my_owners", "id", "CASCADE"]]);

    await session.alterRelation({ table: "my_keys", schema: null, adds: [], drops: ["my_keys_owner_fk"] });
    assert.deepEqual((await session.describeTable("my_keys", null, "table")).relations, []);
  },
);

myTest(
  "createTable builds and runs Beekeeper's CREATE TABLE, and newTableDefaults says what MySQL allows",
  ["my_made"],
  "",
  async (session) => {
    const defaults = await session.newTableDefaults();
    assert.equal(defaults.allowed, true);
    assert.deepEqual([defaults.nullable, defaults.defaultValue, defaults.comments], [true, true, true]);

    const request = {
      name: "my_made",
      schema: null,
      columns: [
        ...defaults.columns,
        { name: "label", dataType: "varchar(40)", nullable: true, defaultValue: null, primaryKey: false, comment: "what it is" },
      ],
    };
    const sql = await session.createTableSql(request);
    assert.match(sql, /create table `my_made`/i);

    await session.createTable(request);
    const structure = await session.describeTable("my_made", null, "table");
    assert.deepEqual(structure.columns.map((c) => c.name), ["id", "created_at", "label"]);
    assert.equal(structure.columns.find((c) => c.name === "id")?.primaryKey, true);
    assert.equal(structure.columns.find((c) => c.name === "label")?.comment, "what it is");

    await assert.rejects(session.createTable(request), /already exists/i);
  },
);
