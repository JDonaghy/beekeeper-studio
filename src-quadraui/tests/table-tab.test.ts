// Headless coverage of opening a table from the sidebar into a paged table
// tab (ui/tabs.ts's `renderTableTabContent`, main.ts's `_openTableTab`/
// `_loadTablePage`): the results `Table` is windowed through its own
// `items_window`/`RowsRequested`, so the shell only ever asks
// `DbService.selectTop` for the page the widget says it needs, never the
// whole table. tests/workspace.test.ts covers the sidebar tree and query
// tabs this builds on; this file covers the table tab issue's own
// acceptance criteria.

const { clickButton } = require("./support/click-button.ts");
const test = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("@quadraui/node/testing");
const { BeekeeperQuadraui } = require("../main.ts");

const TOTAL_ROWS = 10_000;

function fakeConnectionStore() {
  return {
    async list() { return []; },
    async get() { return null; },
    async save(input: unknown) { return { id: 1, ...(input as object) }; },
    async remove() {},
  };
}

/** A small, three-column fixture `fakeDbWithFilterableTable` filters in memory -- enough rows to tell a filtered page apart from the unfiltered one, few enough to show every row on one screen. */
const WIDGETS = [
  { id: 1, name: "nut", price: 0.5 },
  { id: 2, name: "bolt", price: 0.75 },
  { id: 3, name: "washer", price: 0.1 },
  { id: 4, name: "screw", price: 1.25 },
];

/** Evaluates one builder-mode `FilterClause` against a fixture row -- just enough of `buildFilterString`'s own operator vocabulary for this file's tests. */
function matchesClause(row: (typeof WIDGETS)[number], clause: { field: string; type: string; value?: string }): boolean {
  const v = (row as Record<string, unknown>)[clause.field];
  if (clause.type === "=") return String(v) === String(clause.value);
  if (clause.type === ">") return Number(v) > Number(clause.value);
  return true;
}

/** Records every `selectTop` call (offset/limit/filters) and filters `WIDGETS` in memory -- both builder-mode clauses and the one raw `"price > N"` shape this file's own raw-mode test sends. */
function fakeDbWithFilterableTable(calls: { offset: number; limit: number; filters?: unknown }[]) {
  return {
    async connect() {
      return {
        async listTables() {
          return [{ name: "widgets", schema: null, kind: "table" }];
        },
        async listColumns() {
          return [
            { name: "id", dataType: "integer", nullable: false, primaryKey: true },
            { name: "name", dataType: "text", nullable: true, primaryKey: false },
            { name: "price", dataType: "real", nullable: true, primaryKey: false },
          ];
        },
        async selectTop(_table: string, options: { offset: number; limit: number; filters?: unknown }) {
          calls.push({ offset: options.offset, limit: options.limit, filters: options.filters });
          let rows = WIDGETS;
          if (Array.isArray(options.filters) && options.filters.length) {
            rows = rows.filter((row) => (options.filters as { field: string; type: string; value?: string }[]).every((c) => matchesClause(row, c)));
          } else if (typeof options.filters === "string" && options.filters.trim()) {
            const m = options.filters.match(/^(\w+)\s*>\s*([\d.]+)$/);
            if (m) rows = rows.filter((row) => Number((row as Record<string, unknown>)[m[1]]) > Number(m[2]));
          }
          const page = rows.slice(options.offset, options.offset + options.limit);
          return { columns: ["id", "name", "price"], rows: page.map((r) => [r.id, r.name, r.price]), rowCount: page.length, totalRows: rows.length };
        },
        async close() {},
      };
    },
  };
}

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
  const bq = new BeekeeperQuadraui(100, 45, fakeDbWithBigTable(calls), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    bq.form.path = "mem";
    clickButton(h, "conn:connect");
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
    // The wheel turns over a cell the grid itself painted (located by its
    // text, not a fixed coordinate); the harness has no widget-level scroll.
    const [gridX, gridY] = h.locateAll("row5")[0];
    h.scrollAt(gridX, gridY, -5000);
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(calls.length, 2);
    const results = h.find({ id: `${tableTab.id}:results:0` });
    const viewportTop = results.scrollOffset;
    assert.ok(viewportTop > 1000, `expected the viewport scrolled far down, got ${viewportTop}`);
    // The requested page covers exactly where the viewport now sits.
    assert.ok(
      calls[1].offset <= viewportTop && viewportTop < calls[1].offset + calls[1].limit,
      `page ${calls[1].offset}+${calls[1].limit} doesn't cover viewport top ${viewportTop}`,
    );
    h.assertText(`row${viewportTop}`);

    // A handful of pages fetched for the whole session so far, nowhere
    // close to the ~200 a naive whole-table load would need.
    assert.ok(calls.length <= 5, `fetched ${calls.length} pages, expected only a few`);

    // A header click re-sorts from the top with `orderBy`, resetting the
    // window. The filter bar's own field `Select` now paints this same
    // column's name too (`x ▾`, above the grid), so `"x"` painted a second,
    // earlier time on the frame than the header -- `nth: 1` picks the
    // header itself.
    h.clickText("x", 1);
    await bq.app.drain(5000);
    h.refresh();
    const sortCall = calls[calls.length - 1];
    assert.equal(sortCall.offset, 0);
    assert.deepEqual(sortCall.orderBy, [{ column: "x", direction: "ASC" }]);
    h.assertText("row0");

    // A second click on the same header toggles to descending.
    h.clickText("x", 1);
    await bq.app.drain(5000);
    h.refresh();
    const descCall = calls[calls.length - 1];
    assert.equal(descCall.offset, 0);
    assert.deepEqual(descCall.orderBy, [{ column: "x", direction: "DESC" }]);
    h.assertText(`row${TOTAL_ROWS - 1}`);
    assert.ok(calls.length <= 6, `fetched ${calls.length} pages, expected only a few`);

    // Opening the same table again focuses the existing tab instead of
    // opening a second one, and fetches nothing new.
    const callsBeforeReopen = calls.length;
    const activeBeforeReopen = bq.activeTabIndex;
    h.clickText("Query #1");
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

test("a late reply to a superseded table-page request is dropped instead of overwriting a newer one", async () => {
  // A fake `selectTop` that never resolves on its own -- the test decides
  // exactly when and in what order each call's promise settles, so it can
  // reproduce a reply arriving after a newer request has already
  // superseded it.
  const resolvers: Array<(result: { columns: string[]; rows: string[][]; rowCount: number; totalRows: number }) => void> = [];
  const calls: { offset: number; orderBy?: unknown }[] = [];
  const db = {
    async connect() {
      return {
        async listTables() {
          return [{ name: "big", schema: null, kind: "table" }];
        },
        async listColumns() {
          return [{ name: "x", dataType: "integer", nullable: false, primaryKey: true }];
        },
        selectTop(_table: string, options: { offset: number; limit: number; orderBy?: unknown }) {
          calls.push({ offset: options.offset, orderBy: options.orderBy });
          return new Promise((resolve) => resolvers.push(resolve));
        },
        async close() {},
      };
    },
  };

  const bq = new BeekeeperQuadraui(100, 45, db, fakeConnectionStore()) as unknown as {
    app: { step: () => void };
    ready: Promise<void>;
    form: { path: string };
    tabs: { id: string; rows: string[][]; rowCount: number | null }[];
    activeTabIndex: number;
    _openTableTab: (path: number[]) => Promise<void> | void;
    _onTableSort: (tabId: string, col: number, ascending: boolean) => Promise<void> | void;
  };
  await bq.ready;
  const h = harness(bq.app);
  try {
    bq.form.path = "mem";
    clickButton(h, "conn:connect");
    await (bq as unknown as { app: { drain: (ms: number) => Promise<boolean> } }).app.drain(5000);
    h.refresh();

    // Opens the table (the initial, unsorted offset-0 request) but leaves
    // it pending -- this is the slow-DB case from the review: a header
    // click races a first page that hasn't come back yet.
    const openPromise = bq._openTableTab([0]);
    assert.equal(calls.length, 1, "the initial unsorted page was requested");
    const tableTab = bq.tabs[bq.activeTabIndex];
    bq.app.step();
    h.refresh();
    assert.match(h.find({ id: "statusbar" }).text, /Loading\.\.\./, "the status bar shows the pending load");

    const sortPromise = bq._onTableSort(tableTab.id, 0, true);
    assert.equal(calls.length, 2, "the sort re-issued its own offset-0 request");

    // The sorted (second, newer) request resolves first; the stale
    // unsorted (first, now-superseded) request resolves after it -- the
    // worst-case ordering the review called out.
    resolvers[1]({ columns: ["x"], rows: [["sorted0"]], rowCount: 1, totalRows: 1 });
    await sortPromise;
    bq.app.step();
    h.refresh();
    assert.deepEqual(tableTab.rows, [["sorted0"]], "the sorted reply applied");
    h.assertText("sorted0");

    resolvers[0]({ columns: ["x"], rows: [["unsorted0"]], rowCount: 2, totalRows: 2 });
    await openPromise;
    bq.app.step();
    h.refresh();

    assert.deepEqual(tableTab.rows, [["sorted0"]], "the stale unsorted reply must not overwrite the sorted one");
    assert.equal(tableTab.rowCount, 1, "the stale reply's row count must not apply either");
    h.assertNotText("unsorted0");
    assert.doesNotMatch(h.find({ id: "statusbar" }).text, /Loading/, "no load is pending any more");
  } finally {
    h.close();
  }
});

test("the filter bar narrows the rows through selectTop, in both builder and raw mode", async () => {
  const calls: { offset: number; limit: number; filters?: unknown }[] = [];
  const bq = new BeekeeperQuadraui(100, 45, fakeDbWithFilterableTable(calls), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    bq.form.path = "mem";
    clickButton(h, "conn:connect");
    await bq.app.drain(5000);
    h.refresh();

    h.find({ id: "sidebar:tree" }).row("widgets").activate();
    await bq.app.drain(5000);
    h.refresh();
    const tableTab = bq.tabs[bq.activeTabIndex];
    h.assertText("nut", "bolt", "washer", "screw");

    // The builder row's column/operator `Select`s paint their current
    // choice -- not just focusable and steppable with the keyboard, but
    // actually visible, the gap a prior review caught (`size: "content"`
    // painted a zero-width `Select` on the TUI backend).
    h.assertText("equals");

    // Builder mode (the default): column `id` -> `price`, operator `=` -> `>`, value "0.6".
    h.find({ id: `${tableTab.id}:filter:row:0:field` }).focus();
    h.press("Down"); // id -> name
    h.press("Down"); // name -> price
    h.find({ id: `${tableTab.id}:filter:row:0:op` }).focus();
    for (let i = 0; i < 6; i++) h.press("Down"); // "=" -> ">" (see FILTER_OPERATORS' own order)
    h.refresh();
    h.find({ id: `${tableTab.id}:filter:row:0:value` }).focus();
    h.type("0.6");
    h.press("Enter"); // the value field's own onSubmit applies the filter
    await bq.app.drain(5000);
    h.refresh();

    const builderCall = calls[calls.length - 1];
    assert.equal(builderCall.offset, 0, "a filter re-browses from the top");
    const builderFilter = (builderCall.filters as { field: string; type: string; value?: string }[])[0];
    assert.equal(builderFilter.field, "price");
    assert.equal(builderFilter.type, ">");
    assert.equal(builderFilter.value, "0.6");
    // price > 0.6: bolt (0.75) and screw (1.25) only.
    h.assertText("bolt", "screw");
    h.assertNotText("nut", "washer");

    // Raw mode: the same condition as a literal WHERE-clause body.
    h.find({ id: `${tableTab.id}:filter:mode-toggle` }).click();
    h.refresh();
    h.find({ id: `${tableTab.id}:filter:raw` }).focus();
    h.type("price > 0.6");
    h.press("Enter");
    await bq.app.drain(5000);
    h.refresh();

    const rawCall = calls[calls.length - 1];
    assert.equal(rawCall.filters, "price > 0.6");
    h.assertText("bolt", "screw");
    h.assertNotText("nut", "washer");
  } finally {
    h.close();
  }
});

test("the paging footer pages forwards and backwards, and refresh re-requests the current page", async () => {
  const calls: { offset: number; limit: number; orderBy?: unknown }[] = [];
  const bq = new BeekeeperQuadraui(100, 45, fakeDbWithBigTable(calls), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    bq.form.path = "mem";
    clickButton(h, "conn:connect");
    await bq.app.drain(5000);
    h.refresh();
    // The "Connected" toast (`main.ts`'s own `_pushToast`) paints bottom-
    // right, exactly where this test's own paging footer lives at this
    // viewport size -- advance past its `TOAST_TICKS` lifetime so it's
    // gone before the footer buttons below get hit-tested.
    h.tick(24);

    h.find({ id: "sidebar:tree" }).row("big").activate();
    await bq.app.drain(5000);
    h.refresh();
    const tableTab = bq.tabs[bq.activeTabIndex];
    assert.deepEqual(calls, [{ offset: 0, limit: 50, orderBy: undefined }]);
    h.assertText("row0", "row1");

    // The footer's page-size `Select` paints its current choice, not just a
    // zero-width widget a user can't see or pick from.
    h.assertText("50");

    // Forwards: one `pageSize`-wide (50) step.
    h.find({ id: `${tableTab.id}:footer:next` }).click();
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1], { offset: 50, limit: 50, orderBy: undefined });
    h.assertText("row50", "row51");
    h.assertNotText("row0");

    // Backwards: the same step, back to the top.
    h.find({ id: `${tableTab.id}:footer:prev` }).click();
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[2], { offset: 0, limit: 50, orderBy: undefined });
    h.assertText("row0", "row1");

    // Refresh: re-requests exactly the page currently loaded, not a reset to the top.
    h.find({ id: `${tableTab.id}:footer:next` }).click();
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(calls.length, 4);
    h.find({ id: `${tableTab.id}:footer:refresh` }).click();
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(calls.length, 5);
    assert.deepEqual(calls[4], { offset: 50, limit: 50, orderBy: undefined });
    h.assertText("row50", "row51");
  } finally {
    h.close();
  }
});
