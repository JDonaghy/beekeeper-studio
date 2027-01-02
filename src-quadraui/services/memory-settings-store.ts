// A `SettingsStore` that keeps settings in memory and forgets them on exit:
// what `main.ts` uses when the caller injects its own connection store (the
// tests do), so a headless run never changes the user's own settings.

import type { SettingsStore } from "./settings-store.ts";

export function createMemorySettingsStore(initial: Record<string, boolean | string> = {}): SettingsStore {
  const values = new Map(Object.entries(initial));
  return {
    async getBool(key: string, fallback: boolean) {
      const value = values.get(key);
      return typeof value === "boolean" ? value : fallback;
    },
    async setBool(key: string, value: boolean) {
      values.set(key, value);
    },
    async getString(key: string, fallback: string) {
      const value = values.get(key);
      return typeof value === "string" ? value : fallback;
    },
    async setString(key: string, value: string) {
      values.set(key, value);
    },
  };
}
