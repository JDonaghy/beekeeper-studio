// In-process `SettingsStore` over the studio's own GPL app database: the
// `UserSetting` model, unmodified, in the same appdb
// `local-connection-store.ts` opens, so a setting changed here and in the
// Electron build is the same row. The studio's migrations create each row
// with its default, so a missing row only happens for a key they don't know.

import type { SettingsStore } from "./settings-store.ts";

const { openAppDb } = require("./local-connection-store.ts");

type SettingRow = { value: unknown; save(): Promise<unknown> };

/** `dbPath` defaults to the real per-user app db; tests pass `:memory:`. Give it the same path as the connection store, since only one appdb is open at a time. */
export function createLocalSettingsStore(dbPath?: string): SettingsStore {
  async function row(key: string): Promise<SettingRow | null> {
    await openAppDb(dbPath);
    const { UserSetting } = await import("@/common/appdb/models/user_setting");
    return UserSetting.get(key);
  }

  return {
    async getBool(key: string, fallback: boolean) {
      const setting = await row(key);
      return setting ? !!setting.value : fallback;
    },
    async setBool(key: string, value: boolean) {
      const setting = await row(key);
      if (!setting) return;
      setting.value = value;
      await setting.save();
    },
    async getString(key: string, fallback: string) {
      const setting = await row(key);
      return setting && typeof setting.value === "string" ? setting.value : fallback;
    },
    async setString(key: string, value: string) {
      const setting = await row(key);
      if (!setting) return;
      setting.value = value;
      await setting.save();
    },
  };
}
