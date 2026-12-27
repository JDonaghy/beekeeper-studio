// Issue #17's own UI acceptance check: switches theme from the View >
// Theme menu and asserts the new colours actually reached a painted
// widget, through `qui.cellColors` (`AGENTS.md`'s own "exists so a test
// can prove setTheme/setStyle actually changed what gets painted, not
// just what theme()/style() read back").

const { clickButton } = require("./support/click-button.ts");
const test = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("@quadraui/node/testing");
const { BeekeeperQuadraui } = require("../main.ts");
const { THEMES, DEFAULT_THEME_ID } = require("../ui/themes.generated.ts");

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

/** The menu bar (and so the View > Theme menu) only renders once the workspace screen is up -- enough of a fake `DbService` to get there without the real driver chain. */
function fakeDb() {
  return {
    async connect() {
      return {
        async query() {
          return [{ columns: [], rows: [], rowCount: 0 }];
        },
        async listTables() {
          return [];
        },
        async listColumns() {
          return [];
        },
        async close() {},
      };
    },
  };
}

test("the default theme applied at startup is Beekeeper's own default dark theme", () => {
  const bq = new BeekeeperQuadraui(100, 40, undefined, fakeConnectionStore());
  assert.equal(bq.themeId, "default-dark");
  assert.equal(DEFAULT_THEME_ID, "default-dark");
});

test("switching theme from the View > Theme menu repaints with the new theme's colours", async () => {
  const bq = new BeekeeperQuadraui(100, 40, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);

  // The menu bar (`ShellOptions.titleBarView`) renders on both screens --
  // connect first anyway, so `cellColors(0, 0)` below reads a cell this
  // fork always paints something over, not a theme-independent blank one.
  bq.form.path = "fixture.sqlite";
  clickButton(h, "conn:connect");
  assert.equal(await bq.app.drain(10000), true);
  h.refresh();
  h.assertText("Connected:");

  const other = THEMES.find((t: { id: string }) => t.id !== bq.themeId);
  assert.ok(other, "need at least two generated themes to prove a switch happened");

  // Background colour before the switch, read off a cell this fork's
  // connections screen always paints (the menu bar's own row).
  const before = bq.app.qui.cellColors(0, 0);
  assert.ok(before, "expected something painted at (0, 0)");

  h.clickText("View");
  h.refresh();
  h.clickText("Theme");
  h.refresh();
  h.clickText(other.label);
  assert.equal(await bq.app.drain(10000), true);
  h.refresh();

  assert.equal(bq.themeId, other.id);

  const after = bq.app.qui.cellColors(0, 0);
  assert.ok(after, "expected something painted at (0, 0) after the switch");
  assert.notDeepEqual(after, before, "the painted colour at (0, 0) did not change after switching theme");
});
