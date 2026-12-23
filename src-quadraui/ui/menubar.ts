// The menu bar: only the entries that already work (New Tab, Run, Quit) --
// see the issue scope for why a File/Edit/Window-sized bar isn't here.

const { Menu, MenuBar, MenuItem, MenuSeparator } = require("@quadraui/node/app");

function renderMenuBar(onActivate: (itemId: string) => void) {
  return MenuBar(
    [
      Menu("&File", [
        MenuItem("New Tab", { id: "menu:new-tab" }),
        MenuSeparator(),
        MenuItem("Quit", { id: "menu:quit" }),
      ]),
      Menu("&Query", [MenuItem("Run", { id: "menu:run" })]),
    ],
    { id: "menubar", onActivate },
  );
}

module.exports = { renderMenuBar };
