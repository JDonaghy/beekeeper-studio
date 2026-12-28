// Headless coverage of issue #20's own acceptance criteria: the query
// tab's toolbar (Run, Run current, Run selection), one result tab per
// statement for a multi-statement script, the results footer (row count,
// time), and a query error shown inline in the results area.
// tests/workspace.test.ts/tests/shell.test.ts cover the plain single-
// statement Run path this builds on.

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

/** A `DbService` that echoes each statement of a `;`-split script back as its own one-row result, so a test can tell which statement(s) actually ran. */
function fakeDb() {
  return {
    async connect() {
      return {
        async query(sql: string) {
          if (sql === "bad") throw new Error("syntax error");
          const statements = sql
            .split(";")
            .map((s) => s.trim())
            .filter((s) => s.length > 0);
          return statements.map((s) => ({ columns: ["sql"], rows: [[s]], rowCount: 1 }));
        },
        async listTables() { return []; },
        async listColumns() { return []; },
        async close() {},
      };
    },
  };
}

async function connected(bq: InstanceType<typeof BeekeeperQuadraui>, h: ReturnType<typeof harness>) {
  bq.form.path = "mem";
  clickButton(h, "conn:connect");
  await bq.app.drain(5000);
  h.refresh();
}

test("Run executes the whole buffer", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connected(bq, h);
    bq.tabs[0].doc.setText("select A");
    h.clickText("Run");
    await bq.app.drain(5000);
    h.refresh();
    h.assertText("select A", "1 row");
  } finally {
    h.close();
  }
});

test("Format reformats the buffer with sql-formatter", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connected(bq, h);
    bq.tabs[0].doc.setText("select a,b from t where a=1");
    h.clickText("Format");
    h.refresh();
    assert.equal(bq.tabs[0].doc.getText(), "select\n  a,\n  b\nfrom\n  t\nwhere\n  a = 1");
  } finally {
    h.close();
  }
});

test("Save asks for the query's name, then saves it under that name", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connected(bq, h);
    bq.tabs[0].doc.setText("select 1");
    h.clickText("Save");
    h.refresh();
    h.assertText("Saved Query Name");
    h.type("One");
    h.clickText("Save", 1);
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(bq.tabs[0].title, "One");
    assert.deepEqual((await bq.queryStore.listSaved()).map((q: { title: string }) => q.title), ["One"]);
  } finally {
    h.close();
  }
});

test("the Run dropdown's Run current runs only the statement the cursor sits in", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connected(bq, h);
    const tab = bq.tabs[0];
    tab.doc.setText("select A;\nselect B;\nselect C");
    // Cursor isn't moved by `setText` alone -- put it inside the second
    // statement the same way a click/arrow key would, through the real
    // focus + key-press path (`main.ts`'s own `_onEditorKey` forwards an
    // editor keypress to `Document.handleKey`).
    h.focus(`${tab.id}:editor`);
    h.press("Down");
    h.refresh();

    h.clickText("\u25be");
    h.refresh();
    h.clickText("Run current");
    await bq.app.drain(5000);
    h.refresh();

    // The editor pane itself still shows the whole script ("select A;
    // select B; select C" is text on screen too), so the precise check is
    // what the run actually sent, not a screen-wide text search.
    h.assertText("select B");
    assert.equal(tab.results.length, 1);
    assert.equal(tab.results[0].rows[0][0], "select B");
  } finally {
    h.close();
  }
});

test("the Run dropdown's Run selection runs the selected text verbatim", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connected(bq, h);
    const tab = bq.tabs[0];
    tab.doc.setText("select A");
    // Select the whole line with Shift+End from the buffer's start, through
    // the real focus + key-press path (same as the "Run current" test
    // above) -- a direct `doc.handleKey` call needs the wire's own
    // `{ Named: "End" }` key shape, not a plain string, so goes through
    // `h.press` instead of building that event by hand.
    h.focus(`${tab.id}:editor`);
    h.press("End", { shift: true });
    h.refresh();

    h.clickText("\u25be");
    h.refresh();
    h.clickText("Run selection");
    await bq.app.drain(5000);
    h.refresh();

    // "select A" is also on screen in the editor pane itself, so check
    // what the run actually sent, not a screen-wide text search (the same
    // reasoning the "Run current" test above and the multi-statement test
    // below already follow).
    assert.equal(tab.results.length, 1);
    assert.equal(tab.results[0].rows[0][0], "select A");
  } finally {
    h.close();
  }
});

test("Run selection with nothing selected reports there's nothing to run", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connected(bq, h);
    bq.tabs[0].doc.setText("select A");

    h.clickText("\u25be");
    h.refresh();
    h.clickText("Run selection");
    await bq.app.drain(5000);
    h.refresh();

    h.assertText("No selection to run");
  } finally {
    h.close();
  }
});

test("a multi-statement script produces one result tab per statement, each with its own footer", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connected(bq, h);
    bq.tabs[0].doc.setText("select A; select B; select C");
    h.clickText("Run");
    await bq.app.drain(5000);
    h.refresh();

    const tab = bq.tabs[0];
    assert.equal(tab.results.length, 3);

    const resultTabs = h.find({ id: `${tab.id}:result-tabs` });
    assert.deepEqual(resultTabs.tabs.map((t: { title: string }) => t.title), ["Result 1", "Result 2", "Result 3"]);

    h.assertText("select A", "1 row");
    // The editor pane itself still shows the whole script, so check the
    // first result tab's own table text, not the whole screen.
    const firstResultTable = h.find({ id: `${tab.id}:results:0` });
    assert.ok(firstResultTable.text.includes("select A"));
    assert.ok(!firstResultTable.text.includes("select B"));
    assert.ok(!firstResultTable.text.includes("select C"));

    resultTabs.tabs[1].click();
    h.refresh();
    h.assertText("select B");
  } finally {
    h.close();
  }
});

test("a query error shows inline in the results area, not a stale result table", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connected(bq, h);
    bq.tabs[0].doc.setText("select A");
    h.clickText("Run");
    await bq.app.drain(5000);
    h.refresh();
    h.assertText("select A");

    bq.tabs[0].doc.setText("bad");
    h.clickText("Run");
    await bq.app.drain(5000);
    h.refresh();

    h.assertText("Query failed: syntax error");
    h.assertNotText("select A");
  } finally {
    h.close();
  }
});

test("a fresh query tab shows the empty-results placeholder", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connected(bq, h);
    h.assertText("No results yet.");
  } finally {
    h.close();
  }
});

test("dismissing the Run dropdown without a pick leaves the app working", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connected(bq, h);
    bq.tabs[0].doc.setText("select A");

    h.clickText("\u25be");
    h.refresh();
    h.assertText("Run current", "Run selection");
    h.press("Escape");
    h.refresh();
    h.assertNotText("Run current", "Run selection");

    h.clickText("Run");
    await bq.app.drain(5000);
    h.refresh();
    h.assertText("1 row");
  } finally {
    h.close();
  }
});
