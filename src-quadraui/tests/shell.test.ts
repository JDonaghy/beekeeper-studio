// Headless end-to-end test of the workspace shell: drives the real
// event -> handle -> render path through @quadraui/node's test harness
// and the real SqliteClient, against a throwaway SQLite file. Each test
// talks to the active tab's own `Document` directly (`bq.tabs[...].doc`)
// rather than through a single shared query field -- see tests/workspace.
// test.ts for sidebar/multi-tab coverage.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { harness } = require("@quadraui/node/testing");
const { BeekeeperQuadraui } = require("../main.ts");

test("connect to a SQLite file, run a query, see the rows", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bq-shell-"));
  const dbPath = path.join(dir, "fixture.sqlite");
  const { DatabaseSync } = require("node:sqlite");
  const fixture = new DatabaseSync(dbPath);
  fixture.exec("create table fruit (name text); insert into fruit values ('apple'), ('pear');");
  fixture.close();
  const bq = new BeekeeperQuadraui(100, 40);
  const h = harness(bq.app);
  try {
    h.assertText("Not connected");

    h.focus("db:path");
    h.type(dbPath);
    h.clickText("Connect");
    assert.equal(await bq.app.drain(10000), true);
    h.refresh();
    h.assertText("Connected:");

    bq.tabs[0].doc.setText("select name from fruit order by name");
    h.clickText("Run");
    assert.equal(await bq.app.drain(10000), true);
    h.refresh();
    h.assertText("apple", "pear", "2 row(s)");
  } finally {
    h.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the UI works against any DbService, including its errors", async () => {
  const calls: string[] = [];
  const fake = {
    async connect(spec: { client: string; path: string }) {
      calls.push(`connect ${spec.client} ${spec.path}`);
      if (spec.path === "missing") throw new Error("no such file");
      return {
        async query(sql: string) {
          calls.push(`query ${sql}`);
          if (sql === "bad") throw new Error("syntax error");
          return [{ columns: ["n"], rows: [[1], [null]], rowCount: 2 }];
        },
        async listTables() {
          return [];
        },
        async listColumns() {
          return [];
        },
        async close() {
          calls.push("close");
        },
      };
    },
  };
  const bq = new BeekeeperQuadraui(100, 45, fake);
  const h = harness(bq.app);
  try {
    h.focus("db:path");
    h.type("missing");
    h.clickText("Connect");
    await bq.app.drain(5000);
    h.refresh();
    h.assertText("Connect failed: no such file");

    bq.dbPath = "mem";
    h.clickText("Connect");
    await bq.app.drain(5000);
    bq.tabs[0].doc.setText("select n");
    h.clickText("Run");
    await bq.app.drain(5000);
    h.refresh();
    h.assertText("NULL", "2 row(s)");

    bq.tabs[0].doc.setText("bad");
    h.clickText("Run");
    await bq.app.drain(5000);
    h.refresh();
    h.assertText("Query failed: syntax error");

    // Once connected, the sidebar replaces the connect field with the
    // schema tree -- there's no UI affordance left to reconnect from (this
    // issue doesn't add one), so reaching the "close the old session
    // first" path needs a direct call instead of a click.
    await (bq as unknown as { _connect(): Promise<void> })["_connect"]();
    assert.deepEqual(calls, [
      "connect sqlite missing",
      "connect sqlite mem",
      "query select n",
      "query bad",
      "close",
      "connect sqlite mem",
    ]);
  } finally {
    h.close();
  }
});
