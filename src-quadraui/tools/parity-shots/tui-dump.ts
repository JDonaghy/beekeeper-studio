// Writes the TUI rendering of every parity screen to `parity/<screen>/tui.txt`.
// Each screen gets a fresh shell, driven in-process to that screen by
// `scenes.ts` (widget ids and visible text, no display, no pixel positions),
// with the in-memory fixture connection store, so the operator's real
// `~/.beekeeper-quadraui` app db is never touched.

import fs from "node:fs";
import path from "node:path";
import { SCREENS, screenDir } from "./config.ts";
import { driveToScreen, fakeConnectionStoreSeededWithFixture } from "./scenes.ts";

const { harness } = require("@quadraui/node/testing");
const { BeekeeperQuadraui } = require("../../main.ts");

export async function dumpTui(log: (msg: string) => void): Promise<void> {
  for (const screen of SCREENS.filter((s) => s.quadraui)) {
    const bq = new BeekeeperQuadraui(100, 40, undefined, fakeConnectionStoreSeededWithFixture());
    await bq.ready;
    const h = harness(bq.app);
    try {
      await driveToScreen(bq, h, screen.id);
      h.refresh();
      fs.mkdirSync(screenDir(screen.id), { recursive: true });
      fs.writeFileSync(path.join(screenDir(screen.id), "tui.txt"), h.screen());
      log(`Screen: ${screen.id}`);
    } finally {
      h.close();
    }
  }
}
