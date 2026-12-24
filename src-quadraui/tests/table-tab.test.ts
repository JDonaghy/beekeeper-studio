// Headless coverage of opening a table from the sidebar into a paged table
// tab (ui/tabs.ts's `renderTableTabContent`, main.ts's `_openTableTab`/
// `_loadTablePage`): the results `Table` is windowed through its own
// `items_window`/`RowsRequested`, so the shell only ever asks
// `DbService.selectTop` for the page the widget says it needs, never the
// whole table. tests/workspace.test.ts covers the sidebar tree and query
// tabs this builds on; this file covers the table tab issue's own
// acceptance criteria.

const test = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("@quadraui/node/testing");
const { BeekeeperQuadraui } = require("../main.ts");

const TOTAL_ROWS = 10_000;

/** Records every `selectTop` call (so a test can assert on offsets/orderBy and on how many pages were ever fetched) and serves `offset..offset+limit` of a deterministic `TOTAL_ROWS`-row fixture. */
function fakeDbWithBigTable(calls: { offset: number; limit: number; orderBy?: unknown }[]) {
  return {
    async connect() {
      return {
        async listTables() {
          return [{ name: "big", schema: null, kind: "table" }];
        },
        async listColumns() {
          return [{ name: "x", dataType: "integer", nullable: false, primaryKey: true }];
        },
        async selectTop(_table: string, options: { offset: number; limit: number; orderBy?: unknown }) {
          calls.push({ offset: options.offset, limit: options.limit, orderBy: options.orderBy });
          const sorted = Array.isArray(options.orderBy) && (options.orderBy as { direction: string }[])[0]?.direction === "DESC";
          const rows: string[][] = [];
          for (let i = 0; i < options.limit; i++) {
            const abs = options.offset + i;
            if (abs >= TOTAL_ROWS) break;
            const value = sorted ? TOTAL_ROWS - 1 - abs : abs;
            rows.push([`row${value}`]);
          }
          return { columns: ["x"], rows, rowCount: rows.length, totalRows: TOTAL_ROWS };
        },
        async close() {},
      };
    },
  };
}

test("opening a table from the sidebar pages its rows, sorts from the header, and reuses an already-open tab", async () => {
  const calls: { offset: number; limit: number; orderBy?: unknown }[] = [];
  const bq = new BeekeeperQuadraui(100, 45, fakeDbWithBigTable(calls));
  const h = harness(bq.app);
  try {
    bq.dbPath = "mem";
    h.clickText("Connect");
    await bq.app.drain(5000);
    h.refresh();

    // Activating the table row (Enter, or a double-click) opens it as a
    // table tab -- not the chevron toggle `_toggleTable` already covers.
    h.find({ id: "sidebar:tree" }).row("big").activate();
    await bq.app.drain(5000);
    h.refresh();

    assert.equal(bq.tabs.length, 2, "the initial query tab plus the new table tab");
    const tableTab = bq.tabs[bq.activeTabIndex];
    assert.equal(tableTab.kind, "table");
    assert.equal(tableTab.tableName, "big");

    // First page visible, and only the first page was ever fetched.
    h.assertText("row0", "row1", "row17");
    h.assertNotText("row50");
    assert.deepEqual(calls, [{ offset: 0, limit: 50, orderBy: undefined }]);
    // The status bar shows the driver's own total, not just the loaded page.
    h.assertText(`${TOTAL_ROWS} row(s)`);

    // Scrolling well past the loaded window asks for a page near the new
    // position, by absolute offset -- never the whole table in between.
    h.scrollAt(50, 20, -5000);
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(calls.length, 2);
    assert.ok(calls[1].offset > 1000, `expected a far offset, got ${calls[1].offset}`);
    assert.ok(calls[1].offset < TOTAL_ROWS);

    // A handful of pages fetched for the whole session so far, nowhere
    // close to the ~200 a naive whole-table load would need.
    assert.ok(calls.length <= 5, `fetched ${calls.length} pages, expected only a few`);

    // A header click re-sorts from the top with `orderBy`, resetting the window.
    h.clickText("x");
    await bq.app.drain(5000);
    h.refresh();
    const sortCall = calls[calls.length - 1];
    assert.equal(sortCall.offset, 0);
    assert.deepEqual(sortCall.orderBy, [{ column: "x", direction: "ASC" }]);
    h.assertText("row0");

    // Opening the same table again focuses the existing tab instead of
    // opening a second one, and fetches nothing new.
    const callsBeforeReopen = calls.length;
    const activeBeforeReopen = bq.activeTabIndex;
    h.clickText("Query 1");
    h.refresh();
    assert.notEqual(bq.activeTabIndex, activeBeforeReopen);
    h.find({ id: "sidebar:tree" }).row("big").activate();
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(bq.tabs.length, 2, "no second tab for the same table");
    assert.equal(bq.activeTabIndex, activeBeforeReopen);
    assert.equal(calls.length, callsBeforeReopen, "reusing the tab fetched nothing new");
  } finally {
    h.close();
  }
});
