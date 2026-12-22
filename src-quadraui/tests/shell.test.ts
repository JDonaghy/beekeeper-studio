// Headless end-to-end test of the M1 shell: drives the real
// event -> handle -> render path through @quadraui/node's test harness
// and the real SqliteClient, against a throwaway SQLite file.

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
  const bq = new BeekeeperQuadraui(100, 30);
  const h = harness(bq.app);
  try {
    h.assertText("Not connected");

    h.focus("db:path");
    h.type(dbPath);
    h.clickText("Connect");
    assert.equal(await bq.app.drain(10000), true);
    h.refresh();
    h.assertText("Connected:");

    bq.query = "select name from fruit order by name";
    h.clickText("Run");
    assert.equal(await bq.app.drain(10000), true);
    h.refresh();
    h.assertText("apple", "pear", "2 row(s)");
  } finally {
    h.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
