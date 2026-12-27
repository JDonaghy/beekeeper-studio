// Headless coverage of the workspace layout (sidebar schema tree, query
// tabs, status bar) against a fake `DbService` -- the acceptance criteria
// from the issue that added it. tests/shell.test.ts covers the single-tab
// M1-era connect/run/error path (including against the real SqliteClient);
// this file covers the sidebar tree and multi-tab independence it added.

const { clickButton } = require("./support/click-button.ts");
const test = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("@quadraui/node/testing");
const { BeekeeperQuadraui } = require("../main.ts");

function fakeConnectionStore() {
  return {
    async list() { return []; },
    async get() { return null; },
    async save(input: unknown) { return { id: 1, ...(input as object) }; },
    async remove() {},
  };
}

function fakeDb() {
  return {
    async connect(spec: { client: string; path: string }) {
      if (spec.path === "missing") throw new Error("no such file");
      return {
        async query(sql: string) {
          if (sql === "bad") throw new Error("syntax error");
          return [{ columns: ["x"], rows: [[sql]], rowCount: 1 }];
        },
        async listTables() {
          return [
            { name: "fruit", schema: null, kind: "table" },
            { name: "fruit_view", schema: null, kind: "view" },
          ];
        },
        async listColumns() {
          return [
            { name: "id", dataType: "integer", nullable: false, primaryKey: true },
            { name: "name", dataType: "text", nullable: true, primaryKey: false },
          ];
        },
        async close() {},
      };
    },
  };
}

test("the sidebar lists tables, and expanding one shows its columns", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    bq.form.path = "mem";
    clickButton(h, "conn:connect");
    await bq.app.drain(5000);
    h.refresh();
    h.assertText("fruit", "fruit_view (view)");
    h.assertNotText("id (integer)");

    h.find({ id: "sidebar:tree" }).row("fruit").toggle();
    await bq.app.drain(5000);
    h.refresh();
    h.assertText("id (integer) PK", "name (text)");
  } finally {
    h.close();
  }
});

test("running a query fills that tab's results; a second tab keeps its own text and results", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    bq.form.path = "mem";
    clickButton(h, "conn:connect");
    await bq.app.drain(5000);

    bq.tabs[0].doc.setText("select A");
    h.clickText("Run");
    await bq.app.drain(5000);
    h.refresh();
    h.assertText("select A", "1 row(s)");

    h.clickText("+");
    h.refresh();
    assert.equal(bq.tabs.length, 2);
    assert.equal(bq.activeTabIndex, 1);
    assert.equal(bq.tabs[1].doc.getText(), "");

    bq.tabs[1].doc.setText("select B");
    h.clickText("Run");
    await bq.app.drain(5000);
    h.refresh();
    h.assertText("select B");

    // The first tab's own editor text and results survive switching away
    // and back -- each tab owns its own `Document` and result set.
    h.find({ id: "tabs" }).tabs[0].click();
    h.refresh();
    assert.equal(bq.activeTabIndex, 0);
    assert.equal(bq.tabs[0].doc.getText(), "select A");
    h.assertText("select A");
  } finally {
    h.close();
  }
});

test("the editor and results panes each get more than a single row of height", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    bq.form.path = "mem";
    clickButton(h, "conn:connect");
    await bq.app.drain(5000);

    // Five editor lines and five result rows, each with a distinct marker:
    // if the `Column`/`Row` height distribution regresses to giving the
    // `CodeEditor`/`Table` only their first painted row, only "line_a"/
    // "r0" would still be on screen -- the later lines would be clipped
    // out of the rendered viewport, not just scrolled.
    bq.tabs[0].doc.setText("line_a\nline_b\nline_c\nline_d\nline_e");
    bq.session!.query = async () => [
      { columns: ["x"], rows: [["r0"], ["r1"], ["r2"], ["r3"], ["r4"]], rowCount: 5 },
    ];
    h.clickText("Run");
    await bq.app.drain(5000);
    h.refresh();

    h.assertText("line_a", "line_b", "line_c", "line_d", "line_e");
    h.assertText("r0", "r1", "r2", "r3", "r4");
  } finally {
    h.close();
  }
});

test("connect and query errors surface in the status bar", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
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

    bq.tabs[0].doc.setText("bad");
    h.clickText("Run");
    await bq.app.drain(5000);
    h.refresh();
    h.assertText("Query failed: syntax error");
  } finally {
    h.close();
  }
});
