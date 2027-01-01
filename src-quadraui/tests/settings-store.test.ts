// The local SettingsStore over the studio's own `UserSetting` model, on a
// throwaway in-memory appdb, and the in-memory SettingsStore held to the
// same behaviour. The local test closes the appdb in its own `finally`, for
// the reason `local-connection-store.test.ts` gives.

const test = require("node:test");
const assert = require("node:assert/strict");
const { closeAppDb } = require("../services/local-connection-store.ts");
const { createLocalSettingsStore } = require("../services/local-settings-store.ts");
const { createMemorySettingsStore } = require("../services/memory-settings-store.ts");
const { DONT_CONFIRM_WINDOW_CLOSE } = require("../services/settings-store.ts");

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
