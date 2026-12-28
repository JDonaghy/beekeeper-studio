// The chrome `main.ts` wraps the workspace in via `ShellApp`'s `shell`
// option: an activity bar with one panel per `GlobalSidebar.vue` nav item
// (Database/tables, Saved Queries, Run History) plus a Settings item
// pinned to the bottom edge the same way `GlobalSidebar.vue`'s own
// `core-account-button` sits past `.expand`. `main.ts`'s `_onShellEvent`
// reads the panel ids back off `PanelChanged`/`BottomItemClicked`; nothing
// here carries behaviour of its own.
//
// Beekeeper's right-hand `SecondarySidebar.vue` has no slot in this
// config -- `ShellOptions` wraps exactly one dock (JDonaghy/quadraui#3407).

import { ACTIVITY_BAR_ICONS } from "./icons.ts";

const PANEL_TABLES = "panel:tables";
const PANEL_QUERIES = "panel:queries";
const PANEL_HISTORY = "panel:history";
const BOTTOM_SETTINGS = "panel:settings";

/** `QuiApp.run_shell`'s own `ShellConfig` shape -- `title`/`has_title_bar`/`has_status_bar`/`panels`/`bottom_items`, snake_case since it crosses straight into the native decoder with no camelCase remap. */
function shellConfig() {
  return {
    title: "Beekeeper (quadraui)",
    has_title_bar: true,
    // One line height: on a terminal that is one row, where quadraui's
    // default of 1.5 rounds up to two and leaves a blank row under the
    // menu bar. The desktop's title bar keeps its 35 px minimum, which is
    // taller than either.
    title_bar_height_lh: 1,
    has_status_bar: true,
    // In line heights: about 320 px on the desktop, Beekeeper's own
    // sidebar width, and 18 columns on a terminal -- room for a table name
    // and its icon.
    default_sidebar_width: 18,
    min_sidebar_width: 12,
    // Matches `main.ts`'s own initial `screen: "connections"` -- there is
    // no table list yet to show, and `main.ts`'s `_sidebarView` only
    // queues a later visibility change (`QuiShellControl.setSidebarVisible`
    // takes effect "at the shell's next event or tick", not this frame),
    // so the very first frame, painted during construction before any
    // event has run, would otherwise still show the dock wide open.
    sidebar_visible: false,
    panels: [
      { id: PANEL_TABLES, icon: ACTIVITY_BAR_ICONS.tables, tooltip: "Database", title: "TABLES" },
      { id: PANEL_QUERIES, icon: ACTIVITY_BAR_ICONS.queries, tooltip: "Saved Queries", title: "SAVED QUERIES" },
      { id: PANEL_HISTORY, icon: ACTIVITY_BAR_ICONS.history, tooltip: "Run History", title: "RUN HISTORY" },
    ],
    bottom_items: [{ id: BOTTOM_SETTINGS, icon: ACTIVITY_BAR_ICONS.settings, tooltip: "Settings", title: "SETTINGS" }],
  };
}

module.exports = { shellConfig, PANEL_TABLES, PANEL_QUERIES, PANEL_HISTORY, BOTTOM_SETTINGS };
