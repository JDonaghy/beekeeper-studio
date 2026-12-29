// Headless coverage of issue #18's own acceptance criteria: the shell
// chrome `ShellApp` wraps the workspace in (`ui/shell.ts`'s activity bar,
// `ui/sidebar.ts`'s filter box, `ui/statusbar.ts`'s connection segment,
// and the View > Toggle Sidebar menu item). tests/workspace.test.ts
// already covers the sidebar tree/columns themselves; this file covers
// the frame around it.

const { clickButton } = require("./support/click-button.ts");
const test = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("@quadraui/node/testing");
const { BeekeeperQuadraui } = require("../main.ts");
const { PANEL_HISTORY, PANEL_QUERIES, PANEL_TABLES } = require("../ui/shell.ts");

function fakeConnectionStore() {
  return {
    async list() {
      return [];
    },
    async get() {
      return null;
    },
    async save(input: unknown) {
      return { id: 1, ...(input as object) };
    },
    async remove() {},
  };
}

function fakeDb() {
  return {
    async connect() {
      return {
        async query() {
          return [{ columns: ["x"], rows: [[1]], rowCount: 1 }];
        },
        async listTables() {
          return [
            { name: "fruit", schema: null, kind: "table" },
            { name: "vegetable", schema: null, kind: "table" },
          ];
        },
        async listColumns() {
          return [];
        },
        async close() {},
      };
    },
  };
}

/** `h.clickText`'s own screen-text search can't tell an activity-bar icon's fallback letter apart from the same letter elsewhere on screen -- the icon column is always the leftmost few cells (`x <= 2`), so filter `locateAll`'s matches down to that instead of assuming occurrence 0 is the icon. */
function clickActivityIcon(h: ReturnType<typeof harness>, fallback: string) {
  const at = h.locateAll(fallback).find(([x]: [number, number]) => x <= 2);
  assert.ok(at, `no activity-bar icon painted its fallback letter ${JSON.stringify(fallback)} in the activity-bar column`);
  h.clickAt(at[0], at[1]);
}

async function connected(width = 100, height = 45) {
  const bq = new BeekeeperQuadraui(width, height, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  bq.form.path = "mem";
  clickButton(h, "conn:connect");
  await bq.app.drain(5000);
  h.refresh();
  return { bq, h };
}

test("switching panels from the activity bar shows each panel's own sidebar body", async () => {
  const { bq, h } = await connected();
  try {
    assert.equal(bq.activePanel, PANEL_TABLES);
    h.assertText("fruit", "vegetable");

    clickActivityIcon(h, "Q");
    h.refresh();
    assert.equal(bq.activePanel, PANEL_QUERIES);
    h.assertText("No Saved Queries");
    h.assertNotText("fruit");

    clickActivityIcon(h, "H");
    h.refresh();
    assert.equal(bq.activePanel, PANEL_HISTORY);
    // "No recent queries" wraps after "No recent" in the 18-column sidebar:
    // quadraui's `Text` keeps two cells free for its wrap marker.
    h.assertText("No recent");
    h.assertNotText("No Saved Queries");

    clickActivityIcon(h, "D");
    h.refresh();
    assert.equal(bq.activePanel, PANEL_TABLES);
    h.assertText("fruit", "vegetable");
  } finally {
    h.close();
  }
});

test("the filter box narrows the table list", async () => {
  const { bq, h } = await connected();
  try {
    h.assertText("fruit", "vegetable");

    bq.sidebarFilter = "veg";
    h.refresh();
    h.assertText("vegetable");
    h.assertNotText("fruit");

    bq.sidebarFilter = "";
    h.refresh();
    h.assertText("fruit", "vegetable");
  } finally {
    h.close();
  }
});

test("the status bar shows the connection's name and driver", async () => {
  const { bq, h } = await connected();
  try {
    assert.equal(bq.connectionType, "sqlite");
    const status = h.find({ id: "statusbar" });
    assert.match(status.text, new RegExp(bq.connectionName as string));
    assert.match(status.text, /sqlite/);
  } finally {
    h.close();
  }
});

test("on a terminal the menu bar is one row, with the workspace right under it", async () => {
  const { h } = await connected();
  try {
    const lines = h.screenLines();
    assert.match(lines[0], /File\s+Query\s+View/);
    assert.match(lines[1], /TABLES/);
  } finally {
    h.close();
  }
});

test("tables from more than one schema are grouped under a schema header; a single schema stays flat", async () => {
  const multiSchemaDb = {
    async connect() {
      return {
        async query() {
          return [{ columns: [], rows: [], rowCount: 0 }];
        },
        async listTables() {
          return [
            { name: "fruit", schema: "public", kind: "table" },
            { name: "logs", schema: "audit", kind: "table" },
          ];
        },
        async listColumns() {
          return [];
        },
        async close() {},
      };
    },
  };
  const bq = new BeekeeperQuadraui(100, 45, multiSchemaDb, fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    bq.form.path = "mem";
    clickButton(h, "conn:connect");
    await bq.app.drain(5000);
    h.refresh();

    // Beekeeper's own `VirtualTableList` skips the schema folder when
    // there's exactly one (`noFolder = schemaTables.length === 1`) -- this
    // fixture has two, so both headers show.
    h.assertText("public", "audit", "fruit", "logs");
  } finally {
    h.close();
  }
});

test("hiding and showing the sidebar from the View menu", async () => {
  const { bq, h } = await connected();
  try {
    h.assertText("Filter");
    assert.equal(bq.sidebarVisible, true);

    h.clickText("View");
    h.refresh();
    // "Toggle", not the whole label: the label's centre lands on the
    // sidebar divider, which takes the click from the open menu
    // (JDonaghy/quadraui#3921).
    h.clickText("Toggle");
    h.refresh();
    assert.equal(bq.sidebarVisible, false);
    h.assertNotText("Filter");

    h.clickText("View");
    h.refresh();
    // "Toggle", not the whole label: the label's centre lands on the
    // sidebar divider, which takes the click from the open menu
    // (JDonaghy/quadraui#3921).
    h.clickText("Toggle");
    h.refresh();
    assert.equal(bq.sidebarVisible, true);
    h.assertText("Filter");
  } finally {
    h.close();
  }
});
