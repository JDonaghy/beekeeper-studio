// Small pieces every ui/*.ts module reuses: the `StyledText` wrapper every
// `Tree`/`Table` leaf wants for one plain-text cell, and the two colours
// `StatusBar` segments require (it has no optional fg/bg, unlike
// `StyledSpan`), the desktop heading sizes, and the sidebar's "time ago"
// wording.

/** Wraps plain text as the one-span `StyledText` every `Tree`/`Table` cell wants. */
function cell(text: string) {
  return { spans: [{ text, fg: null, bg: null }] };
}

/** Default foreground for a `StatusBar` segment -- themed text, no explicit tint. */
const STATUS_FG = { r: 220, g: 220, b: 220, a: 255 };
/** Transparent background for a `StatusBar` segment -- blends with the bar's own chrome. */
const STATUS_BG = { r: 0, g: 0, b: 0, a: 0 };

/** A `"#rrggbbaa"` (or `"#rrggbb"`) colour as the wire's `{r, g, b, a}`. */
function hexColor(hex: string) {
  const n = (i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return { r: n(0), g: n(1), b: n(2), a: hex.length >= 9 ? n(3) : 255 };
}

/**
 * Desktop heading sizes in points: Beekeeper's own headings as a share of
 * its 14 px body text, applied to quadraui's body size of about 12 pt. The
 * connection card's title is 1.25x (`.card-title`), the Save Connection
 * heading 1.2x, and the sidebar's section labels (SAVED, RECENT, ENTITIES)
 * 0.8x. A terminal has one font size, so none of these apply there. Kept
 * below 16 pt: from there quadraui's TextDisplay asks for a taller row
 * than it measures, and a vertically centred line paints nothing.
 */
const HEADING_PT = { title: 15, subheading: 14, section: 10 } as const;

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MONTH = 30.44 * DAY;
const YEAR = 365.25 * DAY;

/**
 * How long ago `then` was, worded the way Beekeeper's sidebar words it
 * (`javascript-time-ago`'s default "round" style, en-US): "just now",
 * "1 minute ago", "3 hours ago", "2 weeks ago". Each unit is the rounded
 * count of the next smaller one until it would round up to the larger one;
 * a week turns into a month at half a week short of a month, and a month
 * into a year at half a month short of a year, as that library does. Both
 * times are epoch milliseconds; a time in the future reads "just now".
 */
function timeAgo(then: number, now: number): string {
  const s = Math.max(0, (now - then) / 1000);
  const ago = (count: number, unit: string) => `${count} ${unit}${count === 1 ? "" : "s"} ago`;
  if (s < 30) return "just now";
  if (s < 59.5 * MINUTE) return ago(Math.round(s / MINUTE), "minute");
  if (s < 23.5 * HOUR) return ago(Math.round(s / HOUR), "hour");
  if (s < 6.5 * DAY) return ago(Math.round(s / DAY), "day");
  if (s < MONTH - WEEK / 2) return ago(Math.max(1, Math.round(s / WEEK)), "week");
  if (s < YEAR - MONTH / 2) return ago(Math.max(1, Math.round(s / MONTH)), "month");
  return ago(Math.max(1, Math.round(s / YEAR)), "year");
}

module.exports = { HEADING_PT, cell, hexColor, STATUS_FG, STATUS_BG, timeAgo };
