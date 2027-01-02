// The local SettingsStore over the studio's own `UserSetting` model, on a
// throwaway in-memory appdb, and the in-memory SettingsStore held to the
// same behaviour. The local test closes the appdb in its own `finally`, for
// the reason `local-connection-store.test.ts` gives.

const test = require("node:test");
const assert = require("node:assert/strict");
const { closeAppDb } = require("../services/local-connection-store.ts");
const { createLocalSettingsStore } = require("../services/local-settings-store.ts");
const { createMemorySettingsStore } = require("../services/memory-settings-store.ts");
const { APPEARANCE, DONT_CONFIRM_WINDOW_CLOSE, THEME_ID } = require("../services/settings-store.ts");

const STORES = [
  { name: "local", make: () => createLocalSettingsStore(":memory:"), close: () => closeAppDb() },
  { name: "memory", make: () => createMemorySettingsStore({ [DONT_CONFIRM_WINDOW_CLOSE]: false }), close: async () => {} },
];

for (const { name, make, close } of STORES) {
  test(`${name}: dontConfirmWindowClose starts false and keeps what is set`, async () => {
    const store = make();
    try {
      assert.equal(await store.getBool(DONT_CONFIRM_WINDOW_CLOSE, true), false);
      await store.setBool(DONT_CONFIRM_WINDOW_CLOSE, true);
      assert.equal(await store.getBool(DONT_CONFIRM_WINDOW_CLOSE, false), true);
      await store.setBool(DONT_CONFIRM_WINDOW_CLOSE, false);
      assert.equal(await store.getBool(DONT_CONFIRM_WINDOW_CLOSE, true), false);
    } finally {
      await close();
    }
  });
}

test("local: a key the migrations don't know reads as its fallback", async () => {
  const store = createLocalSettingsStore(":memory:");
  try {
    assert.equal(await store.getBool("noSuchSetting", true), true);
  } finally {
    await closeAppDb();
  }
});

for (const { name, make, close } of [
  { name: "local", make: () => createLocalSettingsStore(":memory:"), close: () => closeAppDb() },
  { name: "memory", make: () => createMemorySettingsStore({ [THEME_ID]: "default", [APPEARANCE]: "auto" }), close: async () => {} },
]) {
  test(`${name}: themeId and appearance start as Beekeeper's defaults and keep what is set`, async () => {
    const store = make();
    try {
      assert.equal(await store.getString(THEME_ID, "x"), "default");
      assert.equal(await store.getString(APPEARANCE, "x"), "auto");
      await store.setString(THEME_ID, "dracula");
      await store.setString(APPEARANCE, "light");
      assert.equal(await store.getString(THEME_ID, "x"), "dracula");
      assert.equal(await store.getString(APPEARANCE, "x"), "light");
    } finally {
      await close();
    }
  });
}

test("local: a string setting the migrations don't know reads as its fallback", async () => {
  const store = createLocalSettingsStore(":memory:");
  try {
    assert.equal(await store.getString("noSuchSetting", "fallback"), "fallback");
  } finally {
    await closeAppDb();
  }
});
