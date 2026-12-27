// Unit coverage of `ui/sql-split.ts`'s own naive statement splitter and its
// `statementAt` cursor-to-statement lookup -- no `BeekeeperQuadraui`/
// harness needed, these are plain functions over a string and an offset.
// tests/query-toolbar.test.ts covers "Run current" end-to-end through a
// real editor `Document` and cursor movement; this file isolates the
// boundary rule `statementAt` itself follows.

const test = require("node:test");
const assert = require("node:assert/strict");
const { splitStatements, statementAt } = require("../ui/sql-split.ts");

test("statementAt treats a cursor right after a statement's ';' as still inside that statement", () => {
  const sql = "select A;\nselect B;\nselect C";
  const statements = splitStatements(sql);
  assert.equal(statements.length, 3);

  // Offset right after the first statement's own ';' -- the usual spot a
  // cursor sits right after typing it.
  const afterFirstSemicolon = sql.indexOf(";") + 1;
  const statement = statementAt(statements, afterFirstSemicolon);
  assert.equal(statement?.text, "select A");
});

test("statementAt still resolves a cursor at a statement's own start to that statement", () => {
  const sql = "select A;\nselect B";
  const statements = splitStatements(sql);
  const secondStart = sql.indexOf("select B");
  const statement = statementAt(statements, secondStart);
  assert.equal(statement?.text, "select B");
});

test("statementAt resolves a cursor in the middle of a statement to that statement", () => {
  const sql = "select A;\nselect B;\nselect C";
  const statements = splitStatements(sql);
  const middleOfSecond = sql.indexOf("select B") + 4;
  const statement = statementAt(statements, middleOfSecond);
  assert.equal(statement?.text, "select B");
});
