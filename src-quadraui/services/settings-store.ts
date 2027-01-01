// The user settings the shell reads and changes: Beekeeper's `UserSetting`
// rows, by key. Only boolean settings so far. Same rules as
// `query-store.ts`: async methods, plain JSON data, and no runtime imports,
// so a browser build can include it.

/** `UserSetting` key: true turns off the "Close this window?" confirm for unsaved tabs. */
export const DONT_CONFIRM_WINDOW_CLOSE = "dontConfirmWindowClose";

export interface SettingsStore {
  /** The setting's value, or `fallback` when the app database has no row for `key`. */
  getBool(key: string, fallback: boolean): Promise<boolean>;
  setBool(key: string, value: boolean): Promise<void>;
}
