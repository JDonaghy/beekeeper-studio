// Headless coverage of the connection screen (ui/connections.ts,
// main.ts's `screen: "connections"` branch): saving/editing/removing a
// connection through the form, connecting from a saved one into the
// workspace, a failed Test staying on the connection screen, Browse
// filling the path field from the (stubbed) file-open dialog, picking a
// driver tile (and failing to pick a greyed-out one), the Recent list
// filling in after a connect, and the first-run empty state. tests/
// local-connection-store.test.ts covers the real GPL-backed store on its
// own; this file drives the shell against a fake one.

const { clickButton } = require("./support/click-button.ts");
const test = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("@quadraui/node/testing");
const { App } = require("@quadraui/node/app");
const { BeekeeperQuadraui } = require("../main.ts");
const { renderConnectionsScreen, blankForm, DRIVERS } = require("../ui/connections.ts");

/** A `ConnectionStore` backed by a plain in-memory map -- real save/list/get/remove semantics, no appdb. */
function fakeConnectionStore() {
  const rows = new Map<number, Record<string, unknown>>();
  let nextId = 1;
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

function fakeDb() {
  return {
    async connect(spec: { client: string; path?: string }) {
      if (spec.path === "missing") throw new Error("no such file");
      return {
        async query() {
          return [{ columns: [], rows: [], rowCount: 0 }];
        },
        async listTables() {
          return [];
        },
        async listColumns() {
          return [];
        },
        async close() {},
      };
    },
  };
}

test("save, edit and remove a connection through the form", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    assert.deepEqual(bq.connections, []);

    bq.form.name = "Fixture DB";
    bq.form.path = "/tmp/fixture.sqlite";
    clickButton(h, "conn:save");
    assert.equal(await bq.app.drain(5000), true);
    h.refresh();
    assert.equal(bq.connections.length, 1);
    assert.equal(bq.connections[0].name, "Fixture DB");
    assert.notEqual(bq.form.id, null, "the form now tracks the saved row's id");
    h.assertText("Fixture DB");

    // Editing: same id, same row count, new name.
    const savedId = bq.form.id;
    bq.form.name = "Renamed DB";
    clickButton(h, "conn:save");
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(bq.connections.length, 1, "editing doesn't add a second row");
    assert.equal(bq.form.id, savedId);
    assert.equal(bq.connections[0].name, "Renamed DB");

    // New clears the form back to blank.
    clickButton(h, "conn:new");
    h.refresh();
    assert.equal(bq.form.id, null);
    assert.equal(bq.form.name, "");

    // Selecting the saved row from the list loads it back into the form.
    h.clickText("Renamed DB");
    assert.equal(await bq.app.drain(5000), true);
    h.refresh();
    assert.equal(bq.form.id, savedId);
    assert.equal(bq.form.path, "/tmp/fixture.sqlite");

    clickButton(h, "conn:remove");
    assert.equal(await bq.app.drain(5000), true);
    h.refresh();
    assert.deepEqual(bq.connections, []);
    assert.equal(bq.form.id, null);
  } finally {
    h.close();
  }
});

test("connecting from a saved connection reaches the workspace", async () => {
  const store = fakeConnectionStore();
  await store.save({ name: "Memdb", driver: "sqlite", rememberPassword: false, path: "mem" });
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), store);
  await bq.ready;
  const h = harness(bq.app);
  try {
    assert.equal(bq.screen, "connections");
    assert.equal(bq.connections.length, 1);

    h.clickText("Memdb");
    assert.equal(await bq.app.drain(5000), true);
    h.refresh();
    assert.equal(bq.form.path, "mem", "selecting the row loaded its saved path");

    clickButton(h, "conn:connect");
    assert.equal(await bq.app.drain(5000), true);
    h.refresh();
    assert.equal(bq.screen, "workspace");
    h.assertText("Connected:");
  } finally {
    h.close();
  }
});

test("a failed connection test shows the driver's error and stays on the connection screen", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    bq.form.path = "missing";
    clickButton(h, "conn:test");
    assert.equal(await bq.app.drain(5000), true);
    h.refresh();
    h.assertText("Test failed: no such file");
    assert.equal(bq.screen, "connections");
    assert.equal(bq.session, null);
  } finally {
    h.close();
  }
});

test("Browse fills the path field from the file-open dialog", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  // The real dialog (quadraui's deferred `QuiAppActions.showFileOpenDialog`)
  // needs a live native/TUI host to actually open -- stub the wrapper
  // `native.ts` builds around it instead of the dialog itself.
  bq.native.showFileOpenDialog = async () => "/chosen/fixture.sqlite";
  const h = harness(bq.app);
  try {
    assert.equal(bq.form.path, "");
    clickButton(h, "conn:browse");
    assert.equal(await bq.app.drain(5000), true);
    h.refresh();
    assert.equal(bq.form.path, "/chosen/fixture.sqlite");
  } finally {
    h.close();
  }
});

test("choosing a connection type switches the form", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    // The blank form starts on sqlite: its Database File field shows,
    // postgresql's Host doesn't.
    h.assertText("Database File");
    h.assertNotText("Host");

    // The Connection Type dropdown lists Beekeeper's order: Postgres sits
    // right above SQLite.
    h.focus("conn:driver");
    h.press("Up");
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(bq.form.driverIdx, DRIVERS.indexOf("postgresql"));
    h.assertText("Host");
    h.assertNotText("Database File");
  } finally {
    h.close();
  }
});

test("an unsupported connection type can't be chosen", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    assert.equal(bq.form.driverIdx, 0);

    // LibSQL, right below SQLite in the dropdown, isn't in `DRIVERS`
    // (`DbService` only connects sqlite, postgresql and mysql yet): picking it
    // leaves the form on sqlite and says why.
    h.focus("conn:driver");
    h.press("Down");
    await bq.app.drain(5000);
    h.refresh();
    assert.equal(bq.form.driverIdx, 0, "the pick didn't switch drivers");
    h.assertText("Database File", "LibSQL isn't supported yet");
  } finally {
    h.close();
  }
});

test("the first-run empty state shows before any connection is saved", async () => {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    assert.deepEqual(bq.connections, []);
    h.assertText("SAVED  0", "No saved connections");

    // The empty state replaces the saved list, not the form -- a first
    // run still has to be able to build and save a connection.
    h.assertText("New Connection", "Database File", "Save", "Connect");
  } finally {
    h.close();
  }
});

test("a successful connect adds the saved connection to the Recent list", async () => {
  const store = fakeConnectionStore();
  await store.save({ name: "Memdb", driver: "sqlite", rememberPassword: false, path: "mem" });
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), store);
  await bq.ready;
  const h = harness(bq.app);
  try {
    assert.deepEqual(bq.recentConnections, []);

    h.clickText("Memdb");
    assert.equal(await bq.app.drain(5000), true);
    clickButton(h, "conn:connect");
    assert.equal(await bq.app.drain(5000), true);
    h.refresh();
    assert.equal(bq.screen, "workspace");
    assert.deepEqual(bq.recentConnections, [{ id: bq.form.id, name: "Memdb", driver: "sqlite" }]);

    // There's no way back to the connection screen yet (main.ts's own
    // doc), so render it standalone with the session's own `recent` state
    // to check the Recent list itself actually shows what got recorded.
    const screenApp = new App(100, 45, {
      view: () =>
        renderConnectionsScreen({
          connections: bq.connections,
          selectedIndex: null,
          filter: "",
          onFilterChange: () => {},
          compact: true,
          recent: bq.recentConnections,
          form: blankForm(),
          status: "",
          onSelect: () => {},
          onSelectRecent: () => {},
          onFieldChange: () => {},
          onDriverChange: () => {},
          onBrowse: () => {},
          onNew: () => {},
          onSave: () => {},
          onRemove: () => {},
          onConnect: () => {},
          onTest: () => {},
        }),
    });
    const screenHarness = harness(screenApp);
    try {
      screenHarness.assertText("Memdb");
    } finally {
      screenHarness.close();
    }
  } finally {
    h.close();
  }
});
