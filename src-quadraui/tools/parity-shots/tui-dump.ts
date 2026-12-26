// Drives the TUI rendering of the same shell, in-process, through every
// screen `config.ts`'s `SCREENS` marks `quadraui: true` for -- the same
// `BeekeeperQuadraui` class and `@quadraui/node/testing` harness
// `tests/shell.test.ts` already drives, just writing `harness.screen()`'s
// text frame to `parity/<screen>/tui.txt` instead of asserting on it.
// Needs no display, no window, no pixel tuning: everything here is
// addressed by widget id/text, so this is the one capture that can't go
// stale the way `quadraui-driver.ts`'s coordinates can.
//
// This runs in-process (no spawned child to redirect `HOME` for the way
// `quadraui-driver.ts`/`electron-driver.ts` do), so the real
// `createLocalConnectionStore()` default -- the operator's actual
// `~/.beekeeper-quadraui/userData/app.db` -- must never be reached here.
// A plain in-memory fake (the same shape `tests/connections.test.ts`'s
// `fakeConnectionStore` uses), seeded with the one "Parity Fixture" row
// the other two drivers seed into their own real stores, keeps this
// deterministic and off the real db, and lets the "connections" screen
// match its own setup note ("one saved connection ... in the list").

import fs from "node:fs";
import path from "node:path";
import { FIXTURE_DB_PATH, SCREENS, screenDir, type ScreenId } from "./config.ts";

const { harness } = require("@quadraui/node/testing");
const { BeekeeperQuadraui } = require("../../main.ts");

/** A `ConnectionStore` backed by a plain in-memory map, pre-seeded with the fixture connection -- never touches a real appdb. */
function fakeConnectionStoreSeededWithFixture() {
  const rows = new Map<number, Record<string, unknown>>([
    [1, { id: 1, name: "Parity Fixture", driver: "sqlite", rememberPassword: false, path: FIXTURE_DB_PATH }],
  ]);
  let nextId = 2;
  return {
    async list() {
      return Array.from(rows.values()).map((r) => ({ id: r.id, name: r.name, driver: r.driver }));
    },
    async get(id: number) {
      const row = rows.get(id);
      return row ? { ...row } : null;
    },
    async save(input: { id?: number } & Record<string, unknown>) {
      const id = input.id ?? nextId++;
      const record = { ...input, id };
      rows.set(id, record);
      return { ...record };
    },
    async remove(id: number) {
      rows.delete(id);
    },
  };
}

export async function dumpTui(log: (msg: string) => void): Promise<void> {
  const bq = new BeekeeperQuadraui(100, 40, undefined, fakeConnectionStoreSeededWithFixture());
  await bq.ready;
  const h = harness(bq.app);

  function save(id: ScreenId) {
    h.refresh();
    fs.mkdirSync(screenDir(id), { recursive: true });
    fs.writeFileSync(path.join(screenDir(id), "tui.txt"), h.screen());
  }

  try {
    log("Screen: connections");
    save("connections");

    // Select the seeded row (as a real user would) rather than poking
    // `bq.form.path` directly, so this walks the same path the native
    // driver does (`quadraui-driver.ts`'s click on the "Parity Fixture"
    // row) instead of skipping the connections-list step entirely.
    h.clickText("Parity Fixture");
    await bq.app.drain(10000);
    h.refresh();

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
