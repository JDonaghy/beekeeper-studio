// Closing a tab with unsaved changes asks first, as Beekeeper's
// `CoreTabs.vue` does: a single tab gets "Really close <tab>?" / "You will
// lose unsaved changes"; Close Others, Close All and Close Tabs to Right
// get a count of the unsaved tabs among the ones closing. A query tab is
// unsaved when its text differs from what was saved, a table tab when it
// has pending row changes. Closing only clean tabs never asks
// (tests/tab-strip.test.ts covers those paths).

const test = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("@quadraui/node/testing");
const { clickButton } = require("./support/click-button.ts");
const { BeekeeperQuadraui } = require("../main.ts");

type H = ReturnType<typeof harness>;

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
    async connect() {
      return {
        async query() {
          return [{ columns: ["x"], rows: [["ok"]], rowCount: 1 }];
        },
        async listTables() {
          return [{ name: "fruit", schema: null, kind: "table" }];
        },
        async listColumns() {
          return [{ name: "id", dataType: "integer", nullable: false, primaryKey: true }];
        },
        async selectTop() {
          return { columns: ["id"], rows: [[1]], rowCount: 1, totalRows: 1 };
        },
        async applyChanges() {},
        async close() {},
      };
    },
  };
}

async function workspace() {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  bq.form.path = "mem";
  clickButton(h, "conn:connect");
  await bq.app.drain(5000);
  h.refresh();
  // Lets the "Connected" toast expire so it covers nothing.
  h.tick(24);
  h.refresh();
  return { bq, h };
}

async function until(done: () => boolean) {
  for (let i = 0; i < 100 && !done(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(done(), "timed out");
}

function titles(bq: { tabs: { title: string }[] }): string[] {
  return bq.tabs.map((t) => t.title);
}

async function answer(bq: { app: { drain(ms: number): Promise<void> } }, h: H, key: "Enter" | "Escape") {
  h.press(key);
  await bq.app.drain(5000);
  h.refresh();
}

test("closing a query tab with unsaved text asks first; Cancel keeps it, Confirm closes it", async () => {
  const { bq, h } = await workspace();
  try {
    h.clickText("+");
    h.refresh();
    bq.tabs[0].doc.setText("select 1");
    h.refresh();

    h.find({ id: "tabs" }).tabs[0].close();
    h.refresh();
    h.assertText("Really close Query #1?", "You will lose unsaved changes", "Cancel", "Confirm");
    await answer(bq, h, "Escape");
    assert.deepEqual(titles(bq), ["Query #1", "Query #2"]);

    h.find({ id: "tabs" }).tabs[0].close();
    h.refresh();
    await answer(bq, h, "Enter");
    await until(() => bq.tabs.length === 1);
    assert.deepEqual(titles(bq), ["Query #2"]);
  } finally {
    h.close();
  }
});

test("Ctrl+W and a middle-click ask too, and a clean tab still closes straight away", async () => {
  const { bq, h } = await workspace();
  try {
    h.clickText("+");
    h.clickText("+");
    h.refresh();
    bq.tabs[0].doc.setText("select 1");
    bq.tabs[2].doc.setText("select 3");
    h.refresh();

    // The active tab is Query #3, which has unsaved text.
    h.press("w", { ctrl: true });
    await until(() => (h.refresh(), h.screen().includes("Really close Query #3?")));
    await answer(bq, h, "Enter");
    await until(() => bq.tabs.length === 2);

    const at = h.locateAll("Query #1")[0];
    h.middleClickAt(at[0], at[1]);
    h.refresh();
    h.assertText("Really close Query #1?");
    await answer(bq, h, "Escape");
    assert.deepEqual(titles(bq), ["Query #1", "Query #2"]);

    // Query #2 is clean: no dialog.
    h.find({ id: "tabs" }).tabs[1].close();
    h.refresh();
    assert.deepEqual(titles(bq), ["Query #1"]);
  } finally {
    h.close();
  }
});

test("a table tab with pending row changes asks before closing", async () => {
  const { bq, h } = await workspace();
  try {
    h.find({ id: "sidebar:tree" }).row("fruit").activate();
    await bq.app.drain(5000);
    h.refresh();
    const tab = bq.tabs[bq.activeTabIndex];
    assert.equal(tab.kind, "table");
    h.press("n", { ctrl: true });
    h.refresh();
    assert.equal(tab.pending.inserts.length, 1);

    h.press("w", { ctrl: true });
    await until(() => (h.refresh(), h.screen().includes("Really close fruit?")));
    await answer(bq, h, "Escape");
    assert.ok(bq.tabs.includes(tab));
    assert.equal(tab.pending.inserts.length, 1, "the pending row survives a cancelled close");
  } finally {
    h.close();
  }
});

test("Close All, Close Others and Close Tabs to Right count the unsaved tabs they would close", async () => {
  const { bq, h } = await workspace();
  try {
    h.clickText("+");
    h.clickText("+");
    h.refresh();
    bq.tabs[1].doc.setText("select 2");
    bq.tabs[2].doc.setText("select 3");
    h.refresh();

    h.rightClickText("Query #1");
    h.refresh();
    h.clickText("Close Tabs to Right");
    h.refresh();
    h.assertText("Close tabs to the right?", "You have 2 unsaved tabs to be closed. Are you sure?");
    await answer(bq, h, "Escape");
    assert.deepEqual(titles(bq), ["Query #1", "Query #2", "Query #3"]);

    h.rightClickText("Query #2");
    h.refresh();
    h.clickText("Close Others");
    h.refresh();
    h.assertText("Close other tabs?", "You have 1 unsaved tab. Are you sure?");
    await answer(bq, h, "Enter");
    await until(() => bq.tabs.length === 1);
    assert.deepEqual(titles(bq), ["Query #2"]);

    h.rightClickText("Query #2");
    h.refresh();
    h.clickText("Close All");
    h.refresh();
    h.assertText("Close all tabs?", "You have 1 unsaved tab. Are you sure?");
    await answer(bq, h, "Enter");
    await until(() => bq.tabs.length === 0);
    assert.equal(bq.tabs.length, 0);
  } finally {
    h.close();
  }
});
