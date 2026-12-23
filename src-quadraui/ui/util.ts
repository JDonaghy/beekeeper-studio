// Small pieces every ui/*.ts module reuses: the `StyledText` wrapper every
// `Tree`/`Table` leaf wants for one plain-text cell, and the two colours
// `StatusBar` segments require (it has no optional fg/bg, unlike
// `StyledSpan`).

/** Wraps plain text as the one-span `StyledText` every `Tree`/`Table` cell wants. */
function cell(text: string) {
  return { spans: [{ text, fg: null, bg: null }] };
}

/** Default foreground for a `StatusBar` segment -- themed text, no explicit tint. */
const STATUS_FG = { r: 220, g: 220, b: 220, a: 255 };
/** Transparent background for a `StatusBar` segment -- blends with the bar's own chrome. */
const STATUS_BG = { r: 0, g: 0, b: 0, a: 0 };

module.exports = { cell, STATUS_FG, STATUS_BG };
