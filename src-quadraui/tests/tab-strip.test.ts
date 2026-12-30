// Headless coverage of this issue's own acceptance criteria for the tab
// strip (`ui/tabs.ts`'s `renderTabsArea`, `main.ts`'s own close/reorder/
// context-menu/keyboard handlers): a per-kind icon, a close button and
// unsaved-changes marker, the right-click menu (Close/Close Others/Close
// All/Close Tabs to Right/Duplicate), middle-click and Ctrl+W/Ctrl+T, and
// drag-to-reorder. tests/workspace.test.ts and tests/overlays.test.ts
// already cover ordinary tab activation/results and the other two
// context menus this file's fixtures reuse the same shape for.
//
// A tab's own leading icon (`TabOptions.icon`) never paints a glyph on
// this headless TUI backend -- confirmed against a bare `Tabs([...])`
// with no app code involved, same as `ui/tabs.ts`'s own top doc records
// for other TUI-only gaps (file against JDonaghy/quadraui, not here).
// `icon`/`closable`/`isDirty` still land on the `TabBar` descriptor the
// engine actually built, though, which is what the icon/dirty-marker
// tests below read back instead of screen text.

const test = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("@quadraui/node/testing");
const { clickButton } = require("./support/click-button.ts");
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
    async connect() {
      return {
        async query() {
          return [{ columns: ["x"], rows: [["ok"]], rowCount: 1 }];
        },
        async listTables() {
          return [
            { name: "fruit", schema: null, kind: "table" },
            { name: "fruit_view", schema: null, kind: "view" },
          ];
        },
        async listColumns() {
          return [{ name: "id", dataType: "integer", nullable: false, primaryKey: true }];
        },
        async selectTop() {
          return { columns: ["id"], rows: [[1]], rowCount: 1, totalRows: 1 };
        },
        async close() {},
      };
    },
  };
}

async function connect(bq: InstanceType<typeof BeekeeperQuadraui>, h: ReturnType<typeof harness>) {
  bq.form.path = "mem";
  clickButton(h, "conn:connect");
  await bq.app.drain(5000);
  h.refresh();
  // Clears the connected toast before any later hit-testing -- it paints
  // bottom-right and would otherwise obscure whatever else lives there.
  h.tick(24);
  h.refresh();
}

test("each tab carries its own kind's icon (query, table, view), closable and not dirty by default", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connect(bq, h);

    h.find({ id: "sidebar:tree" }).row("fruit").activate();
    await bq.app.drain(5000);
    h.find({ id: "sidebar:tree" }).row("fruit_view").activate();
    await bq.app.drain(5000);
    h.refresh();

    const tabs = h.find({ id: "tabs" }).tabs;
    assert.equal(tabs.length, 3);
    assert.deepEqual(tabs[0].descriptor.icon, { codicon: "file-code", fallback: "QRY" });
    assert.deepEqual(tabs[1].descriptor.icon, { codicon: "table", fallback: "TBL" });
    assert.deepEqual(tabs[2].descriptor.icon, { codicon: "layout", fallback: "VW" });
    for (const tab of tabs) {
      assert.equal(tab.descriptor.closable, true);
      assert.ok(!tab.descriptor.is_dirty, `${tab.title} shouldn't be dirty yet`);
    }
  } finally {
    h.close();
  }
});

test("the unsaved marker appears once a query tab's text changes, and clears once Save runs", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connect(bq, h);
    h.refresh();
    assert.ok(!h.find({ id: "tabs" }).tabs[0].descriptor.is_dirty);

    bq.tabs[0].doc.setText("select 1");
    h.refresh();
    assert.equal(h.find({ id: "tabs" }).tabs[0].descriptor.is_dirty, true);

    h.clickText("Save");
    h.refresh();
    h.type("Saved");
    h.press("Enter");
    await bq.app.drain(5000);
    h.refresh();
    assert.ok(!h.find({ id: "tabs" }).tabs[0].descriptor.is_dirty);
  } finally {
    h.close();
  }
});

test("the tab strip's own close button and Ctrl+W both close a tab", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connect(bq, h);
    h.clickText("+");
    h.clickText("+");
    h.refresh();
    assert.equal(bq.tabs.length, 3);

    h.find({ id: "tabs" }).tabs[1].close();
    h.refresh();
    assert.equal(bq.tabs.length, 2);

    assert.equal(bq.activeTabIndex, bq.tabs.length - 1);
    h.press("w", { ctrl: true });
    h.refresh();
    assert.equal(bq.tabs.length, 1);
  } finally {
    h.close();
  }
});

test("closing a tab to the left of a non-last active tab keeps the same tab active", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connect(bq, h);
    h.clickText("+");
    h.clickText("+");
    h.clickText("+");
    h.refresh();
    assert.deepEqual(bq.tabs.map((t: { title: string }) => t.title), ["Query #1", "Query #2", "Query #3", "Query #4"]);

    // Activate "Query #3" (index 2), then close "Query #1" (index 0), to its
    // left. "Query #3" should stay active at its new index, 1 -- not get
    // bumped onto whatever now sits at index 2 ("Query #4").
    h.find({ id: "tabs" }).tabs[2].click();
    h.refresh();
    assert.equal(bq.activeTabIndex, 2);

    h.find({ id: "tabs" }).tabs[0].close();
    h.refresh();
    assert.deepEqual(bq.tabs.map((t: { title: string }) => t.title), ["Query #2", "Query #3", "Query #4"]);
    assert.equal(bq.activeTabIndex, 1);
    assert.equal(bq.tabs[bq.activeTabIndex].title, "Query #3");
  } finally {
    h.close();
  }
});

test("Close Tabs to Right re-activates index only when the active tab was one of the closed ones", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connect(bq, h);
    h.clickText("+");
    h.clickText("+");
    h.clickText("+");
    h.refresh();
    assert.deepEqual(bq.tabs.map((t: { title: string }) => t.title), ["Query #1", "Query #2", "Query #3", "Query #4"]);

    // Activate "Query #2" (index 1), then Close Tabs to Right of "Query #3"
    // (index 2): the active tab ("Query #2") is to the left of index and
    // wasn't closed, so it should still be active afterwards.
    h.find({ id: "tabs" }).tabs[1].click();
    h.refresh();
    assert.equal(bq.activeTabIndex, 1);

    h.rightClickText("Query #3");
    h.refresh();
    h.clickText("Close Tabs to Right");
    await bq.app.drain(5000);
    h.refresh();
    assert.deepEqual(bq.tabs.map((t: { title: string }) => t.title), ["Query #1", "Query #2", "Query #3"]);
    assert.equal(bq.activeTabIndex, 1);
    assert.equal(bq.tabs[bq.activeTabIndex].title, "Query #2");
  } finally {
    h.close();
  }
});

test("middle-click closes a tab, and Ctrl+T opens a fresh query tab", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connect(bq, h);
    h.refresh();

    h.press("t", { ctrl: true });
    h.refresh();
    assert.equal(bq.tabs.length, 2);
    assert.equal(bq.activeTabIndex, 1);
    assert.equal(bq.tabs[1].doc.getText(), "");

    const at = h.locateAll("Query #1")[0];
    h.middleClickAt(at[0], at[1]);
    h.refresh();
    assert.equal(bq.tabs.length, 1);
    assert.equal(bq.tabs[0].title, "Query #2");
  } finally {
    h.close();
  }
});

test("a right-click on a tab opens Close/Close Others/Close All/Close Tabs to Right/Duplicate, each doing what it says", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connect(bq, h);
    h.clickText("+");
    h.clickText("+");
    h.refresh();
    assert.deepEqual(bq.tabs.map((t: { title: string }) => t.title), ["Query #1", "Query #2", "Query #3"]);

    // Close Tabs to Right of "Query #1" drops "Query #2"/"Query #3".
    h.rightClickText("Query #1");
    h.refresh();
    h.assertText("Close", "Close Others", "Close All", "Close Tabs to Right", "Duplicate");
    h.clickText("Close Tabs to Right");
    await bq.app.drain(5000);
    h.refresh();
    assert.deepEqual(bq.tabs.map((t: { title: string }) => t.title), ["Query #1"]);

    // `_tabSeq` keeps counting up across closes (real Beekeeper's own
    // "Query #N" numbering does too), so this tab is "Query #4", not
    // "Query #2" -- its title is read back rather than assumed.
    h.clickText("+");
    h.refresh();
    bq.tabs[1].doc.setText("select 2");
    assert.equal(bq.tabs.length, 2);
    const secondTitle = bq.tabs[1].title;

    // Duplicate (dirty text "select 2") inserts a copy right after it,
    // same text but its own fresh unsaved-changes baseline.
    h.rightClickText(secondTitle);
    h.refresh();
    h.clickText("Duplicate");
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(bq.tabs.length, 3);
    assert.equal(bq.tabs[2].doc.getText(), "select 2");
    assert.equal(bq.activeTabIndex, 2);

    // Close Others on "Query #1" drops both "Query #2" and its own duplicate,
    // once the user confirms: both have unsaved text.
    h.rightClickText("Query #1");
    h.refresh();
    h.clickText("Close Others");
    h.refresh();
    h.assertText("Close other tabs?", "You have 2 unsaved tabs. Are you sure?");
    h.press("Enter");
    for (let i = 0; i < 100 && bq.tabs.length > 1; i++) await new Promise((r) => setTimeout(r, 10));
    h.refresh();
    assert.deepEqual(bq.tabs.map((t: { title: string }) => t.title), ["Query #1"]);

    // Close on the one remaining tab, via the menu rather than the ×.
    h.rightClickText("Query #1");
    h.refresh();
    h.clickText("Close");
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(bq.tabs.length, 0);

    h.clickText("+");
    h.clickText("+");
    h.refresh();
    assert.equal(bq.tabs.length, 2);
    h.rightClickText(bq.tabs[0].title);
    h.refresh();
    h.clickText("Close All");
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(bq.tabs.length, 0);
  } finally {
    h.close();
  }
});

test("dragging a tab reorders the strip, and the dragged tab ends up active", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connect(bq, h);
    h.clickText("+");
    h.clickText("+");
    h.refresh();
    assert.deepEqual(bq.tabs.map((t: { title: string }) => t.title), ["Query #1", "Query #2", "Query #3"]);
    assert.equal(bq.activeTabIndex, 2); // "Query #3", the last one opened

    // Picking "Query #1" up to drag it is also a press on it, so it
    // becomes the active tab before the drag resolves into a reorder --
    // same as a plain click would (`_onTabReorder`'s own doc).
    const from = h.locateAll("Query #1")[0];
    const to = h.locateAll("Query #3")[0];
    h.dragAt(from, to);
    h.refresh();

    assert.deepEqual(bq.tabs.map((t: { title: string }) => t.title), ["Query #2", "Query #3", "Query #1"]);
    assert.equal(bq.activeTabIndex, 2);
    assert.equal(bq.tabs[bq.activeTabIndex].title, "Query #1");
  } finally {
    h.close();
  }
});
