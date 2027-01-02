// Headless end-to-end test of the workspace shell: drives the real
// event -> handle -> render path through @quadraui/node's test harness
// and the real SqliteClient, against a throwaway SQLite file. Each test
// talks to the active tab's own `Document` directly (`bq.tabs[...].doc`)
// rather than through a single shared query field -- see tests/workspace.
// test.ts for sidebar/multi-tab coverage, and tests/connections.test.ts for
// the connection screen itself (saved connections, the per-driver form,
// Test).

const { clickButton } = require("./support/click-button.ts");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { harness } = require("@quadraui/node/testing");
const { BeekeeperQuadraui } = require("../main.ts");

/** A `ConnectionStore` with no saved connections -- these tests drive the connect form directly and never touch the list. */
function fakeConnectionStore() {
  return {
    async list() {
      return [];
    },
    async get() {
      return null;
    },
    async save(input: unknown) {
      return { id: 1, ...(input as object) };
    },
    async remove() {},
  };
}

test("connect to a SQLite file, run a query, see the rows", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bq-shell-"));
  const dbPath = path.join(dir, "fixture.sqlite");
  const { DatabaseSync } = require("node:sqlite");
  const fixture = new DatabaseSync(dbPath);
  fixture.exec("create table fruit (name text); insert into fruit values ('apple'), ('pear');");
  fixture.close();
  // Wide enough for the status bar to show the row count after the file's path: a macOS temp dir is long.
  const bq = new BeekeeperQuadraui(140, 40, undefined, fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    h.assertText("Not connected");

    // Form fields aren't individually focusable/clickable through this
    // harness (unlike a top-level `TextField`/`Button`) -- set the field
    // directly, the way every other test here sets `bq.form.*`.
    bq.form.path = dbPath;
    clickButton(h, "conn:connect");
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
  const bq = new BeekeeperQuadraui(100, 45, fake, fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    bq.form.path = "missing";
    clickButton(h, "conn:connect");
    await bq.app.drain(5000);
    h.refresh();
    h.assertText("Connect failed: no such file");

    bq.form.path = "mem";
    clickButton(h, "conn:connect");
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

    assert.deepEqual(calls, ["connect sqlite missing", "connect sqlite mem", "query select n", "query bad"]);
  } finally {
    h.close();
  }
});
