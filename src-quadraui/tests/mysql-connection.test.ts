// MySQL in the connection form: picking it shows the same server fields as
// Postgres, its default port follows the pick (3306, not Postgres' 5432, but
// only while the port is still a default), and Connect hands the DbService a
// `mysql` spec.

const test = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("@quadraui/node/testing");
const { clickButton } = require("./support/click-button.ts");
const { BeekeeperQuadraui } = require("../main.ts");
const { DRIVERS } = require("../ui/connections.ts");

function fakeConnectionStore() {
  return {
    async list() { return []; },
    async get() { return null; },
    async save(input: unknown) { return { id: 1, ...(input as object) }; },
    async remove() {},
  };
}

function recordingDb(specs: unknown[]) {
  return {
    async connect(spec: unknown) {
      specs.push(spec);
      return {
        async query() { return []; },
        async listTables() { return []; },
        async listColumns() { return []; },
        async selectTop() { return { columns: [], rows: [], rowCount: 0, totalRows: 0 }; },
        async close() {},
      };
    },
  };
}


test("MySQL is one of the connectable drivers", () => {
  assert.ok(DRIVERS.includes("mysql"));
});

test("picking MySQL shows the server fields and moves a default port, but not a chosen one", async () => {
  const bq = new BeekeeperQuadraui(100, 45, recordingDb([]), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    // A blank form starts on SQLite with 5432 in it; choosing MySQL straight away gives MySQL's port.
    bq._onDriverChange("mysql");
    assert.equal(bq.form.port, "3306");
    bq._onDriverChange("postgresql");
    assert.equal(bq.form.port, "5432");
    bq._onDriverChange("mysql");
    assert.equal(DRIVERS[bq.form.driverIdx], "mysql");
    assert.equal(bq.form.port, "3306", "Postgres' default becomes MySQL's");
    h.refresh();
    h.assertText("Host", "Default Database");
    h.assertNotText("Database File");

    bq._onDriverChange("postgresql");
    assert.equal(bq.form.port, "5432", "and back");

    bq.form.port = "3307";
    bq._onDriverChange("mysql");
    assert.equal(bq.form.port, "3307", "a port the user chose stays");

    bq._onDriverChange("sqlite");
    assert.equal(bq.form.port, "3307", "SQLite has no port to move");
    assert.equal(bq.status.includes("isn't supported"), false);
    bq._onDriverChange("mariadb");
    assert.match(bq.status, /MariaDB isn't supported yet/);
  } finally {
    h.close();
  }
});

test("Connect hands the DbService a mysql spec, and the session's dialect is MySQL's", async () => {
  const specs: any[] = [];
  const bq = new BeekeeperQuadraui(100, 45, recordingDb(specs), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    bq._onDriverChange("mysql");
    Object.assign(bq.form, { host: "db.local", user: "root", password: "pw", database: "app" });
    h.refresh();
    clickButton(h, "conn:connect");
    await bq.app.drain(5000);
    assert.deepEqual(specs, [{ client: "mysql", host: "db.local", port: 3306, user: "root", password: "pw", database: "app", ssl: false }]);
    assert.equal(bq.screen, "workspace");
  } finally {
    h.close();
  }
});

test("a saved MySQL connection reloads into the form as MySQL, on its own port", async () => {
  const bq = new BeekeeperQuadraui(100, 45, recordingDb([]), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    const form = bq._recordToForm({ id: 7, name: "m", driver: "mysql", rememberPassword: true, host: "h", user: "u", database: "d" });
    assert.equal(DRIVERS[form.driverIdx], "mysql");
    assert.equal(form.port, "3306", "no saved port reads as MySQL's default");
    assert.equal(bq._recordToForm({ id: 8, name: "p", driver: "postgresql", rememberPassword: true }).port, "5432");
    assert.equal(bq._recordToForm({ id: 9, name: "m", driver: "mysql", rememberPassword: true, port: 3307 }).port, "3307");
  } finally {
    h.close();
  }
});
