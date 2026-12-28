// Quick Search (Ctrl+P): `components/quicksearch/QuickSearch.vue`'s own
// find-and-open overlay, trimmed to what this tier's schema browser
// actually has -- tables and views, the same source `ui/sidebar.ts`'s own
// tree lists (no saved-query store yet, see `ui/sidebar.ts`'s own "No
// saved queries yet" placeholder, so there's nothing of that kind to
// search here either).
//
// Built on `@quadraui/node`'s `Palette`, the same widget `@quadraui/node/
// examples/db_client_app.ts`'s own Ctrl+K palette uses (see that
// package's `docs/DB_CLIENT_PORT_PARITY.md`, section 5): `main.ts`'s own
// `_openQuickSearch` moves focus onto it the moment it opens
// (`setFocus`), and it owns none of the matching -- `filterQuickSearch`
// below re-narrows the full table/view list against the query on every
// render, and `main.ts` hands the filtered, pre-scored result back in as
// `Palette`'s own `items`.
//
// `main.ts` swaps the tab area for this while it's open (never a
// `showOverlay` call): `@quadraui/node/app` can open a layout tree as a
// modal dialog (`showDialog`, with a title and a button row) but not as a
// bare floating popover, which is what Beekeeper's quick search is. So on
// the desktop the palette sits where Beekeeper floats it, at the top of the
// tab area, centred and only as wide and tall as Beekeeper's; on a
// terminal it takes the whole area, where every cell counts.

import type { TableInfo } from "../services/db.ts";
import { SCHEMA_OBJECT_ICONS } from "./icons.ts";

const { getCurrentCtx } = require("@quadraui/node");
const { Column, Palette, Row, Text } = require("@quadraui/node/app");
const { cell } = require("./util.ts");

/** The palette's own widget id -- `main.ts`'s own `_openQuickSearch` focuses it by this id. */
export const QUICK_SEARCH_ID = "quicksearch:palette";

export interface QuickSearchEntry {
  table: TableInfo;
  /** This entry's index into the caller's own, unfiltered table list -- what `main.ts`'s own `_onQuickSearchConfirm` opens a tab from, the same convention `ui/sidebar.ts`'s own `TableEntry.index` follows. */
  index: number;
}

/** `tables` narrowed to those whose name contains `query` (case-insensitive) -- the same substring rule `ui/sidebar.ts`'s own `visibleEntries` applies, kept identical across both finders rather than introducing a second matching rule for the same data. */
function filterQuickSearch(tables: TableInfo[], query: string): QuickSearchEntry[] {
  const q = query.trim().toLowerCase();
  return tables
    .map((table, index) => ({ table, index }))
    .filter(({ table }) => q === "" || table.name.toLowerCase().includes(q));
}

interface QuickSearchOptions {
  tables: TableInfo[];
  query: string;
  selectedIdx: number;
  onQueryChange: (value: string) => void;
  onSelect: (idx: number) => void;
  onConfirm: (idx: number) => void;
  onClose: () => void;
}

/** The quick search `main.ts`'s own `_view` swaps in for the tab area while open -- see this file's own top doc for why that's a swap, not an overlay. */
function renderQuickSearch(options: QuickSearchOptions) {
  const compact = getCurrentCtx()?.cellGrid() ?? true;
  const entries = filterQuickSearch(options.tables, options.query);
  const items = entries.map(({ table }) => ({
    text: cell(table.name),
    detail: table.schema ? cell(table.schema) : null,
    icon: SCHEMA_OBJECT_ICONS[table.kind],
  }));
  const selectedIdx = items.length === 0 ? 0 : Math.max(0, Math.min(items.length - 1, options.selectedIdx));
  const palette = Palette(items, {
    id: QUICK_SEARCH_ID,
    title: "Quick Search",
    hasFocus: true,
    query: options.query,
    selectedIdx,
    onQueryChange: options.onQueryChange,
    onSelect: options.onSelect,
    onConfirm: (idx: number) => {
      const entry = entries[idx];
      if (entry) options.onConfirm(entry.index);
    },
    onClose: options.onClose,
    ...(compact ? {} : { size: PALETTE_WIDTH_PX }),
  });
  if (compact) return palette;
  const spacer = () => Text("", { size: "1fr" });
  return Column([Row([spacer(), palette, spacer()], { size: paletteHeight(items.length) }), spacer()], { padding: { x: 0, y: 6 } });
}

/** Beekeeper's quick search box width, in pixels. */
const PALETTE_WIDTH_PX = 500;
/** The most result rows the desktop palette grows to before it scrolls. */
const PALETTE_MAX_ROWS = 10;

/** The desktop palette's height: its title and query rows plus one row per result, up to `PALETTE_MAX_ROWS`. */
function paletteHeight(rows: number): number {
  const line = getCurrentCtx()?.lineHeight() ?? 20;
  return Math.ceil((Math.min(Math.max(rows, 1), PALETTE_MAX_ROWS) + 3) * line + 8);
}

module.exports = { QUICK_SEARCH_ID, filterQuickSearch, renderQuickSearch };
