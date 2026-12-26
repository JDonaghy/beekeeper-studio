// Drives the TUI rendering of the same shell, in-process, through every
// screen `config.ts`'s `SCREENS` marks `quadraui: true` for -- the same
// `BeekeeperQuadraui` class and `@quadraui/node/testing` harness
// `tests/shell.test.ts` already drives, just writing `harness.screen()`'s
// text frame to `parity/<screen>/tui.txt` instead of asserting on it.
// Needs no display, no window, no pixel tuning: everything here is
// addressed by widget id/text, so this is the one capture that can't go
// stale the way `quadraui-driver.ts`'s coordinates can.

import fs from "node:fs";
import path from "node:path";
import { FIXTURE_DB_PATH, SCREENS, screenDir } from "./config.ts";

const { harness } = require("@quadraui/node/testing");
const { BeekeeperQuadraui } = require("../../main.ts");

export async function dumpTui(log: (msg: string) => void): Promise<void> {
  const bq = new BeekeeperQuadraui(100, 40);
  await bq.ready;
  const h = harness(bq.app);

  function save(id: string) {
    h.refresh();
    fs.mkdirSync(screenDir(id as any), { recursive: true });
    fs.writeFileSync(path.join(screenDir(id as any), "tui.txt"), h.screen());
  }

  try {
    log("Screen: connections");
    save("connections");

    bq.form.path = FIXTURE_DB_PATH;
    h.clickText("Connect");
    await bq.app.drain(10000);
    h.refresh();

    bq.tabs[0].doc.setText("select * from customers");
    h.clickText("Run");
    await bq.app.drain(10000);
    h.refresh();

    h.find({ id: "sidebar:tree" }).row({ index: 0 }).toggle();
    await bq.app.drain(10000);
    h.refresh();
    log("Screen: workspace");
    save("workspace");

    h.find({ id: "sidebar:tree" }).row({ index: 0 }).activate();
    await bq.app.drain(10000);
    h.refresh();
    log("Screen: table-tab");
    save("table-tab");

    const unimplemented = SCREENS.filter((s) => !s.quadraui).map((s) => s.id);
    if (unimplemented.length) {
      log(`Skipping (not implemented in quadraui yet): ${unimplemented.join(", ")}`);
    }
  } finally {
    h.close();
  }
}
