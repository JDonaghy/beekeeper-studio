// The menu bar: only the entries that already work (New Tab, Run, Quick
// Search, Quit, View > Theme, View > Toggle Sidebar, View > Confirm Before
// Closing Unsaved Tabs) -- see the issue
// scope for why a File/Edit/Window-sized bar isn't here.

import type { ThemeEntry } from "./themes.generated.ts";

const { Menu, MenuBar, MenuItem, MenuSeparator } = require("@quadraui/node/app");

/** `menu:theme:<id>` for every entry in `ui/themes.generated.ts`'s `THEMES`, the currently-applied one checked. */
function themeMenuItems(themes: readonly ThemeEntry[], activeThemeId: string) {
  return themes.map((theme) =>
    MenuItem(theme.label, { id: `menu:theme:${theme.id}`, checked: theme.id === activeThemeId }),
  );
}

function renderMenuBar(onActivate: (itemId: string) => void, themes: readonly ThemeEntry[], activeThemeId: string, confirmWindowClose = true, connected = false) {
  return MenuBar(
    [
      Menu("&File", [
        MenuItem("New Tab", { id: "menu:new-tab" }),
        MenuItem("New Table", { id: "menu:new-table", enabled: connected }),
        MenuSeparator(),
        MenuItem("Quit", { id: "menu:quit" }),
      ]),
      Menu("&Query", [
        MenuItem("Run", { id: "menu:run" }),
        MenuItem("Quick Search", { id: "menu:quick-search", keyEquivalent: "Ctrl+P" }),
      ]),
      Menu("&View", [
        MenuItem("Toggle Sidebar", { id: "menu:view:toggle-sidebar" }),
        MenuItem("Theme", { submenu: themeMenuItems(themes, activeThemeId) }),
        MenuItem("Confirm Before Closing Unsaved Tabs", { id: "menu:view:confirm-window-close", checked: confirmWindowClose }),
      ]),
    ],
    { id: "menubar", onActivate },
  );
}

module.exports = { renderMenuBar };
