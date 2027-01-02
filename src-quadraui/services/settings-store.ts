// The user settings the shell reads and changes: Beekeeper's `UserSetting`
// rows, by key. Only boolean settings so far. Same rules as
// `query-store.ts`: async methods, plain JSON data, and no runtime imports,
// so a browser build can include it. Booleans and strings so far.

/** `UserSetting` key: true turns off the "Close this window?" confirm for unsaved tabs. */
export const DONT_CONFIRM_WINDOW_CLOSE = "dontConfirmWindowClose";

/** `UserSetting` key: the colour theme's family (`default`, `dracula`, `github`, `solarized`), as Beekeeper's own `themeId`. */
export const THEME_ID = "themeId";
/** `UserSetting` key: `auto` (follow the OS), `light` or `dark`. */
export const APPEARANCE = "appearance";

export interface SettingsStore {
  /** The setting's value, or `fallback` when the app database has no row for `key`. */
  getBool(key: string, fallback: boolean): Promise<boolean>;
  setBool(key: string, value: boolean): Promise<void>;
  /** The setting's value, or `fallback` when the app database has no row for `key`. */
  getString(key: string, fallback: string): Promise<string>;
  setString(key: string, value: string): Promise<void>;
}
