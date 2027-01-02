// The local ConnectionStore over the studio's own GPL `SavedConnection`
// model and app database: save/list/get/remove round-trip through a real
// (throwaway, in-memory) appdb, the same `common/appdb/Connection` +
// migrations the Electron app uses -- `:memory:` the same way
// `tests/lib/TestOrmConnection.ts` opens one for the studio's own unit
// tests, so each test's ~90 migrations don't each hit real disk.
//
// Every test closes the appdb in its own `finally`: `local-connection-
// store.ts` keeps only one appdb open at a time (`TypeORM`'s `BaseEntity`
// binds statics process-wide), and `ensureAppDb` only reopens when the
// path actually changes -- leaving one open while the next test's
// `createLocalConnectionStore(":memory:")` runs would just reuse this
// test's now-populated database instead of a fresh one.

const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const { createLocalConnectionStore, closeAppDb, resolveDefaultDbPath } = require("../services/local-connection-store.ts");

test("list is empty before anything is saved", async () => {
  const store = createLocalConnectionStore(":memory:");
  try {
    assert.deepEqual(await store.list(), []);
  } finally {
    await closeAppDb();
  }
});

test("save, list, get, edit and remove a sqlite connection", async () => {
  const store = createLocalConnectionStore(":memory:");
  try {
    const saved = await store.save({
      name: "Local file",
      driver: "sqlite",
      rememberPassword: false,
      path: "/tmp/fixture.sqlite",
    });
    assert.equal(saved.name, "Local file");
    assert.equal(saved.driver, "sqlite");
    assert.equal(saved.path, "/tmp/fixture.sqlite");
    assert.equal(typeof saved.id, "number");

    assert.deepEqual(await store.list(), [{ id: saved.id, name: "Local file", driver: "sqlite" }]);

    const fetched = await store.get(saved.id);
    assert.equal(fetched?.path, "/tmp/fixture.sqlite");

    const edited = await store.save({ id: saved.id, name: "Renamed", driver: "sqlite", rememberPassword: false, path: "/tmp/other.sqlite" });
    assert.equal(edited.id, saved.id);
    assert.equal(edited.name, "Renamed");
    assert.equal(edited.path, "/tmp/other.sqlite");
    assert.equal((await store.list()).length, 1, "editing doesn't create a second row");

    await store.remove(saved.id);
    assert.deepEqual(await store.list(), []);
    assert.equal(await store.get(saved.id), null);
  } finally {
    await closeAppDb();
  }
});

test("a remembered postgres password round-trips; an unremembered one doesn't", async () => {
  const store = createLocalConnectionStore(":memory:");
  try {
    const remembered = await store.save({
      name: "Remembers",
      driver: "postgresql",
      rememberPassword: true,
      host: "db.example.com",
      port: 5432,
      user: "alice",
      password: "s3cret",
      database: "app",
      ssl: true,
    });
    const fetchedRemembered = await store.get(remembered.id);
    assert.equal(fetchedRemembered?.password, "s3cret");
    assert.equal(fetchedRemembered?.host, "db.example.com");
    assert.equal(fetchedRemembered?.ssl, true);

    // The list row never carries a password, remembered or not.
    const [summary] = await store.list();
    assert.equal((summary as unknown as { password?: string }).password, undefined);

    const forgetful = await store.save({
      name: "Forgets",
      driver: "postgresql",
      rememberPassword: false,
      host: "db2.example.com",
      port: 5432,
      user: "bob",
      password: "wontstick",
      database: "app",
    });
    const fetchedForgetful = await store.get(forgetful.id);
    assert.equal(fetchedForgetful?.password, undefined);
  } finally {
    await closeAppDb();
  }
});

test("saving without a name rejects", async () => {
  const store = createLocalConnectionStore(":memory:");
  try {
    await assert.rejects(store.save({ name: "", driver: "sqlite", rememberPassword: false, path: "/tmp/x.sqlite" }));
  } finally {
    await closeAppDb();
  }
});

// Doesn't call `createLocalConnectionStore()` with no `dbPath` -- that
// would actually open (and migrate) the real per-user appdb this resolves
// to, on whatever machine runs the test. `resolveDefaultDbPath` itself only
// computes the path and patches `platformInfo`; it never touches disk.
test("the default db path is a real per-user path, not the cwd-relative ./tmp one TEST_MODE would otherwise give", async () => {
  const resolved = await resolveDefaultDbPath();
  assert.equal(resolved, path.join(os.homedir(), ".beekeeper-quadraui", "userData", "app.db"));
  assert.ok(path.isAbsolute(resolved), "resolved path must not be cwd-relative");

  const platformInfo = (await import("@/common/platform_info")).default;
  assert.equal(platformInfo.appDbPath, resolved);
  assert.equal(platformInfo.userDirectory, path.join(os.homedir(), ".beekeeper-quadraui", "userData"));
});

test("a saved MySQL connection keeps its type and fields, and builds a mysql spec with MySQL's default port", async () => {
  const { toConnectionSpec } = require("../services/connection-store.ts");
  const store = createLocalConnectionStore(":memory:");
  try {
    const saved = await store.save({
      name: "My MySQL",
      driver: "mysql",
      rememberPassword: true,
      host: "db.example.com",
      port: 3307,
      user: "root",
      password: "s3cret",
      database: "app",
    });
    const fetched = await store.get(saved.id);
    assert.equal(fetched?.driver, "mysql");
    assert.equal((await store.list())[0].driver, "mysql");
    assert.deepEqual(toConnectionSpec(fetched!), {
      client: "mysql", host: "db.example.com", port: 3307, user: "root", password: "s3cret", database: "app", ssl: false,
    });

    // With no port saved, each driver falls back to its own.
    assert.equal(toConnectionSpec({ id: 1, name: "n", driver: "mysql", rememberPassword: false }).port, 3306);
    assert.equal(toConnectionSpec({ id: 1, name: "n", driver: "postgresql", rememberPassword: false }).port, 5432);
  } finally {
    await closeAppDb();
  }
});
