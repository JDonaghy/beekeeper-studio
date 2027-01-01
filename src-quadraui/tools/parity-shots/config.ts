// Shared constants for every parity-shots script: where things live, and
// which screens this tool knows how to reach. A screen's `quadraui`/
// `electron` flag is `false` when that app genuinely can't show it yet --
// the orchestrator skips capturing that side instead of faking a
// placeholder image for a feature that does not exist.

import path from "node:path";

export const SRC_QUADRAUI_DIR = path.resolve(__dirname, "../..");
export const REPO_ROOT = path.resolve(SRC_QUADRAUI_DIR, "..");
export const PARITY_DIR = path.join(SRC_QUADRAUI_DIR, "parity");
export const FIXTURE_DB_PATH = path.join(SRC_QUADRAUI_DIR, "test-data", "parity", "fixture.sqlite");

/** Both apps launch, and every screenshot is cropped, at this size. */
export const WINDOW_WIDTH = 1280;
export const WINDOW_HEIGHT = 800;

export type ScreenId = "connections" | "workspace" | "table-tab" | "quick-search" | "context-menu" | "structure" | "saved-queries" | "history" | "table-editing" | "close-confirm" | "export" | "download-menu" | "pinned" | "window-close" | "inline-edit";

export interface ScreenDef {
  id: ScreenId;
  title: string;
  /** One line describing what has to be set up/true for this screen to render. */
  setup: string;
  quadraui: boolean;
  electron: boolean;
}

export const SCREENS: ScreenDef[] = [
  {
    id: "connections",
    title: "Connection screen",
    setup: "One saved connection (the fixture, SQLite) in the list, selected, its form showing.",
    quadraui: true,
    electron: true,
  },
  {
    id: "workspace",
    title: "Workspace: sidebar expanded, query tab with results",
    setup: "Connected to the fixture; sidebar's `customers` table expanded; a query tab has run `select * from customers` and shows its rows.",
    quadraui: true,
    electron: true,
  },
  {
    id: "table-tab",
    title: "Table tab",
    setup: "The `customers` table opened from the sidebar as its own tab, showing a page of rows.",
    quadraui: true,
    electron: true,
  },
  {
    id: "quick-search",
    title: "Quick search open",
    setup: "The quick-search/command palette overlay opened over the workspace.",
    quadraui: true,
    electron: true,
  },
  {
    id: "context-menu",
    title: "Right-click menu on a table",
    setup: "A right-click on the `customers` row in the sidebar, with its context menu open.",
    quadraui: true,
    electron: true,
  },
  {
    id: "structure",
    title: "Table structure",
    setup: "The `orders` table's Structure tab, opened from the sidebar menu's View Structure, on its Columns pill.",
    quadraui: true,
    electron: true,
  },
  {
    id: "saved-queries",
    title: "Saved Queries panel",
    setup: "The workspace query saved with Ctrl+S as `Customer list`, and the activity bar's Saved Queries panel open.",
    quadraui: true,
    electron: true,
  },
  {
    id: "history",
    title: "Run History panel",
    setup: "After the saved-queries screen, the activity bar's Run History panel open, showing the one run of `select * from customers`.",
    quadraui: true,
    electron: true,
  },
  {
    id: "table-editing",
    title: "Table tab with pending changes",
    setup: "The `customers` table tab with a new row added (the footer's +) and Grace Hopper's row marked by the row menu's Delete row, not yet applied.",
    quadraui: true,
    electron: true,
  },
  {
    id: "close-confirm",
    title: "Closing a tab with unsaved changes",
    setup: "The `customers` table tab from Table tab with pending changes, closed with its tab's close button: the confirmation before it closes.",
    quadraui: true,
    electron: true,
  },
  {
    id: "inline-edit",
    title: "Editing cells in place",
    setup: "The `customers` table tab from Table tab with pending changes, Alan Turing's email changed by a double-click edit, and Katherine Johnson's name being edited.",
    quadraui: true,
    electron: true,
  },
  {
    id: "export",
    title: "Export dialog",
    setup: "The sidebar's `customers` menu, Export To File: the Export dialog, Advanced Options open.",
    quadraui: true,
    electron: true,
  },
  {
    id: "download-menu",
    title: "Results Download menu",
    setup: "Workspace, with the query results' Download menu open.",
    quadraui: true,
    electron: true,
  },
  {
    id: "pinned",
    title: "Pinned tables",
    setup: "Workspace, with customers and then orders pinned in the tables sidebar.",
    quadraui: true,
    electron: true,
  },
  {
    id: "window-close",
    title: "Closing the window with unsaved tabs",
    setup: "Workspace with an unsaved query tab, then the window's close control: the confirmation before it closes.",
    quadraui: true,
    electron: true,
  },
];

export function screenDir(id: ScreenId): string {
  return path.join(PARITY_DIR, id);
}
