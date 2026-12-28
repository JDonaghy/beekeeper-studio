// Headless coverage of saving a query (Ctrl+S and its name dialog), the
// Saved Queries panel (list, filter, open, rename, delete) and the Run
// History panel (recording runs, "Show all", open, remove), against the
// in-memory query store.

const { clickButton } = require("./support/click-button.ts");
const test = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("@quadraui/node/testing");
const { BeekeeperQuadraui } = require("../main.ts");
const { PANEL_HISTORY, PANEL_QUERIES } = require("../ui/shell.ts");
const { createMemoryQueryStore } = require("../services/memory-query-store.ts");

function fakeConnectionStore() {
  return {
    async list() { return []; },
    async get() { return null; },
    async save(input: unknown) { return { id: 1, ...(input as object) }; },
    async remove() {},
  };
}

/** Every statement returns the same two rows. */
function fakeDb() {
  return {
    async connect() {
      return {
        async query() { return [{ columns: ["n"], rows: [[1], [2]], rowCount: 2 }]; },
        async listTables() { return []; },
        async listColumns() { return []; },
        async close() {},
      };
    },
  };
}

type Bq = InstanceType<typeof BeekeeperQuadraui>;
type H = ReturnType<typeof harness>;

/** Connected as saved connection `connectionId` (`null`: an unsaved one), with `seed` run against the store first. */
async function connected(connectionId: number | null = 7, seed: (store: ReturnType<typeof createMemoryQueryStore>) => Promise<unknown> = async () => {}) {
  const store = createMemoryQueryStore();
  await seed(store);
  const bq = new BeekeeperQuadraui(110, 40, fakeDb(), fakeConnectionStore(), store);
  await bq.ready;
  const h = harness(bq.app);
  bq.form.path = "mem";
  bq.form.id = connectionId;
  clickButton(h, "conn:connect");
  await bq.app.drain(5000);
  h.refresh();
  return { bq, h, store };
}

/** A context-menu pick's work isn't awaited by `drain` (it arrives through `onEvent`), so wait for its effect. */
async function until(done: () => boolean) {
  for (let i = 0; i < 100 && !done(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(done(), "timed out waiting");
}

/** The sidebar occurrence of `text`: the sidebar is the left-most 20 columns. */
function inSidebar(h: H, text: string): [number, number] {
  const at = h.locateAll(text).find(([x]: [number, number]) => x < 20);
  assert.ok(at, `${JSON.stringify(text)} isn't in the sidebar`);
  return at;
}

async function run(bq: Bq, h: H, sql: string) {
  bq.tabs[bq.activeTabIndex].doc.setText(sql);
  h.refresh();
  h.clickText("Run");
  await bq.app.drain(5000);
  h.refresh();
}

/** The text of each row of the list `id`: the sidebar is too narrow to show a whole row on screen. */
function rowTexts(h: H, id: string): string[] {
  return h.find({ id }).descriptor.items.map((item: { text: { spans: { text: string }[] } }) => item.text.spans[0].text);
}

test("Ctrl+S asks a new query's name and saves it; saving again writes without asking", async () => {
  const { bq, h, store } = await connected();
  try {
    bq.tabs[0].doc.setText("select 1");
    h.press("s", { ctrl: true });
    h.refresh();
    h.assertText("Saved Query Name");
    h.type("Big orders");
    h.press("Enter");
    await bq.app.drain(5000);
    h.refresh();
    h.assertNotText("Saved Query Name");
    assert.equal(bq.tabs[0].title, "Big orders");
    assert.ok(!h.find({ id: "tabs" }).tabs[0].descriptor.is_dirty);
    const [saved] = await store.listSaved();
    assert.equal(saved.title, "Big orders");
    assert.equal(bq.tabs[0].savedQueryId, saved.id);

    bq.tabs[0].doc.setText("select 2");
    h.press("s", { ctrl: true });
    await bq.app.drain(5000);
    h.refresh();
    h.assertNotText("Saved Query Name");
    assert.equal(await store.savedText(saved.id), "select 2");
    assert.equal((await store.listSaved()).length, 1);
  } finally {
    h.close();
  }
});

test("a blank name is refused with Beekeeper's message, and Escape cancels", async () => {
  const { bq, h, store } = await connected();
  try {
    bq.tabs[0].doc.setText("select 1");
    h.press("s", { ctrl: true });
    h.refresh();
    h.press("Enter");
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(bq.status, "Save Error: You need both a title, and some query text.");
    assert.deepEqual(await store.listSaved(), []);

    h.press("s", { ctrl: true });
    h.refresh();
    h.assertText("Saved Query Name");
    h.press("Escape");
    h.refresh();
    h.assertNotText("Saved Query Name");
    assert.deepEqual(await store.listSaved(), []);
  } finally {
    h.close();
  }
});

test("the Saved Queries panel lists, filters and opens saved queries", async () => {
  const { bq, h } = await connected(7, async (store) => {
    await store.saveQuery({ title: "Big orders", text: "select * from orders" });
    await store.saveQuery({ title: "All customers", text: "select * from customers" });
  });
  try {
    bq.activePanel = PANEL_QUERIES;
    h.refresh();
    assert.deepEqual(rowTexts(h, "saved:list"), ["All customers", "Big orders"]);
    assert.equal(h.find({ id: "saved:list" }).descriptor.items[0].detail.spans[0].text, "just now");

    bq.savedFilter = "BIG";
    h.refresh();
    assert.deepEqual(rowTexts(h, "saved:list"), ["Big orders"]);
    bq.savedFilter = "zzz";
    h.refresh();
    assert.ok(JSON.stringify(h.find({ id: "saved:message" }).descriptor).includes('No queries match \\"zzz\\"'));
    bq.savedFilter = "";
    h.refresh();

    h.find({ id: "saved:list" }).row({ index: 1 }).activate();
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(bq.tabs.length, 2);
    const tab = bq.tabs[1];
    assert.equal(bq.activeTabIndex, 1);
    assert.equal(tab.title, "Big orders");
    assert.equal(tab.doc.getText(), "select * from orders");
    assert.ok(!h.find({ id: "tabs" }).tabs[1].descriptor.is_dirty);
    // The active tab's saved query is the highlighted row.
    assert.equal(h.find({ id: "saved:list" }).descriptor.selected_idx, 1);

    // Opening it again shows the tab that's already open.
    bq.activeTabIndex = 0;
    h.refresh();
    h.find({ id: "saved:list" }).row({ index: 1 }).activate();
    await bq.app.drain(5000);
    assert.equal(bq.tabs.length, 2);
    assert.equal(bq.activeTabIndex, 1);
  } finally {
    h.close();
  }
});

test("a saved query's menu renames it, and its open tab, and deletes it", async () => {
  const { bq, h, store } = await connected(7, (store) => store.saveQuery({ title: "Big orders", text: "select * from orders" }));
  try {
    bq.activePanel = PANEL_QUERIES;
    h.refresh();
    h.find({ id: "saved:list" }).row({ index: 0 }).activate();
    await bq.app.drain(5000);
    h.refresh();

    h.rightClickAt(...inSidebar(h, "Big orders"));
    h.refresh();
    h.clickText("Rename");
    h.refresh();
    h.assertText("Rename Saved Query");
    for (let i = 0; i < "Big orders".length; i++) h.press("Backspace");
    h.type("Large orders");
    h.press("Enter");
    await bq.app.drain(5000);
    h.refresh();
    assert.deepEqual((await store.listSaved()).map((q: { title: string }) => q.title), ["Large orders"]);
    assert.equal(await store.savedText(bq.tabs[1].savedQueryId), "select * from orders");
    assert.equal(bq.tabs[1].title, "Large orders");

    h.rightClickAt(...inSidebar(h, "Large orders"));
    h.refresh();
    h.clickText("Delete");
    h.refresh();
    h.assertText('Delete "Large orders"?');
    h.press("Enter");
    await until(() => bq.savedQueries.state === "ready" && bq.savedQueries.items.length === 0);
    h.refresh();
    h.assertText("No Saved Queries");
    // The tab stays open, as an unsaved query.
    assert.equal(bq.tabs[1].title, "Large orders");
    assert.equal(bq.tabs[1].savedQueryId, null);
  } finally {
    h.close();
  }
});

test("Run History lists each run on the saved connection, newest first, and opens one in a new tab", async () => {
  const { bq, h } = await connected(7);
  try {
    await run(bq, h, "select 1");
    await run(bq, h, "select\n  2");
    bq.activePanel = PANEL_HISTORY;
    h.refresh();
    const list = h.find({ id: "history:list" });
    assert.deepEqual(rowTexts(h, "history:list"), ["select 2", "select 1"]);
    assert.equal(list.descriptor.items[0].detail.spans[0].text, "2 Results, just now");

    list.row({ index: 0 }).activate();
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(bq.tabs.length, 2);
    assert.equal(bq.activeTabIndex, 1);
    assert.equal(bq.tabs[1].doc.getText(), "select\n  2");
    assert.equal(bq.tabs[1].title, "Query #2");
    // Opened from history, the tab starts with unsaved changes, as in Beekeeper.
    assert.equal(h.find({ id: "tabs" }).tabs[1].descriptor.is_dirty, true);
  } finally {
    h.close();
  }
});

test("an unsaved connection records no history, and Show all shows every connection's runs", async () => {
  const { bq, h, store } = await connected(null, (store) => store.recordRun({ text: "select 99", connectionId: 99, numberOfRecords: 1 }));
  try {
    await run(bq, h, "select 1");
    assert.equal((await store.listHistory()).length, 1);
    bq.activePanel = PANEL_HISTORY;
    h.refresh();
    h.assertText("No recent");

    const [box] = h.locateAll("[ ]");
    h.clickAt(box[0], box[1]);
    h.refresh();
    assert.equal(bq.historyShowAll, true);
    assert.deepEqual(rowTexts(h, "history:list"), ["select 99"]);
  } finally {
    h.close();
  }
});

test("Remove in a history row's menu deletes that run", async () => {
  const { bq, h, store } = await connected(7);
  try {
    await run(bq, h, "select 1");
    bq.activePanel = PANEL_HISTORY;
    h.refresh();
    h.rightClickAt(...inSidebar(h, "select 1"));
    h.refresh();
    h.clickText("Remove");
    await until(() => bq.history.state === "ready" && bq.history.items.length === 0);
    assert.deepEqual(await store.listHistory(), []);
  } finally {
    h.close();
  }
});
