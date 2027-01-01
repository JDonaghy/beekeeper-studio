// A table tab over a fake `widgets` table, for the headless table-editing
// tests: a `DbService` that keeps the rows and applies changes to them, a
// connected workspace with the table open, and readers for the grid.

const assert = require("node:assert/strict");
const { harness } = require("@quadraui/node/testing");
const { BeekeeperQuadraui } = require("../../main.ts");
const { clickButton } = require("./click-button.ts");

export type H = ReturnType<typeof harness>;
export type Row = { id: number; name: string | null; price: number | null };

function fakeConnectionStore() {
  return {
    async list() { return []; },
    async get() { return null; },
    async save(input: unknown) { return { id: 1, ...(input as object) }; },
    async remove() {},
  };
}

/**
 * A `widgets` table (or, with `kind: "view"`, a view) whose rows live in
 * `rows`, so an applied change shows on the next page load. Every
 * `applyChanges` call is recorded; `failApply` makes it reject.
 */
function editableDb(rows: Row[], options: { kind?: "table" | "view"; failApply?: string } = {}) {
  const applied: unknown[] = [];
  const selects: { offset: number; orderBy?: unknown }[] = [];
  const db = {
    async connect() {
      return {
        async query() { return []; },
        async listTables() { return [{ name: "widgets", schema: null, kind: options.kind ?? "table" }]; },
        async listColumns() {
          return [
            { name: "id", dataType: "integer", nullable: false, primaryKey: options.kind !== "view" },
            { name: "name", dataType: "text", nullable: true, primaryKey: false },
            { name: "price", dataType: "real", nullable: true, primaryKey: false },
          ];
        },
        async selectTop(_table: string, o: { offset: number; limit: number; orderBy?: unknown }) {
          selects.push({ offset: o.offset, orderBy: o.orderBy });
          const page = rows.slice(o.offset, o.offset + o.limit);
          return { columns: ["id", "name", "price"], rows: page.map((r) => [r.id, r.name, r.price]), rowCount: page.length, totalRows: rows.length };
        },
        async applyChanges(changes: {
          inserts: { data: Record<string, unknown>[] }[];
          updates: { column: string; primaryKeys: { value: unknown }[]; value: unknown }[];
          deletes: { primaryKeys: { value: unknown }[] }[];
        }) {
          applied.push(changes);
          if (options.failApply) throw new Error(options.failApply);
          for (const insert of changes.inserts) {
            const data = insert.data[0] as Partial<Row>;
            rows.push({ id: Math.max(0, ...rows.map((r) => r.id)) + 1, name: data.name ?? null, price: data.price ?? null });
          }
          for (const update of changes.updates) {
            const row = rows.find((r) => r.id === update.primaryKeys[0].value);
            if (row) (row as Record<string, unknown>)[update.column] = update.value;
          }
          for (const del of changes.deletes) {
            const i = rows.findIndex((r) => r.id === del.primaryKeys[0].value);
            if (i !== -1) rows.splice(i, 1);
          }
        },
        async close() {},
      };
    },
  };
  return { db, applied, selects };
}

function widgets(): Row[] {
  return [
    { id: 1, name: "nut", price: 0.5 },
    { id: 2, name: "bolt", price: 0.75 },
    { id: 3, name: "washer", price: 0.1 },
  ];
}

/** Connected, with the `widgets` table open in a table tab. */
async function openWidgets(db: unknown) {
  const bq = new BeekeeperQuadraui(110, 30, db, fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  bq.form.path = "mem";
  clickButton(h, "conn:connect");
  await bq.app.drain(5000);
  h.refresh();
  h.find({ id: "sidebar:tree" }).row("widgets").activate();
  await bq.app.drain(5000);
  h.refresh();
  // Lets the "Connected" toast expire: it covers the footer's right end.
  h.tick(24);
  const tab = bq.tabs[bq.activeTabIndex];
  assert.equal(tab.kind, "table");
  return { bq, h, tab };
}

/** A context-menu pick's work isn't awaited by `drain` (it arrives through `onEvent`), so wait for its effect. */
async function until(done: () => boolean) {
  for (let i = 0; i < 100 && !done(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(done(), "timed out waiting");
}

/** Where the grid's first new row ("+" in its number column) painted, searched inside the grid's own rect so the tab strip's or the filter bar's "+" never matches. */
function gridPlus(h: H, tab: { id: string; reloadSeq: number }): [number, number] {
  const r = h.widgetRect(`${tab.id}:results:${tab.reloadSeq}`);
  assert.ok(r, "the grid didn't paint");
  const at = h
    .locateAll("+")
    .find(([x, y]: [number, number]) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height);
  assert.ok(at, "no new row in the grid");
  return at;
}

/** Whether footer button `id` painted this frame. */
function hasWidget(h: H, id: string): boolean {
  try {
    h.find({ id });
    return true;
  } catch {
    return false;
  }
}

/** The grid's rows, as the cells each one shows. */
function gridRows(h: H, tab: { id: string; reloadSeq: number }): string[][] {
  return h.find({ id: `${tab.id}:results:${tab.reloadSeq}` }).rows.map((r: { cells: string[] }) => r.cells);
}

/** The background of grid row `i`'s first data cell, or `null` when it has none. */
function rowBg(h: H, tab: { id: string; reloadSeq: number }, i: number) {
  return h.find({ id: `${tab.id}:results:${tab.reloadSeq}` }).rows[i].descriptor.cells[1].spans[0].bg ?? null;
}

module.exports = { editableDb, widgets, openWidgets, until, gridPlus, hasWidget, gridRows, rowBg };
