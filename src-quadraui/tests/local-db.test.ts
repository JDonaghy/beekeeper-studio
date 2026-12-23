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
