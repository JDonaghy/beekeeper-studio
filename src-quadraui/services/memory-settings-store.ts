// A `SettingsStore` that keeps settings in memory and forgets them on exit:
// what `main.ts` uses when the caller injects its own connection store (the
// tests do), so a headless run never changes the user's own settings.

import type { SettingsStore } from "./settings-store.ts";

export function createMemorySettingsStore(initial: Record<string, boolean> = {}): SettingsStore {
  const values = new Map(Object.entries(initial));
  return {
    async getBool(key: string, fallback: boolean) {
      return values.get(key) ?? fallback;
    },
    async setBool(key: string, value: boolean) {
      values.set(key, value);
    },
  };
}
