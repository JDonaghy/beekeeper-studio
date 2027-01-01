// How the quadraui shell reaches each parity screen, shared by the TUI dump
// (`tui-dump.ts`) and the native capture (`scene.ts`). Everything is
// addressed by widget id or visible text through `@quadraui/node/testing`,
// never by pixel position, so a layout change can't send a step astray.

import { FIXTURE_DB_PATH, type ScreenId } from "./config.ts";

const { clickButton } = require("../../tests/support/click-button.ts");

/** A `ConnectionStore` backed by a plain in-memory map, pre-seeded with the fixture connection -- never touches a real appdb. */
export function fakeConnectionStoreSeededWithFixture() {
  const rows = new Map<number, Record<string, unknown>>([
    [1, { id: 1, name: "Parity Fixture", driver: "sqlite", rememberPassword: false, path: FIXTURE_DB_PATH }],
  ]);
  let nextId = 2;
  return {
    async list() {
      return Array.from(rows.values()).map((r) => ({ id: r.id, name: r.name, driver: r.driver }));
    },
    async get(id: number) {
      const row = rows.get(id);
      return row ? { ...row } : null;
    },
    async save(input: { id?: number } & Record<string, unknown>) {
      const id = input.id ?? nextId++;
      const record = { ...input, id };
      rows.set(id, record);
      return { ...record };
    },
    async remove(id: number) {
      rows.delete(id);
    },
  };
}

// Loosely typed: `BeekeeperQuadraui` and the harness come from `require`.
type Shell = any;
type Harness = any;

async function settle(bq: Shell, h: Harness): Promise<void> {
  await bq.app.drain(10000);
  h.refresh();
}

/** The connection screen with the seeded fixture connection selected. */
async function toConnections(bq: Shell, h: Harness): Promise<void> {
  h.clickText("Parity Fixture");
  await settle(bq, h);
}

/** Connected to the fixture, `select * from customers` run in the first query tab, `customers` expanded in the sidebar. */
async function toWorkspace(bq: Shell, h: Harness): Promise<void> {
  clickButton(h, "conn:connect");
  await settle(bq, h);
  // Lets the "Connected" toast time out: Beekeeper shows none on connect,
  // and it would cover the bottom-right of every later screen.
  h.tick(24);
  h.refresh();
  bq.tabs[0].doc.setText("select * from customers");
  h.clickText("Run");
  await settle(bq, h);
  h.find({ id: "sidebar:tree" }).row({ index: 0 }).toggle();
  await settle(bq, h);
}

/** Clicks the activity-bar icon whose text fallback (on a terminal) is `fallback`: the bar is the first two columns. */
function clickActivityIcon(h: Harness, fallback: string): void {
  const at = h.locateAll(fallback).find(([x]: [number, number]) => x <= 2);
  if (!at) throw new Error(`No activity-bar icon shows ${JSON.stringify(fallback)}`);
  h.clickAt(at[0], at[1]);
  h.refresh();
}

/** Drives a freshly constructed (and `ready`) shell from launch to `screen`. */
export async function driveToScreen(bq: Shell, h: Harness, screen: ScreenId): Promise<void> {
  h.refresh();
  await toConnections(bq, h);
  if (screen === "connections") return;
  await toWorkspace(bq, h);
  if (screen === "workspace") return;
  if (screen === "download-menu") {
    h.clickText("Download");
    h.refresh();
    return;
  }
  if (screen === "pinned") {
    for (const name of ["customers", "orders"]) {
      const before = bq.pins.length;
      h.rightClickText(`TBL ${name}`);
      h.refresh();
      h.clickText("Pin");
      // A menu pick's promise isn't one `drain` waits on.
      for (let i = 0; i < 100 && bq.pins.length === before; i++) await new Promise((r) => setTimeout(r, 10));
      await settle(bq, h);
    }
    return;
  }
  if (screen === "table-tab" || screen === "table-editing" || screen === "close-confirm" || screen === "inline-edit") {
    h.find({ id: "sidebar:tree" }).row({ index: 0 }).activate();
    await settle(bq, h);
    if (screen === "table-tab") return;
    const tab = bq.tabs[bq.activeTabIndex];
    h.clickWidget(`${tab.id}:footer:add-row`);
    h.refresh();
    h.rightClickText("Grace Hopper");
    h.refresh();
    h.clickText("Delete row");
    // The pick arrives through `onEvent`, which `drain` doesn't wait on.
    for (let i = 0; i < 100 && tab.pending.deletes.length === 0; i++) await new Promise((r) => setTimeout(r, 20));
    h.refresh();
    if (screen === "table-editing") return;
    if (screen === "inline-edit") {
      // Alan Turing's email, changed; then Katherine Johnson's name, open in its editor.
      h.doubleClickText("alan@example.com");
      h.refresh();
      h.press("End");
      for (let i = 0; i < "@example.com".length; i++) h.press("Backspace");
      h.type(".turing@example.com");
      h.press("Enter");
      h.refresh();
      h.doubleClickText("Katherine Johnson");
      h.refresh();
      h.press("End");
      await settle(bq, h);
      return;
    }
    h.find({ id: "tabs" }).tabs[bq.activeTabIndex].close();
    for (let i = 0; i < 100 && !h.screen().includes("Really close"); i++) {
      await new Promise((r) => setTimeout(r, 20));
      h.refresh();
    }
    return;
  }
  if (screen === "window-close") {
    // The workspace's query tab is unsaved; the window's close control asks first.
    bq.app.qui.pushEvent("WindowClose");
    bq.app.qui.step();
    await settle(bq, h);
    return;
  }
  if (screen === "quick-search") {
    h.press("p", { ctrl: true });
    await settle(bq, h);
    return;
  }
  if (screen === "export") {
    // A fixed folder, so the snapshot names no real home directory.
    bq.exportDirectory = "/tmp/exports";
    h.rightClickText("TBL customers");
    await settle(bq, h);
    h.clickText("Export To File");
    for (let i = 0; i < 100 && !h.screen().includes("Export customers"); i++) {
      await new Promise((r) => setTimeout(r, 20));
      h.refresh();
    }
    // A fixed name instead of the timestamped default, so the snapshot doesn't change on every run.
    bq.exportForm.fileName = "customers_export.csv";
    h.clickText("Advanced Options");
    for (let i = 0; i < 100 && !h.screen().includes("Chunk size"); i++) {
      await new Promise((r) => setTimeout(r, 20));
      h.refresh();
    }
    return;
  }
  if (screen === "context-menu") {
    // The sidebar row's label; a bare "customers" would also match the
    // query text in the editor.
    h.rightClickText("TBL customers");
    await settle(bq, h);
    return;
  }
  if (screen === "structure") {
    h.rightClickText("TBL orders");
    await settle(bq, h);
    h.clickText("View Structure");
    await settle(bq, h);
    // The fetch a context-menu pick starts isn't one `drain` waits for:
    // the pick arrives through `onEvent`, whose return value only says
    // whether it was claimed. The live app repaints on its next tick.
    const tab = bq.tabs[bq.activeTabIndex] as { structure?: unknown; error?: unknown };
    for (let i = 0; i < 100 && !tab.structure && !tab.error; i++) await new Promise((r) => setTimeout(r, 50));
    h.refresh();
    return;
  }
  if (screen === "saved-queries" || screen === "history") {
    h.press("s", { ctrl: true });
    h.refresh();
    h.type("Customer list");
    h.press("Enter");
    await settle(bq, h);
    // Lets the "Query Saved" toast time out, as on connect.
    h.tick(24);
    clickActivityIcon(h, screen === "saved-queries" ? "Q" : "H");
    await settle(bq, h);
    return;
  }
  throw new Error(`No scene for screen "${screen}"`);
}
