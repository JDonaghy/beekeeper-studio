// Headless coverage of this issue's own acceptance criteria: Quick
// Search (Ctrl+P), toasts (connected/saved/query-error), the lost-
// connection dialog, and the two right-click context menus (a sidebar
// table row; a results row, query tab and table tab alike). tests/
// workspace.test.ts and tests/table-tab.test.ts already cover the
// sidebar tree, query tabs and table tab this file's fixtures reuse;
// this file covers only the overlays main.ts adds on top of them.

const { clickButton } = require("./support/click-button.ts");
const test = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("@quadraui/node/testing");
const { BeekeeperQuadraui } = require("../main.ts");
const { QUICK_SEARCH_ID } = require("../ui/quicksearch.ts");

function fakeConnectionStore() {
  return {
    async list() { return []; },
    async get() { return null; },
    async save(input: unknown) { return { id: 1, ...(input as object) }; },
    async remove() {},
  };
}

/**
 * `query(sql)` branches on `sql` so a single fixture covers every query
 * outcome this file exercises: an ordinary two-row result, a plain
 * syntax-style error (gets a toast), and a dropped-connection-style
 * error (opens the lost-connection dialog instead). `listColumns` is
 * call-counted (`columnsCalls`) for the sidebar context menu's own
 * Refresh test. Each `connect()` call returns a fresh session object, so
 * a test can tell a reconnect's own session apart from the original one.
 */
function fakeDb(columnsCalls: string[] = []) {
  let sessionsOpened = 0;
  return {
    async connect() {
      sessionsOpened += 1;
      const sessionId = sessionsOpened;
      return {
        sessionId,
        async query(sql: string) {
          if (sql === "bad") throw new Error("syntax error near 'bad'");
          if (sql === "dropped") throw new Error("Connection terminated unexpectedly");
          return [{ columns: ["id", "name"], rows: [[1, "widget-a"], [2, "widget-b"]], rowCount: 2 }];
        },
        async listTables() {
          return [
            { name: "fruit", schema: null, kind: "table" },
            { name: "veggies", schema: null, kind: "table" },
          ];
        },
        async listColumns(table: string) {
          columnsCalls.push(table);
          return [{ name: "id", dataType: "integer", nullable: false, primaryKey: true }];
        },
        async selectTopSql(table: string, _schema: string | null, columns: string[]) {
          return `SELECT ${columns.map((c) => `"${c}"`).join(", ")} FROM "${table}" LIMIT 100;`;
        },
        async selectTop() {
          return { columns: ["id", "name"], rows: [[10, "row-a"], [11, "row-b"]], rowCount: 2, totalRows: 2 };
        },
        async close() {},
      };
    },
  };
}

// The toast's own title text also stays on screen in the status bar long
// after the toast itself is gone (`main.ts`'s own `status`, which the
// toast happens to share its wording with) -- `" ×"` is the toast
// popup's own dismiss glyph, right after its title, and is never part of
// the plain status bar text, so it's what actually tells "the toast is
// still showing" apart from "the status bar still says the same thing".
function toastText(title: string): string {
  return `${title} \u00d7`;
}

async function connectAndClearToast(bq: InstanceType<typeof BeekeeperQuadraui>, h: ReturnType<typeof harness>) {
  bq.form.path = "mem";
  clickButton(h, "conn:connect");
  await bq.app.drain(5000);
  h.refresh();
  h.assertText(toastText("Connected: mem"));
  // Clears the toast before any later hit-testing -- it paints bottom-
  // right and would otherwise obscure whatever else lives there.
  h.tick(24);
  h.refresh();
}

test("Quick Search (Ctrl+P) filters the table/view list and opens the confirmed one as a tab", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connectAndClearToast(bq, h);

    h.press("p", { ctrl: true });
    h.refresh();
    h.assertText("Quick Search", "fruit", "veggies");

    h.type("veg");
    h.refresh();
    // Scoped to the palette itself: the sidebar's own (unfiltered) tree
    // still says "fruit" underneath, which a whole-screen text check
    // can't tell apart from the palette's own filtered list.
    const paletteText = h.find({ id: QUICK_SEARCH_ID }).text;
    assert.match(paletteText, /veggies/);
    assert.doesNotMatch(paletteText, /fruit/);

    h.press("Enter");
    await bq.app.drain(5000);
    h.refresh();

    assert.equal(bq.quickSearchOpen, false);
    const tab = bq.tabs[bq.activeTabIndex];
    assert.equal(tab.kind, "table");
    assert.equal((tab as { tableName: string }).tableName, "veggies");
  } finally {
    h.close();
  }
});

test("Quick Search closes on Escape without opening anything", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connectAndClearToast(bq, h);
    const tabCountBefore = bq.tabs.length;

    h.press("p", { ctrl: true });
    h.refresh();
    h.assertText("Quick Search");

    h.press("Escape");
    h.refresh();
    assert.equal(bq.quickSearchOpen, false);
    h.assertNotText("Quick Search");
    assert.equal(bq.tabs.length, tabCountBefore);
  } finally {
    h.close();
  }
});

test("a successful connect shows a 'Connected' toast that auto-dismisses after its own timer", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    bq.form.path = "mem";
    clickButton(h, "conn:connect");
    await bq.app.drain(5000);
    h.refresh();
    h.assertText(toastText("Connected: mem"));

    h.tick(24);
    h.refresh();
    h.assertNotText(toastText("Connected: mem"));
    // The status bar still names the connection -- only the toast popup
    // itself is gone.
    assert.match(h.find({ id: "statusbar" }).text, / mem /);
  } finally {
    h.close();
  }
});

test("saving a connection shows a 'Saved' toast", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    bq.form.name = "My Connection";
    bq.form.path = "mem";
    clickButton(h, "conn:save");
    await bq.app.drain(5000);
    h.refresh();
    h.assertText(toastText("Saved My Connection"));

    h.tick(24);
    h.refresh();
    h.assertNotText(toastText("Saved My Connection"));
  } finally {
    h.close();
  }
});

test("an ordinary query error shows a toast instead of the lost-connection dialog", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connectAndClearToast(bq, h);

    bq.tabs[0].doc.setText("bad");
    h.clickText("Run");
    await bq.app.drain(5000);
    h.refresh();
    h.assertText(toastText("Query failed: syntax error near 'bad'"));
    h.assertNotText("Lost Connection");

    h.tick(24);
    h.refresh();
    h.assertNotText(toastText("Query failed: syntax error near 'bad'"));
  } finally {
    h.close();
  }
});

test("a query failing because the connection dropped opens the lost-connection dialog, and Reconnect opens a fresh session", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connectAndClearToast(bq, h);
    const originalSessionId = (bq.session as unknown as { sessionId: number }).sessionId;

    bq.tabs[0].doc.setText("dropped");
    h.clickText("Run");
    // `_showLostConnectionDialog`'s own promise only resolves once a
    // button is clicked below, so `drain` -- which only re-renders when
    // one of its own tracked promises settles -- never gets a render in
    // on its own here; it still returns (`false`, timed out) once its
    // window elapses, with the query's own rejection and the dialog's
    // own `showOverlay` call already applied underneath by then. One
    // more explicit `step()` is what actually paints that.
    await bq.app.drain(200);
    bq.app.step();
    h.refresh();
    h.assertText("Lost Connection", "Reconnect", "Disconnect");

    h.clickText("Reconnect");
    await bq.app.drain(5000);
    h.refresh();

    assert.equal(bq.screen, "workspace");
    const reconnectedSessionId = (bq.session as unknown as { sessionId: number }).sessionId;
    assert.notEqual(reconnectedSessionId, originalSessionId);
    h.assertText("Connected");
    h.assertNotText("Lost Connection");
  } finally {
    h.close();
  }
});

test("Disconnect on the lost-connection dialog returns to the connections screen", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connectAndClearToast(bq, h);

    bq.tabs[0].doc.setText("dropped");
    h.clickText("Run");
    await bq.app.drain(200);
    bq.app.step();
    h.refresh();
    h.assertText("Lost Connection");

    h.clickText("Disconnect");
    await bq.app.drain(5000);
    h.refresh();

    assert.equal(bq.screen, "connections");
    assert.equal(bq.session, null);
  } finally {
    h.close();
  }
});

/**
 * A `fakeDb` whose `listTables`/`listColumns` differ per `connect()` call,
 * so a test can tell "the first database's cached sidebar/tab state" apart
 * from "the second database's own". The first connect sees `fruit`/`veggies`
 * (same as `fakeDb`'s own fixture); the second sees a single unrelated
 * `zzz` table, so if `expandedTables`/`columnsByTable` (keyed by table
 * *index*) or `tabs` ever carried over from the first connection, `zzz`
 * (now at index 0) would wrongly show the first database's cached `fruit`
 * columns, or a stale tab would still point at a table that's gone.
 */
function fakeDbWithDistinctSchemaPerConnect() {
  let sessionsOpened = 0;
  return {
    async connect() {
      sessionsOpened += 1;
      const generation = sessionsOpened;
      return {
        sessionId: generation,
        async query(sql: string) {
          if (sql === "dropped") throw new Error("Connection terminated unexpectedly");
          return [{ columns: ["id"], rows: [[1]], rowCount: 1 }];
        },
        async listTables() {
          return generation === 1
            ? [
                { name: "fruit", schema: null, kind: "table" },
                { name: "veggies", schema: null, kind: "table" },
              ]
            : [{ name: "zzz", schema: null, kind: "table" }];
        },
        async listColumns(table: string) {
          return [{ name: `${table}-col-gen${generation}`, dataType: "integer", nullable: false, primaryKey: false }];
        },
        async selectTop() {
          return { columns: ["id"], rows: [[1]], rowCount: 1, totalRows: 1 };
        },
        async close() {},
      };
    },
  };
}

test("disconnecting and connecting to a different database leaves no stale sidebar/tab state behind", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDbWithDistinctSchemaPerConnect(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    bq.form.path = "mem1";
    clickButton(h, "conn:connect");
    await bq.app.drain(5000);
    h.refresh();
    h.tick(24);
    h.refresh();

    // Expand "fruit" (index 0), open a tab for "veggies", and set a sidebar
    // filter -- all state the old database owns.
    h.find({ id: "sidebar:tree" }).row("fruit").toggle();
    await bq.app.drain(5000);
    h.find({ id: "sidebar:tree" }).row("veggies").activate();
    await bq.app.drain(5000);
    bq.sidebarFilter = "veg";
    h.refresh();
    assert.equal(bq.expandedTables.has(0), true);
    assert.ok(bq.columnsByTable.has(0));
    assert.ok(bq.tabs.some((t) => t.kind === "table"));

    // Drop the connection and disconnect from the lost-connection dialog,
    // the same path the blocking Disconnect/Reconnect tests above use.
    const tableTabIndex = bq.tabs.findIndex((t: { kind: string }) => t.kind === "query");
    bq.tabs[tableTabIndex].doc.setText("dropped");
    bq.activeTabIndex = tableTabIndex;
    h.clickText("Run");
    await bq.app.drain(200);
    bq.app.step();
    h.refresh();
    h.assertText("Lost Connection");

    h.clickText("Disconnect");
    await bq.app.drain(5000);
    h.refresh();

    assert.equal(bq.screen, "connections");
    assert.equal(bq.tables.length, 0);
    assert.equal(bq.expandedTables.size, 0);
    assert.equal(bq.columnsByTable.size, 0);
    assert.equal(bq.sidebarFilter, "");
    assert.equal(bq.tabs.length, 1);
    assert.equal(bq.tabs[0].kind, "query");

    // Connect to a different database and confirm nothing from the first
    // one leaked through.
    bq.form.path = "mem2";
    clickButton(h, "conn:connect");
    await bq.app.drain(5000);
    h.refresh();

    assert.deepEqual(
      bq.tables.map((t: { name: string }) => t.name),
      ["zzz"],
    );
    assert.equal(bq.expandedTables.size, 0);
    assert.equal(bq.columnsByTable.size, 0);
    assert.equal(bq.sidebarFilter, "");
    assert.equal(bq.tabs.length, 1);
    assert.equal(bq.tabs[0].kind, "query");

    // Expanding "zzz" (now at index 0) fetches *this* database's columns,
    // never the first database's cached "fruit" entry.
    h.find({ id: "sidebar:tree" }).row("zzz").toggle();
    await bq.app.drain(5000);
    h.refresh();
    const columns = bq.columnsByTable.get(0);
    assert.ok(Array.isArray(columns));
    assert.equal((columns as { name: string }[])[0].name, "zzz-col-gen2");
  } finally {
    h.close();
  }
});

test("a right-click on a sidebar table opens View Data/Copy Name/SQL: Select Top/Refresh, each doing what it says", async () => {
  const columnsCalls: string[] = [];
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(columnsCalls), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connectAndClearToast(bq, h);

    h.rightClickText("TBL fruit");
    h.refresh();
    h.assertText("View Data", "Copy Name", "SQL: Select Top", "Refresh");

    h.clickText("Copy Name");
    // The clipboard write is deferred past this dispatch (see `main.ts`'s
    // own `_copyToClipboard` doc) -- drain lets that microtask run before
    // the read below.
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(bq.native.clipboard.readText(), "fruit");

    h.rightClickText("TBL fruit");
    h.refresh();
    h.clickText("Refresh");
    await bq.app.drain(5000);
    h.refresh();
    assert.deepEqual(columnsCalls, []); // not expanded -- nothing to refresh on screen yet, only the cache drops

    h.rightClickText("TBL fruit");
    h.refresh();
    h.clickText("SQL: Select Top");
    // A menu pick's promise isn't one `drain` waits on, so wait for the query to land in its tab.
    for (let i = 0; i < 100 && bq.tabs[bq.activeTabIndex].doc.getText() === ""; i++) {
      await bq.app.drain(50);
      await new Promise((r) => setTimeout(r, 10));
    }
    h.refresh();
    const selectTab = bq.tabs[bq.activeTabIndex];
    assert.equal(selectTab.kind, "query");
    // The driver writes the query (from the table's column names) and the tab formats it.
    assert.match((selectTab as { doc: { getText(): string } }).doc.getText(), /SELECT\s+"id"\s+FROM\s+"fruit"\s+LIMIT\s+100;/);

    h.rightClickText("TBL fruit");
    h.refresh();
    h.clickText("View Data");
    await bq.app.drain(5000);
    h.refresh();

    const tab = bq.tabs[bq.activeTabIndex];
    assert.equal(tab.kind, "table");
    assert.equal((tab as { tableName: string }).tableName, "fruit");
  } finally {
    h.close();
  }
});

test("Refresh on an expanded sidebar table re-fetches its column list", async () => {
  const columnsCalls: string[] = [];
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(columnsCalls), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connectAndClearToast(bq, h);

    h.find({ id: "sidebar:tree" }).row("fruit").toggle();
    await bq.app.drain(5000);
    h.refresh();
    assert.deepEqual(columnsCalls, ["fruit"]);

    h.rightClickText("TBL fruit");
    h.refresh();
    h.clickText("Refresh");
    await bq.app.drain(5000);
    h.refresh();
    assert.deepEqual(columnsCalls, ["fruit", "fruit"]);
  } finally {
    h.close();
  }
});

test("a right-click on a query tab's results row opens Copy Value/Copy Row, each copying what it says", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connectAndClearToast(bq, h);

    bq.tabs[0].doc.setText("select *");
    h.clickText("Run");
    await bq.app.drain(5000);
    h.refresh();
    h.assertText("widget-a", "widget-b");

    h.rightClickText("widget-b");
    h.refresh();
    h.assertText("Copy Value", "Copy Row");

    h.clickText("Copy Row");
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(bq.native.clipboard.readText(), "2\twidget-b");

    h.rightClickText("widget-a");
    h.refresh();
    h.clickText("Copy Value");
    await bq.app.drain(5000);
    h.refresh();
    // The right-clicked cell, not the row's first column.
    assert.equal(bq.native.clipboard.readText(), "widget-a");
  } finally {
    h.close();
  }
});

test("a right-click on a table tab's grid row opens the same Copy Value/Copy Row menu", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connectAndClearToast(bq, h);

    h.find({ id: "sidebar:tree" }).row("fruit").activate();
    await bq.app.drain(5000);
    h.refresh();
    h.assertText("row-a", "row-b");

    h.rightClickText("row-a");
    h.refresh();
    h.assertText("Copy Value", "Copy Row");

    h.clickText("Copy Row");
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(bq.native.clipboard.readText(), "10\trow-a");
  } finally {
    h.close();
  }
});
