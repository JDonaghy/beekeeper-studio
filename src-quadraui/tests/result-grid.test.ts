// Headless coverage of a query tab's results grid: a header click sorts
// the loaded rows, a second click reverses them, and a dragged column
// divider keeps its new width across later renders.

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

/** A `DbService` whose every query returns the same three fruit, out of order, one with a NULL count. */
function fakeDb() {
  return {
    async connect() {
      return {
        async query() {
          return [{ columns: ["fruit", "qty"], rows: [["pear", 3], ["apple", 10], ["fig", null]], rowCount: 3 }];
        },
        async listTables() { return []; },
        async listColumns() { return []; },
        async close() {},
      };
    },
  };
}

async function runQuery(bq: InstanceType<typeof BeekeeperQuadraui>, h: ReturnType<typeof harness>) {
  bq.form.path = "mem";
  clickButton(h, "conn:connect");
  await bq.app.drain(5000);
  h.refresh();
  h.tick(24);
  h.refresh();
  bq.tabs[0].doc.setText("select 1");
  h.clickText("Run");
  await bq.app.drain(5000);
  h.refresh();
}

/** The fruit column's values, top to bottom, as the grid paints them. */
function fruitOrder(h: ReturnType<typeof harness>): string[] {
  return ["apple", "fig", "pear"]
    .map((name) => [name, h.locateAll(name)[0][1]] as [string, number])
    .sort((a, b) => a[1] - b[1])
    .map(([name]) => name);
}

test("a header click sorts a query result's rows, and a second click reverses them", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await runQuery(bq, h);
    assert.deepEqual(fruitOrder(h), ["pear", "apple", "fig"]);

    h.clickText("fruit");
    h.refresh();
    assert.deepEqual(fruitOrder(h), ["apple", "fig", "pear"]);

    h.clickText("fruit");
    h.refresh();
    assert.deepEqual(fruitOrder(h), ["pear", "fig", "apple"]);

    // Numbers sort numerically, NULL first: 10 after 3, not before it.
    h.clickText("qty");
    h.refresh();
    assert.deepEqual(fruitOrder(h), ["fig", "pear", "apple"]);
  } finally {
    h.close();
  }
});

test("dragging a results column divider widens the column, and the width survives a re-render", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await runQuery(bq, h);
    const [fruitX, headerY] = h.locateAll("fruit")[0];
    const qtyBefore = h.locateAll("qty")[0][0];
    // `locateAll` gives the centre of the text. qty's header starts
    // 1.5 cells left of that, after one padding cell, and the fruit/qty
    // divider is the cell before that padding. Dragging it right moves
    // qty's header right.
    const divider = qtyBefore - 1.5 - 2 + 0.5;
    assert.ok(divider > fruitX, "expected the fruit/qty divider between the two headers");
    h.dragAt([divider, headerY], [divider + 6, headerY]);
    h.refresh();
    const qtyAfter = h.locateAll("qty")[0][0];
    assert.ok(qtyAfter > qtyBefore, `qty header should move right of ${qtyBefore}, is at ${qtyAfter}`);

    const tab = bq.tabs[0] as { results: { columnOverrides?: unknown[] }[] };
    assert.ok(tab.results[0].columnOverrides, "the dragged widths should be kept on the result");
    h.refresh();
    assert.equal(h.locateAll("qty")[0][0], qtyAfter);
  } finally {
    h.close();
  }
});
