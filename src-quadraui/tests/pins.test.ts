// The sidebar's Pinned list: a table row's pin button, which shows on hover
// and pins, the Pinned heading and list above Entities, the pinned icon that
// stays on a pinned table's Entities row and unpins it, the Pinned row's close
// button, pins kept per saved connection and database, and an unsaved
// connection's pins lasting only until it disconnects.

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

/** The terminal fallbacks of the row buttons: the pin on hover, the pinned icon, and the Pinned list's close. */
const PIN = "\u25cb";
const PINNED = "\u25cf";
const CLOSE = "\u00d7";

/** The screen line of `row` in the Pinned list or the Entities list, or -1. */
function rowLine(h: Harness, row: string, list: "pinned" | "entities"): number {
  const entities = lineOf(h, "ENTITIES");
  return lines(h).findIndex((l, i) => l.includes(row) && (list === "entities" ? i > entities : i < entities));
}

/** Moves the pointer onto `row` in `list`, so its on-hover button shows. */
function hover(h: Harness, row: string, list: "pinned" | "entities") {
  const y = rowLine(h, row, list);
  assert.ok(y !== -1, `${row} in ${list}:\n${h.screen()}`);
  h.dispatch({ MouseMoved: { buttons: {}, position: { x: lines(h)[y].indexOf(row) + 0.5, y: y + 0.5 } } });
  h.refresh();
}

/** quadraui's double-click interval (`dispatch.rs`'s `DOUBLE_CLICK_MS`), plus a margin. */
const DOUBLE_CLICK_MS = 450;
/** When each harness last clicked a row button. */
const lastClick = new WeakMap<Harness, number>();

/**
 * Hovers `row` in `list` and clicks its `glyph` button, then waits for the
 * pin list to change. A row action arrives through `onEvent`, whose promise
 * `drain` doesn't track, so this polls as `query-panels.test.ts` does.
 *
 * Pinning a table moves the rows under the pointer, so the next button can
 * sit on or next to the cell just clicked. A click that close within the
 * double-click interval is a double-click, which quadraui's `RowActionTree` swallows
 * instead of reporting as a second press, so the click waits the interval
 * out, as two separate clicks by a person would.
 */
async function clickRowButton(bq: App, h: Harness, row: string, list: "pinned" | "entities", glyph: string) {
  const before = JSON.stringify(bq.pins);
  hover(h, row, list);
  const y = rowLine(h, row, list);
  const x = lines(h)[y].indexOf(glyph);
  assert.ok(x !== -1, `no ${glyph} on ${row}'s row:\n${h.screen()}`);
  const since = Date.now() - (lastClick.get(h) ?? 0);
  if (since < DOUBLE_CLICK_MS) await new Promise((r) => setTimeout(r, DOUBLE_CLICK_MS - since));
  h.clickAt(x + 0.5, y + 0.5);
  lastClick.set(h, Date.now());
  for (let i = 0; i < 100 && JSON.stringify(bq.pins) === before; i++) await new Promise((r) => setTimeout(r, 10));
  h.refresh();
}

/** Pins `row` from its Entities pin button. */
function pin(bq: App, h: Harness, row: string) {
  return clickRowButton(bq, h, row, "entities", PIN);
}

test("a row's pin button shows on hover and pins the table into a Pinned list above Entities", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connect(bq, h, 4);
    assert.equal(lineOf(h, "PINNED"), -1);
    assert.equal(lineOf(h, PIN), -1, "no pin shows before a hover");

    hover(h, "veggies", "entities");
    assert.ok(lines(h)[rowLine(h, "veggies", "entities")].includes(PIN), h.screen());
    assert.ok(!lines(h)[rowLine(h, "fruit", "entities")].includes(PIN), "only the hovered row shows its pin");

    await pin(bq, h, "veggies");
    assert.deepEqual(bq.pins.map((p: { name: string }) => p.name), ["veggies"]);
    const pinned = lineOf(h, "PINNED");
    const entities = lineOf(h, "ENTITIES");
    assert.ok(pinned !== -1 && pinned < entities, h.screen());
    assert.match(lines(h)[pinned], /PINNED\s+1/);
    assert.match(lines(h)[pinned + 1], /veggies.*\u00d7/);
    assert.match(lines(h)[rowLine(h, "veggies", "entities")], /\u25cf/);
    assert.doesNotMatch(lines(h)[rowLine(h, "fruit", "entities")], /\u25cf/);
  } finally {
    h.close();
  }
});

test("the pinned icon on an Entities row and the close on a Pinned row each unpin the table", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connect(bq, h, 4);
    await pin(bq, h, "veggies");
    await pin(bq, h, "fruit");
    // Moving the pointer away leaves a pinned row's icon showing.
    h.dispatch({ MouseMoved: { buttons: {}, position: { x: 60.5, y: 40.5 } } });
    h.refresh();
    assert.match(lines(h)[rowLine(h, "veggies", "entities")], /\u25cf/);

    await clickRowButton(bq, h, "veggies", "entities", PINNED);
    assert.deepEqual(bq.pins.map((p: { name: string }) => p.name), ["fruit"]);
    await clickRowButton(bq, h, "fruit", "pinned", CLOSE);
    assert.deepEqual(bq.pins, []);
    assert.equal(lineOf(h, "PINNED"), -1);
    assert.equal(lineOf(h, PINNED), -1);
  } finally {
    h.close();
  }
});

test("a table row's right-click menu has no Pin or Unpin, as in Beekeeper", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    await connect(bq, h, 4);
    h.rightClickText("veggies");
    h.refresh();
    h.assertText("View Data", "Copy Name");
    h.assertNotText("Pin", "Unpin");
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
    await pin(bq, h, "veggies");
    await pin(bq, h, "fruit");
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
    await pin(bq, h, "fruit");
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
    await pin(bq, h, "veggies");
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
