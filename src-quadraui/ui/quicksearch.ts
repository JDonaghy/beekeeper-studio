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
// `main.ts` swaps the whole workspace body for this leaf while it's open
// (never a `showOverlay` call) -- the same "replace the body" shape the
// db_client_app.ts example above uses for its own palette, confirmed
// against a bare `Palette` sibling painting as an ordinary block-layout
// row rather than a floating, dimmed-background overlay the way a
// `showOverlay("context_menu"/"toast"/..., ...)` call does.

import type { TableInfo } from "../services/db.ts";
import { SCHEMA_OBJECT_ICONS } from "./icons.ts";

const { Palette } = require("@quadraui/node/app");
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

/** The quick-search leaf `main.ts`'s own `_view` swaps in while open -- see this file's own top doc for why that's a body swap, not an overlay. */
function renderQuickSearch(options: QuickSearchOptions) {
  const entries = filterQuickSearch(options.tables, options.query);
  const items = entries.map(({ table }) => ({
    text: cell(table.kind === "view" ? `${table.name} (view)` : table.name),
    detail: table.schema ? cell(table.schema) : null,
    icon: SCHEMA_OBJECT_ICONS[table.kind],
  }));
  const selectedIdx = items.length === 0 ? 0 : Math.max(0, Math.min(items.length - 1, options.selectedIdx));
  return Palette(items, {
    id: QUICK_SEARCH_ID,
    title: "Go to Table",
    hasFocus: true,
    query: options.query,
    selectedIdx,
    onQueryChange: options.onQueryChange,
    onSelect: options.onSelect,
    onConfirm: (idx: number) => {
      const entry = filterQuickSearch(options.tables, options.query)[idx];
      if (entry) options.onConfirm(entry.index);
    },
    onClose: options.onClose,
  });
}

module.exports = { QUICK_SEARCH_ID, filterQuickSearch, renderQuickSearch };
