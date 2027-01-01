// Opens the quadraui shell's native window already showing one parity
// screen, so a screenshot needs no clicks at pixel coordinates.
//
//     tsx tools/parity-shots/scene.ts <screen>
//
// The app is driven to <screen> in-process through `@quadraui/node/testing`
// (widget ids and visible text, exactly as `tui-dump.ts` does), the harness
// is closed, and the same app then runs natively. The connection store is
// the in-memory fixture store `tui-dump.ts` uses, so no real app db is read
// or written.

import { type ScreenId } from "./config.ts";
import { driveToScreen, fakeConnectionStoreSeededWithFixture } from "./scenes.ts";

const { harness } = require("@quadraui/node/testing");
const { BeekeeperQuadraui } = require("../../main.ts");

async function main() {
  const screen = process.argv[2] as ScreenId | undefined;
  if (!screen) {
    console.error("usage: tsx tools/parity-shots/scene.ts <screen>");
    process.exit(2);
  }
  const bq = new BeekeeperQuadraui(100, 40, undefined, fakeConnectionStoreSeededWithFixture());
  await bq.ready;
  const h = harness(bq.app);
  // The harness's right-click carries terminal cell coordinates, which the
  // native window would read as pixels and open the menu in its corner, so
  // the native window opens on the workspace and the driver right-clicks
  // the row itself (`NATIVE_CLICKS` in `quadraui-driver.ts`). The Download
  // menu is the same, clicked on its button.
  // The close question is asked in the native window (below), so the scene
  // stops at the workspace, whose query tab is already unsaved.
  const native = screen === "context-menu" || screen === "download-menu" || screen === "window-close";
  await driveToScreen(bq, h, native ? "workspace" : screen);
  h.close();
  // A dialog takes its size when it opens, and one opened headless is in
  // terminal units. These open after the native window's first render,
  // which records that it isn't a terminal.
  const afterFirstNativeRender: Partial<Record<ScreenId, () => void>> = {
    export: () => bq._showExportDialog(),
    "window-close": () => bq._onWindowClose(),
  };
  const open = afterFirstNativeRender[screen];
  if (open) {
    const view = bq._view.bind(bq);
    let opened = false;
    bq._view = () => {
      const tree = view();
      if (!opened && !bq._compact) {
        opened = true;
        Promise.resolve().then(open);
      }
      return tree;
    };
  }
  bq.app.runNative("Beekeeper (quadraui)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
