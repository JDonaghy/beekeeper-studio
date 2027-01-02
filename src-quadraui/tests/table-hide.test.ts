// Hide in the sidebar table menu: a hidden table leaves the Entities list,
// the "N hidden" button opens the Hidden Entities dialog, and Unhide puts
// the table back.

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

const fakeDb = {
  async connect() {
    return {
      async query() { return [{ columns: ["x"], rows: [["ok"]], rowCount: 1 }]; },
      async listTables() {
        return [
          { name: "fruit", schema: null, kind: "table" },
          { name: "veggies", schema: null, kind: "view" },
          { name: "nuts", schema: null, kind: "table" },
        ];
      },
      async listColumns() { return [{ name: "id", dataType: "integer", nullable: false, primaryKey: true }]; },
      async selectTop() { return { columns: ["id"], rows: [[1]], rowCount: 1, totalRows: 1 }; },
      async applyChanges() {},
      async close() {},
    };
  },
};

async function workspace() {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb, fakeConnectionStore());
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

async function settle(bq: { app: { drain(ms: number): Promise<void> } }, h: ReturnType<typeof harness>) {
  await bq.app.drain(5000);
  h.refresh();
}

/** Hides a row through its menu, then waits for the store round trip: a menu pick's work isn't awaited by `drain`. */
async function hide(bq: any, h: ReturnType<typeof harness>, row: string) {
  const before = bq.hidden.length;
  h.rightClickText(row);
  h.refresh();
  h.clickText("Hide");
  for (let i = 0; i < 100 && bq.hidden.length === before; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(bq.hidden.length, before + 1);
  await settle(bq, h);
  h.tick(1);
  h.refresh();
}

test("Hide takes a table out of the Entities list and counts it under the list", async () => {
  const { bq, h } = await workspace();
  try {
    h.assertText("TBL fruit", "VW veggies", "TBL nuts");
    h.assertNotText("hidden");

    h.rightClickText("TBL fruit");
    h.refresh();
    h.assertText("Hide");
    h.press("Escape");
    await hide(bq, h, "TBL fruit");

    h.assertNotText("TBL fruit");
    h.assertText("VW veggies", "TBL nuts", "1 hidden");
    assert.match(h.find({ id: "sidebar:entities" }).text, /ENTITIES\s+2/);
  } finally {
    h.close();
  }
});

test("the N hidden button lists the hidden entities; Unhide puts one back", async () => {
  const { bq, h } = await workspace();
  try {
    for (const row of ["TBL fruit", "VW veggies"]) {
      await hide(bq, h, row);
    }
    h.assertText("2 hidden");

    clickButton(h, "sidebar:hidden");
    await settle(bq, h);
    h.assertText("Hidden Entities", "TBL fruit", "VW veggies", "Unhide");

    h.clickText("Unhide");
    await settle(bq, h);
    h.assertText("Hidden Entities", "VW veggies");
    assert.deepEqual(bq.hidden.map((e: { name: string }) => e.name), ["veggies"]);
    h.assertText("1 hidden");

    h.clickText("Unhide");
    await settle(bq, h);
    h.assertText("No hidden entities");
    assert.deepEqual(bq.hidden, []);

    h.press("Escape");
    await settle(bq, h);
    h.assertNotText("Hidden Entities");
    h.assertText("TBL fruit", "VW veggies", "TBL nuts");
    h.assertNotText("hidden");
  } finally {
    h.close();
  }
});

test("a hidden table stays pinned, as in Beekeeper's Pinned list", async () => {
  const { bq, h } = await workspace();
  try {
    h.rightClickText("TBL fruit");
    h.refresh();
    h.clickText("Pin");
    await settle(bq, h);
    await hide(bq, h, "TBL fruit");
    assert.match(h.find({ id: "sidebar:pinned-heading" }).text, /PINNED\s+1/);
    assert.match(h.find({ id: "sidebar:entities" }).text, /ENTITIES\s+2/);
  } finally {
    h.close();
  }
});
