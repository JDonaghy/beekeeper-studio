// Closing the window (or File > Quit) with unsaved tabs asks first, as
// Beekeeper's `CoreTabs.handleWindowClose` does: "Close this window?" /
// "You have N unsaved tabs. Are you sure?", a "Don't show this again"
// checkbox, and Cancel/Close Window. View > Confirm Before Closing Unsaved
// Tabs turns it off, saved as the `dontConfirmWindowClose` setting. With
// no unsaved tabs the window closes straight away.

const test = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("@quadraui/node/testing");
const { clickButton } = require("./support/click-button.ts");
const { BeekeeperQuadraui } = require("../main.ts");
const { createMemorySettingsStore } = require("../services/memory-settings-store.ts");
const { DONT_CONFIRM_WINDOW_CLOSE } = require("../services/settings-store.ts");

type H = ReturnType<typeof harness>;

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
          return [{ name: "fruit", schema: null, kind: "table" }];
        },
        async listColumns() {
          return [{ name: "id", dataType: "integer", nullable: false, primaryKey: true }];
        },
        async selectTop() {
          return { columns: ["id"], rows: [[1]], rowCount: 1, totalRows: 1 };
        },
        async applyChanges() {},
        async close() {},
      };
    },
  };
}

async function workspace(settings = createMemorySettingsStore()) {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore(), undefined, undefined, settings);
  await bq.ready;
  const h = harness(bq.app);
  bq.form.path = "mem";
  clickButton(h, "conn:connect");
  await bq.app.drain(5000);
  h.refresh();
  // Lets the "Connected" toast expire so it covers nothing.
  h.tick(24);
  h.refresh();
  return { bq, h };
}

async function until(done: () => boolean) {
  for (let i = 0; i < 100 && !done(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(done(), "timed out");
}

/** Counts `app.quit()` calls instead of ending the harness's run. */
function spyQuit(bq: { app: { quit(): void } }): { count: number } {
  const calls = { count: 0 };
  bq.app.quit = () => {
    calls.count += 1;
  };
  return calls;
}

async function answer(bq: { app: { drain(ms: number): Promise<void> } }, h: H, key: "Enter" | "Escape") {
  h.press(key);
  await bq.app.drain(5000);
  h.refresh();
}

/**
 * Sends the window's close control; returns whether the window stays open.
 * A handler registered after the app's own runs only when the app's didn't
 * veto the close, so reaching it means the window closes.
 */
function closeWindow(bq: { app: { qui: { pushEvent(e: unknown): void; step(): boolean }; setOnWindowClose(f: () => void): () => void } }, h: H): boolean {
  let closes = false;
  const off = bq.app.setOnWindowClose(() => {
    closes = true;
  });
  bq.app.qui.pushEvent("WindowClose");
  bq.app.qui.step();
  off();
  h.refresh();
  return !closes;
}

test("a window close with no unsaved tabs closes straight away", async () => {
  const { bq, h } = await workspace();
  try {
    assert.equal(closeWindow(bq, h), false);
    assert.equal(h.screen().includes("Close this window?"), false);
  } finally {
    h.close();
  }
});

test("with an unsaved tab the window close asks first; Cancel keeps it open, Close Window quits", async () => {
  const { bq, h } = await workspace();
  const quits = spyQuit(bq);
  try {
    h.clickText("+");
    h.refresh();
    bq.tabs[0].doc.setText("select 1");
    bq.tabs[1].doc.setText("select 2");
    h.refresh();

    assert.equal(closeWindow(bq, h), true);
    h.assertText("Close this window?", "You have 2 unsaved tabs. Are you sure?", "Don't show this again", "Cancel", "Close Window");

    // A second close while it's open is vetoed too, without another dialog.
    assert.equal(closeWindow(bq, h), true);

    await answer(bq, h, "Escape");
    assert.equal(h.screen().includes("Close this window?"), false);
    assert.equal(quits.count, 0);
    assert.equal(bq.tabs.length, 2);

    assert.equal(closeWindow(bq, h), true);
    h.assertText("Close this window?");
    h.clickText("Close Window");
    await bq.app.drain(5000);
    h.refresh();
    await until(() => quits.count === 1);
    assert.equal(bq.confirmWindowClose, true);
  } finally {
    h.close();
  }
});

test("File > Quit asks the same question when a tab is unsaved", async () => {
  const { bq, h } = await workspace();
  const quits = spyQuit(bq);
  try {
    bq.tabs[0].doc.setText("select 1");
    h.refresh();
    bq._onMenuActivate("menu:quit");
    h.step();
    h.refresh();
    h.assertText("Close this window?", "You have 1 unsaved tab. Are you sure?");
    assert.equal(quits.count, 0);
    h.clickText("Close Window");
    await bq.app.drain(5000);
    h.refresh();
    await until(() => quits.count === 1);
  } finally {
    h.close();
  }
});

test("Don't show this again saves dontConfirmWindowClose, and the next close doesn't ask", async () => {
  const settings = createMemorySettingsStore();
  const { bq, h } = await workspace(settings);
  const quits = spyQuit(bq);
  try {
    bq.tabs[0].doc.setText("select 1");
    h.refresh();
    assert.equal(closeWindow(bq, h), true);
    h.clickWidget("window-close:dont-ask");
    h.refresh();
    h.clickText("Close Window");
    await bq.app.drain(5000);
    h.refresh();
    await until(() => quits.count === 1);
    assert.equal(await settings.getBool(DONT_CONFIRM_WINDOW_CLOSE, false), true);
    assert.equal(bq.confirmWindowClose, false);

    assert.equal(closeWindow(bq, h), false);
    assert.equal(h.screen().includes("Close this window?"), false);
  } finally {
    h.close();
  }
});

test("View > Confirm Before Closing Unsaved Tabs turns the question off and on, and is remembered", async () => {
  const settings = createMemorySettingsStore();
  const { bq, h } = await workspace(settings);
  try {
    await bq._onMenuActivate("menu:view:confirm-window-close");
    h.refresh();
    assert.equal(bq.confirmWindowClose, false);
    assert.equal(await settings.getBool(DONT_CONFIRM_WINDOW_CLOSE, false), true);

    const again = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore(), undefined, undefined, settings);
    await again.ready;
    assert.equal(again.confirmWindowClose, false);

    await bq._onMenuActivate("menu:view:confirm-window-close");
    assert.equal(bq.confirmWindowClose, true);
    assert.equal(await settings.getBool(DONT_CONFIRM_WINDOW_CLOSE, true), false);
  } finally {
    h.close();
  }
});
