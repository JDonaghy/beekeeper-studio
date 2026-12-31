// The sidebar's Pinned list: Pin and Unpin from a table row's right-click
// menu, the Pinned heading and list above Entities, the "pinned" mark on a
// pinned table's Entities row, pins kept per saved connection and database,
// and an unsaved connection's pins lasting only until it disconnects.

const { clickButton } = require("./support/click-button.ts");
const test = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("@quadraui/node/testing");
const { BeekeeperQuadraui } = require("../main.ts");
const { createMemoryPinStore } = require("../services/memory-pin-store.ts");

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
        async query() { return [{ columns: ["id"], rows: [[1]], rowCount: 1 }]; },
        async listTables() {
          return [
            { name: "fruit", schema: null, kind: "table" },
            { name: "veggies", schema: null, kind: "table" },
          ];
        },
        async listColumns() {
          return [{ name: "veg_id", dataType: "integer", nullable: false, primaryKey: true }];
        },
        async selectTop() { return { columns: ["id"], rows: [], rowCount: 0, totalRows: 0 }; },
        async close() {},
      };
    },
  };
}

type App = InstanceType<typeof BeekeeperQuadraui>;
type Harness = ReturnType<typeof harness>;

async function connect(bq: App, h: Harness, id: number | null, path = "mem") {
  bq.form.id = id;
  bq.form.path = path;
  clickButton(h, "conn:connect");
  await bq.app.drain(5000);
  h.tick(24);
  h.refresh();
}

/** The screen's lines, top to bottom. */
function lines(h: Harness): string[] {
  return h.screen().split("\n");
}

/** The first line holding `text`, or -1. */
function lineOf(h: Harness, text: string): number {
  return lines(h).findIndex((l) => l.includes(text));
}

/**
 * Right-clicks `row` and picks `item`, then waits for the pin list to
 * change. A menu pick arrives through `onEvent`, whose promise `drain`
 * doesn't track, so this polls as `query-panels.test.ts` does.
 */
async function pick(bq: App, h: Harness, row: string, item: string) {
  const before = JSON.stringify(bq.pins);
  h.rightClickText(row);
  h.refresh();
  h.clickText(item);
  for (let i = 0; i < 100 && JSON.stringify(bq.pins) === before; i++) await new Promise((r) => setTimeout(r, 10));
  h.refresh();
}

test("Pin adds a table to a Pinned list above Entities, marks its row, and Unpin takes it away", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connect(bq, h, 4);
    assert.equal(lineOf(h, "PINNED"), -1);

    h.rightClickText("veggies");
    h.refresh();
    h.assertText("Pin");
    assert.equal(lineOf(h, "Unpin"), -1);
    h.press("Escape");
    h.refresh();
    await pick(bq, h, "veggies", "Pin");

    const pinned = lineOf(h, "PINNED");
    const entities = lineOf(h, "ENTITIES");
    assert.ok(pinned !== -1 && pinned < entities, h.screen());
    assert.match(lines(h)[pinned], /PINNED\s+1/);
    assert.match(lines(h)[pinned + 1], /veggies/);
    const entityRow = lines(h).findIndex((l, i) => i > entities && l.includes("veggies"));
    assert.match(lines(h)[entityRow], /\u25cf/);
    assert.doesNotMatch(lines(h).find((l, i) => i > entities && l.includes("fruit")) ?? "", /\u25cf/);

    h.rightClickText("veggies");
    h.refresh();
    h.assertText("Unpin");
    h.press("Escape");
    h.refresh();

    await pick(bq, h, "veggies", "Unpin");
    assert.equal(lineOf(h, "PINNED"), -1);
    assert.equal(lineOf(h, "\u25cf"), -1);
  } finally {
    h.close();
  }
});

test("a saved connection's pins come back after a reconnect, in the order they were pinned", async () => {
  const pins = createMemoryPinStore();
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore(), undefined, pins);
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connect(bq, h, 4, "/tmp/a.db");
    await pick(bq, h, "veggies", "Pin");
    await pick(bq, h, "fruit", "Pin");
    assert.deepEqual(bq.pins.map((p: { name: string }) => p.name), ["veggies", "fruit"]);

    await (bq as unknown as { _disconnectToConnectionsScreen(): Promise<void> })._disconnectToConnectionsScreen();
    assert.deepEqual(bq.pins, []);
    h.refresh();
    await connect(bq, h, 4, "/tmp/a.db");
    assert.deepEqual(bq.pins.map((p: { name: string }) => p.name), ["veggies", "fruit"]);
    const pinned = lineOf(h, "PINNED");
    assert.match(lines(h)[pinned + 1], /veggies/);
    assert.match(lines(h)[pinned + 2], /fruit/);

    // Another database on the same connection has pins of its own.
    await (bq as unknown as { _disconnectToConnectionsScreen(): Promise<void> })._disconnectToConnectionsScreen();
    h.refresh();
    await connect(bq, h, 4, "/tmp/b.db");
    assert.deepEqual(bq.pins, []);
  } finally {
    h.close();
  }
});

test("an unsaved connection's pins last until it disconnects", async () => {
  const pins = createMemoryPinStore();
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore(), undefined, pins);
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connect(bq, h, null);
    await pick(bq, h, "fruit", "Pin");
    assert.deepEqual(bq.pins.map((p: { name: string }) => p.name), ["fruit"]);
    assert.deepEqual(await pins.list({ connectionId: 0, databaseName: "mem" }), []);

    await (bq as unknown as { _disconnectToConnectionsScreen(): Promise<void> })._disconnectToConnectionsScreen();
    h.refresh();
    await connect(bq, h, null);
    assert.deepEqual(bq.pins, []);
  } finally {
    h.close();
  }
});

test("a pinned table expands in the Pinned list without expanding its Entities row", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connect(bq, h, 4);
    await pick(bq, h, "veggies", "Pin");
    await (bq as unknown as { _togglePinExpand(path: number[]): Promise<void> })._togglePinExpand([1]);
    await bq.app.drain(5000);
    h.refresh();
    // The sidebar is narrow on a terminal, so the column's name is cut short; its type isn't.
    const columnLines = lines(h).filter((l) => l.includes("integer"));
    assert.equal(columnLines.length, 1, h.screen());
    assert.ok(lineOf(h, "integer") < lineOf(h, "ENTITIES"));
    assert.equal(bq.expandedTables.size, 0);
  } finally {
    h.close();
  }
});
