// Beekeeper's own UI and editor fonts, applied to a native/pixel backend
// at startup.
//
// Beekeeper ships no font of its own to redistribute: `apps/studio/src/
// assets/styles/app/_variables.scss`'s `$font-family`/`$font-family-mono`
// are plain CSS font stacks starting from `system-ui`/`ui-monospace` --
// whatever the OS already has -- with named fallbacks (Segoe UI, Roboto,
// Cascadia Mono, ...) that Beekeeper doesn't bundle either; there is
// nothing under `apps/studio/src/assets/fonts/` but the icon fonts
// (`bk-icons`, Material Symbols). With no Beekeeper font to carry over,
// this fork follows the issue's own fallback: Inter (UI) and JetBrains
// Mono (editor), both OFL-licensed and freely redistributable, as the
// closest visual match to Beekeeper's own system-font choice (Inter reads
// like Segoe UI/San Francisco/Roboto at UI sizes; JetBrains Mono like the
// Menlo/Consolas/Cascadia Mono Beekeeper's own stack names).
//
// Unlike Beekeeper's CSS, `QuiApp.setUiFont`/`setEditorFont` take one font
// family, not a fallback list -- so this only calls them once
// `hasFontFamily` confirms the font is actually installed, and leaves the
// backend's own default otherwise (no bundled font file: see the issue's
// own files list, which doesn't carry an assets/fonts/ directory). `None`
// on the headless `TuiBackend` either way, both backend methods are a
// recorded no-op there, so this never needs to special-case `--tui`.

export const UI_FONT = "Inter";
export const EDITOR_FONT = "JetBrains Mono";

/** The editor font's point size -- close to Beekeeper's own `$base-font-size` (0.875rem, ~14px) at typical screen DPI. */
export const EDITOR_FONT_SIZE_PT = 11;

interface FontAwareQuiApp {
  hasFontFamily(family: string): boolean | null;
  setUiFont(fontDesc: string): void;
  setEditorFont(family: string, sizePt: number): void;
}

/** Applies `UI_FONT`/`EDITOR_FONT` if (and only if) this host already has them installed -- a no-op, not a broken font reference, anywhere they aren't. */
export function applyFonts(qui: FontAwareQuiApp): void {
  if (qui.hasFontFamily(UI_FONT)) qui.setUiFont(UI_FONT);
  if (qui.hasFontFamily(EDITOR_FONT)) qui.setEditorFont(EDITOR_FONT, EDITOR_FONT_SIZE_PT);
}
