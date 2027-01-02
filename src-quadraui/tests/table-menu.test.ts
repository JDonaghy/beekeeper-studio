// The sidebar table menu's schema actions -- SQL: Create, Rename, Drop,
// Truncate and Duplicate -- against a fake session that keeps its own table
// list, so each action's effect on the sidebar is visible.

const test = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("@quadraui/node/testing");
const { clickButton } = require("./support/click-button.ts");
const { BeekeeperQuadraui } = require("../main.ts");

type H = ReturnType<typeof harness>;
type Table = { name: string; schema: string | null; kind: "table" | "view" };

function fakeConnectionStore() {
  return {
    async list() { return []; },
    async get() { return null; },
    async save(input: unknown) { return { id: 1, ...(input as object) }; },
    async remove() {},
  };
}

/** A session over an in-memory table list; `calls` records each schema change, `failWith` makes the next one reject. */
function fakeDb() {
  const state = {
    tables: [
      { name: "fruit", schema: null, kind: "table" },
      { name: "veggies", schema: null, kind: "view" },
    ] as Table[],
    calls: [] as string[],
    failWith: null as string | null,
  };
  const change = async (call: string, apply: () => void) => {
    state.calls.push(call);
    if (state.failWith) throw new Error(state.failWith);
    apply();
  };
  const db = {
    async connect() {
      return {
        async query() { return [{ columns: ["x"], rows: [["ok"]], rowCount: 1 }]; },
        async listTables() { return state.tables.map((t) => ({ ...t })); },
        async listColumns() { return [{ name: "id", dataType: "integer", nullable: false, primaryKey: true }]; },
        async selectTop() { return { columns: ["id"], rows: [[1]], rowCount: 1, totalRows: 1 }; },
        async applyChanges() {},
        async createScript(name: string, _schema: string | null, kind: string) {
          return `create ${kind} ${name} (id integer primary key)`;
        },
        renameElement: (name: string, newName: string) =>
          change(`rename ${name} ${newName}`, () => { state.tables.find((t) => t.name === name)!.name = newName; }),
        dropElement: (name: string) =>
          change(`drop ${name}`, () => { state.tables = state.tables.filter((t) => t.name !== name); }),
        truncateTable: (name: string) => change(`truncate ${name}`, () => {}),
        duplicateTable: (name: string, newName: string) =>
          change(`duplicate ${name} ${newName}`, () => { state.tables.push({ name: newName, schema: null, kind: "table" }); }),
        async close() {},
      };
    },
  };
  return { db, state };
}

async function workspace() {
  const { db, state } = fakeDb();
  const bq = new BeekeeperQuadraui(100, 45, db, fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  bq.form.path = "mem";
  clickButton(h, "conn:connect");
  await bq.app.drain(5000);
  h.refresh();
  h.tick(24); // the "Connected" toast would cover the sidebar's corner
  h.refresh();
  return { bq, h, state };
}

async function settle(bq: { app: { drain(ms: number): Promise<void> } }, h: H) {
  await bq.app.drain(5000);
  h.refresh();
}

/** Waits for the screen to show `text`: a confirmed change runs a few promises past what `drain` waits for. */
async function untilShown(bq: { app: { drain(ms: number): Promise<void> } }, h: H, text: string) {
  for (let i = 0; i < 100; i++) {
    await bq.app.drain(50);
    h.refresh();
    if (h.screen().includes(text)) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  h.assertText(text);
}

async function pick(bq: any, h: H, row: string, item: string) {
  h.rightClickText(row);
  h.refresh();
  h.clickText(item);
  await settle(bq, h);
}

const toast = (title: string) => `${title} \u00d7`;

test("the menu offers SQL: Create, Rename, Drop, Truncate and Duplicate", async () => {
  const { h } = await workspace();
  try {
    h.rightClickText("TBL fruit");
    h.refresh();
    h.assertText("SQL: Create", "SQL: Select Top", "Rename", "Drop", "Truncate", "Duplicate", "Refresh");
    h.assertNotText("Import from File");
  } finally {
    h.close();
  }
});

test("SQL: Create opens a query tab holding the table's create script", async () => {
  const { bq, h } = await workspace();
  try {
    await pick(bq, h, "TBL fruit", "SQL: Create");
    const tab = bq.tabs[bq.activeTabIndex];
    assert.equal(tab.kind, "query");
    assert.match(tab.doc.getText(), /create\s+table\s+fruit/i);
  } finally {
    h.close();
  }
});

test("Drop asks first; Cancel keeps the table, the confirm drops it and reloads the list", async () => {
  const { bq, h, state } = await workspace();
  try {
    await pick(bq, h, "TBL fruit", "Drop");
    h.assertText("Really Drop fruit?", "This change cannot be undone", "Cancel", "Drop fruit");
    h.press("Escape");
    await settle(bq, h);
    assert.deepEqual(state.calls, []);
    h.assertText("TBL fruit");

    await pick(bq, h, "TBL fruit", "Drop");
    h.press("Enter");
    await untilShown(bq, h, toast("drop completed successfully"));
    assert.deepEqual(state.calls, ["drop fruit"]);
    h.assertNotText("TBL fruit");
  } finally {
    h.close();
  }
});

test("Truncate asks first, then empties the table and leaves it listed", async () => {
  const { bq, h, state } = await workspace();
  try {
    await pick(bq, h, "TBL fruit", "Truncate");
    h.assertText("Really Truncate fruit?", "Truncate fruit");
    h.press("Enter");
    await untilShown(bq, h, toast("truncate completed successfully"));
    assert.deepEqual(state.calls, ["truncate fruit"]);
    h.assertText("TBL fruit");
  } finally {
    h.close();
  }
});

test("Truncate and Duplicate are dimmed on a view, and SQLite's Rename too", async () => {
  const { bq, h, state } = await workspace();
  try {
    for (const item of ["Truncate", "Duplicate", "Rename"]) {
      h.rightClickText("VW veggies");
      h.refresh();
      h.clickText(item);
      await settle(bq, h);
      h.assertNotText("Really Truncate");
      h.assertNotText("Duplicate veggies");
      h.assertNotText("Rename view");
      h.press("Escape");
      await settle(bq, h);
    }
    assert.deepEqual(state.calls, []);
  } finally {
    h.close();
  }
});

test("Rename asks for the new name, then renames and reloads the list", async () => {
  const { bq, h, state } = await workspace();
  try {
    await pick(bq, h, "TBL fruit", "Rename");
    h.assertText("Rename table", "Apply");
    for (let i = 0; i < "fruit".length; i++) h.press("Backspace");
    h.type("berries");
    h.press("Enter");
    await settle(bq, h);
    assert.deepEqual(state.calls, ["rename fruit berries"]);
    h.assertText("TBL berries", toast("rename completed successfully"));
    h.assertNotText("TBL fruit");
  } finally {
    h.close();
  }
});

test("Duplicate starts from <name>_copy and refuses the same name or an empty one", async () => {
  const { bq, h, state } = await workspace();
  try {
    await pick(bq, h, "TBL fruit", "Duplicate");
    h.assertText("Duplicate fruit?", "fruit_copy");
    for (let i = 0; i < "fruit_copy".length; i++) h.press("Backspace");
    h.press("Enter");
    await settle(bq, h);
    h.assertText(toast("Please enter a name for the new table."));
    h.tick(24);

    await pick(bq, h, "TBL fruit", "Duplicate");
    for (let i = 0; i < "_copy".length; i++) h.press("Backspace");
    h.press("Enter");
    await settle(bq, h);
    h.assertText(toast("Sorry, you can't duplicate with the same name."));
    assert.deepEqual(state.calls, []);
    h.tick(24);
    h.refresh();

    await pick(bq, h, "TBL fruit", "Duplicate");
    h.press("Enter");
    await settle(bq, h);
    assert.deepEqual(state.calls, ["duplicate fruit fruit_copy"]);
    h.assertText("TBL fruit_copy", toast("duplicate completed successfully"));
  } finally {
    h.close();
  }
});

test("a failed change shows the driver's message and leaves the list alone", async () => {
  const { bq, h, state } = await workspace();
  try {
    state.failWith = "table is locked";
    await pick(bq, h, "TBL fruit", "Drop");
    h.press("Enter");
    await untilShown(bq, h, toast("Error performing drop: table is locked"));
    h.assertText("TBL fruit");
  } finally {
    h.close();
  }
});
