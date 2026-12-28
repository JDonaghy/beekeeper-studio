// Headless coverage of a table's Structure tab: opening it from the sidebar
// menu and from a table tab's footer, its pills, the Data button, and a view
// showing columns only.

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

const ORDERS_STRUCTURE = {
  columns: [
    { name: "id", dataType: "INTEGER", nullable: false, defaultValue: null, extra: null, comment: null, primaryKey: true },
    { name: "status", dataType: "TEXT", nullable: false, defaultValue: "'pending'", extra: null, comment: null, primaryKey: false },
  ],
  indexes: [{ name: "orders_status_idx", unique: false, primary: false, columns: "status DESC" }],
  relations: [{ name: "fk_orders_customer", column: "customer_id", fkSchema: null, fkTable: "customers", fkColumn: "id", onUpdate: "NO ACTION", onDelete: "CASCADE" }],
  triggers: [{ name: "orders_audit", timing: null, manipulation: null, action: null, condition: null, sql: "CREATE TRIGGER orders_audit\n  AFTER UPDATE ON orders BEGIN SELECT 1; END" }],
  rowCount: 42,
  sizeBytes: null,
};

/** A `DbService` with one table and one view; `describeCalls` records every `describeTable` call. */
function fakeDb(describeCalls: unknown[][]) {
  return {
    async connect() {
      return {
        async query() { return []; },
        async listTables() {
          return [
            { name: "orders", schema: null, kind: "table" },
            { name: "order_totals", schema: null, kind: "view" },
          ];
        },
        async listColumns() { return []; },
        async describeTable(table: string, schema: string | null, kind: string) {
          describeCalls.push([table, schema, kind]);
          if (kind === "view") {
            return { ...ORDERS_STRUCTURE, columns: [ORDERS_STRUCTURE.columns[0]], indexes: [], relations: [], triggers: [], rowCount: null };
          }
          return ORDERS_STRUCTURE;
        },
        async selectTop() { return { columns: ["id"], rows: [[1]], rowCount: 1, totalRows: 1 }; },
        async close() {},
      };
    },
  };
}

async function connected(describeCalls: unknown[][] = []) {
  const bq = new BeekeeperQuadraui(110, 40, fakeDb(describeCalls), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  bq.form.path = "mem";
  clickButton(h, "conn:connect");
  await bq.app.drain(5000);
  h.refresh();
  h.tick(24);
  h.refresh();
  return { bq, h };
}

/** Right-clicks `table`'s sidebar row: the left-most place its name painted, since a tab title or a grid can show it too. */
async function openStructure(bq: InstanceType<typeof BeekeeperQuadraui>, h: ReturnType<typeof harness>, table: string) {
  const spots: [number, number][] = h.locateAll(table);
  const leftmost = spots.reduce((best, spot, i) => (spot[0] < spots[best][0] ? i : best), 0);
  h.rightClickText(table, leftmost);
  h.refresh();
  h.clickText("View Structure");
  await bq.app.drain(5000);
  h.refresh();
}

test("View Structure opens a Structure tab whose pills switch between columns, indexes, relations and triggers", async () => {
  const describeCalls: unknown[][] = [];
  const { bq, h } = await connected(describeCalls);
  try {
    await openStructure(bq, h, "orders");
    assert.deepEqual(describeCalls, [["orders", null, "table"]]);
    const tab = bq.tabs[bq.activeTabIndex];
    assert.equal(tab.kind, "structure");
    assert.equal(tab.title, "orders");

    h.assertText("Columns", "Indexes", "Relations", "Triggers");
    h.assertText("Default Value", "'pending'", "42 rows");

    h.clickText("Indexes");
    h.refresh();
    h.assertText("orders_status_idx", "status DESC");
    h.assertNotText("'pending'");

    h.clickText("Relations");
    h.refresh();
    h.assertText("fk_orders_customer", "customers", "CASCADE");
    // SQLite-style relations have no schema, so there is no FK Schema column.
    h.assertNotText("FK Schema");

    h.clickText("Triggers");
    h.refresh();
    // The statement is shown on one line.
    h.assertText("CREATE TRIGGER orders_audit AFTER UPDATE ON orders");

    // Opening it again reveals the same tab instead of a second one.
    const count = bq.tabs.length;
    await openStructure(bq, h, "orders");
    assert.equal(bq.tabs.length, count);
    assert.equal(describeCalls.length, 1);
  } finally {
    h.close();
  }
});

test("the Structure tab's Data button and a table tab's Structure button each open the other", async () => {
  const { bq, h } = await connected();
  try {
    await openStructure(bq, h, "orders");
    clickButton(h, `${bq.tabs[bq.activeTabIndex].id}:footer:data`);
    await bq.app.drain(5000);
    h.refresh();
    const dataTab = bq.tabs[bq.activeTabIndex];
    assert.equal(dataTab.kind, "table");
    assert.equal(dataTab.title, "orders");

    clickButton(h, `${dataTab.id}:footer:structure`);
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(bq.tabs[bq.activeTabIndex].kind, "structure");
    assert.equal(bq.tabs.filter((t: { kind: string }) => t.kind === "structure").length, 1);
  } finally {
    h.close();
  }
});

test("a view's Structure tab shows its columns and no pills", async () => {
  const describeCalls: unknown[][] = [];
  const { bq, h } = await connected(describeCalls);
  try {
    await openStructure(bq, h, "order_totals");
    assert.deepEqual(describeCalls, [["order_totals", null, "view"]]);
    h.assertText("Default Value");
    h.assertNotText("Indexes");
  } finally {
    h.close();
  }
});

test("Refresh reloads the structure", async () => {
  const describeCalls: unknown[][] = [];
  const { bq, h } = await connected(describeCalls);
  try {
    await openStructure(bq, h, "orders");
    clickButton(h, `${bq.tabs[bq.activeTabIndex].id}:footer:refresh`);
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(describeCalls.length, 2);
    h.assertText("'pending'");
  } finally {
    h.close();
  }
});
