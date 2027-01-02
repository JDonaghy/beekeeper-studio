// The Settings tab, from the activity bar's Settings item: Theme,
// Appearance and Confirm before closing unsaved tabs. Each is kept in
// Beekeeper's own settings (`themeId`, `appearance`, `dontConfirmWindowClose`)
// and read back on the next start.

const test = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("@quadraui/node/testing");
const { clickButton } = require("./support/click-button.ts");
const { BeekeeperQuadraui } = require("../main.ts");
const { createMemorySettingsStore } = require("../services/memory-settings-store.ts");
const { APPEARANCE, DONT_CONFIRM_WINDOW_CLOSE, THEME_ID } = require("../services/settings-store.ts");
const { resolveThemeId, splitThemeId, themeFamilies, toAppearance } = require("../ui/settings.ts");
const { THEMES } = require("../ui/themes.generated.ts");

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
        async query() { return [{ columns: ["x"], rows: [["ok"]], rowCount: 1 }]; },
        async listTables() { return [{ name: "fruit", schema: null, kind: "table" }]; },
        async listColumns() { return []; },
        async selectTop() { return { columns: ["id"], rows: [[1]], rowCount: 1, totalRows: 1 }; },
        async applyChanges() {},
        async close() {},
      };
    },
  };
}

async function workspace(stored: Record<string, boolean | string> = {}) {
  const settings = createMemorySettingsStore(stored);
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore(), undefined, undefined, settings);
  await bq.ready;
  const h = harness(bq.app);
  bq.form.path = "mem";
  clickButton(h, "conn:connect");
  await bq.app.drain(5000);
  h.refresh();
  h.tick(24);
  h.refresh();
  return { bq, h, settings };
}

/** The activity bar's icon column is always the leftmost few cells; its letter for Settings is `S`. */
function openSettings(h: H) {
  const at = h.locateAll("S").find(([x]: [number, number]) => x <= 2);
  assert.ok(at, "the activity bar has a Settings item");
  h.clickAt(at[0], at[1]);
  h.refresh();
}

async function until(done: () => boolean) {
  for (let i = 0; i < 100 && !done(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(done(), "timed out");
}

/**
 * Theme, Appearance and the confirm switch are the form's fields, in that
 * order. Focusing the form starts on the first; Tab moves on. The form keeps
 * its focus between calls, and an arrow key past a dropdown's first or last
 * choice moves focus to the next field, so a test focuses a field once and
 * presses only keys that stay inside it.
 */
function focusField(h: H, index: number) {
  h.focus("settings:form");
  for (let i = 0; i < index; i++) h.press("Tab");
}

async function pressKey(bq: { app: { drain(ms: number): Promise<void> } }, h: H, key: string) {
  h.press(key);
  await bq.app.drain(5000);
  h.refresh();
}

test("the themes make up four families, and a family and appearance pick one", () => {
  assert.deepEqual(themeFamilies(THEMES).map((f: { id: string }) => f.id), ["default", "dracula", "github", "solarized"]);
  assert.deepEqual(themeFamilies(THEMES)[0], { id: "default", label: "Default" });
  assert.equal(resolveThemeId(THEMES, "dracula", "light", true), "dracula-light");
  assert.equal(resolveThemeId(THEMES, "dracula", "dark", false), "dracula-dark");
  assert.equal(resolveThemeId(THEMES, "github", "auto", true), "github-dark");
  assert.equal(resolveThemeId(THEMES, "github", "auto", false), "github-light");
  assert.equal(resolveThemeId(THEMES, "no-such-family", "light", true), "default-light", "a family this fork doesn't ship falls back to default");
  assert.deepEqual(splitThemeId(THEMES, "solarized-light"), { family: "solarized", dark: false });
  assert.equal(splitThemeId(THEMES, "nope"), null);
  assert.equal(toAppearance("light"), "light");
  assert.equal(toAppearance("sepia"), "auto");
});

test("the activity bar's Settings item opens the Settings tab, once", async () => {
  const { bq, h } = await workspace();
  try {
    openSettings(h);
    const tab = bq.tabs[bq.activeTabIndex];
    assert.equal(tab.kind, "settings");
    assert.equal(tab.title, "Settings");
    h.assertText("Theme", "Appearance", "Confirm before closing unsaved tabs", "Default", "Dark");
    assert.ok(!h.find({ id: "tabs" }).tabs[bq.activeTabIndex].descriptor.is_dirty);

    bq.activeTabIndex = 0;
    openSettings(h);
    assert.equal(bq.tabs.filter((t: { kind: string }) => t.kind === "settings").length, 1);
    assert.equal(bq.tabs[bq.activeTabIndex].kind, "settings", "the open one is shown again");
  } finally {
    h.close();
  }
});

test("Theme changes the family and keeps the appearance; both are saved", async () => {
  const { bq, h, settings } = await workspace();
  try {
    openSettings(h);
    assert.equal(bq.themeId, "default-dark");
    focusField(h, 0);
    await pressKey(bq, h, "Down");
    await until(() => bq.themeId === "dracula-dark");
    assert.equal(await settings.getString(THEME_ID, ""), "dracula");
    assert.equal(await settings.getString(APPEARANCE, ""), "dark");
    h.assertText("Dracula");
  } finally {
    h.close();
  }
});

test("Appearance picks light or dark, or follows the OS", async () => {
  const { bq, h, settings } = await workspace();
  try {
    openSettings(h);
    // The dropdown lists Auto, Light, Dark; it starts on Dark.
    focusField(h, 1);
    await pressKey(bq, h, "Up");
    await until(() => bq.themeId === "default-light");
    assert.equal(await settings.getString(APPEARANCE, ""), "light");

    bq._systemDark = () => true;
    await pressKey(bq, h, "Up");
    await until(() => bq.appearance === "auto");
    await until(() => bq.themeId === "default-dark");
    assert.equal(await settings.getString(APPEARANCE, ""), "auto");

    bq._systemDark = () => false;
    await pressKey(bq, h, "Down");
    await pressKey(bq, h, "Up");
    await until(() => bq.appearance === "auto" && bq.themeId === "default-light");
  } finally {
    h.close();
  }
});

test("Confirm before closing unsaved tabs flips the setting the View menu flips", async () => {
  const { bq, h, settings } = await workspace();
  try {
    openSettings(h);
    assert.equal(bq.confirmWindowClose, true);
    focusField(h, 2);
    await pressKey(bq, h, " ");
    assert.equal(bq.confirmWindowClose, false);
    assert.equal(await settings.getBool(DONT_CONFIRM_WINDOW_CLOSE, false), true);

    await bq._onMenuActivate("menu:view:confirm-window-close");
    h.refresh();
    assert.equal(bq.confirmWindowClose, true);
  } finally {
    h.close();
  }
});

test("View > Theme saves its family and appearance too", async () => {
  const { bq, h, settings } = await workspace();
  try {
    await bq._onMenuActivate("menu:theme:solarized-light");
    await until(() => bq.themeId === "solarized-light");
    assert.equal(await settings.getString(THEME_ID, ""), "solarized");
    assert.equal(await settings.getString(APPEARANCE, ""), "light");
    assert.equal(bq.themeFamily, "solarized");
  } finally {
    h.close();
  }
});

test("the saved theme is applied at the next start; an unknown family or appearance falls back", async () => {
  const saved = await workspace({ [THEME_ID]: "github", [APPEARANCE]: "light" });
  try {
    assert.equal(saved.bq.themeId, "github-light");
    openSettings(saved.h);
    saved.h.assertText("GitHub", "Light");
  } finally {
    saved.h.close();
  }

  const odd = await workspace({ [THEME_ID]: "no-such-family", [APPEARANCE]: "sepia" });
  try {
    odd.bq._systemDark = () => true;
    assert.equal(odd.bq.appearance, "auto");
    assert.equal(odd.bq.themeId, resolveThemeId(THEMES, "no-such-family", "auto", odd.bq._systemDark()));
    assert.match(odd.bq.themeId, /^default-/);
  } finally {
    odd.h.close();
  }
});
