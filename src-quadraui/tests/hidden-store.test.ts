// The local HiddenStore over the studio's own `HiddenEntity` model, on a
// throwaway in-memory appdb, and the in-memory HiddenStore held to the same
// behaviour. Each local test closes the appdb in its own `finally`.

const test = require("node:test");
const assert = require("node:assert/strict");
const { closeAppDb, createLocalConnectionStore } = require("../services/local-connection-store.ts");
const { createLocalHiddenStore } = require("../services/local-hidden-store.ts");
const { createMemoryHiddenStore } = require("../services/memory-hidden-store.ts");

async function savedConnectionId(): Promise<number> {
  const record = await createLocalConnectionStore(":memory:").save({ name: "Hidden", driver: "sqlite", rememberPassword: false, path: "/tmp/hidden.db" });
  return record.id;
}

const STORES = [
  { name: "local", make: () => createLocalHiddenStore(":memory:"), connection: savedConnectionId, close: () => closeAppDb() },
  { name: "memory", make: () => createMemoryHiddenStore(), connection: async () => 7, close: async () => {} },
];

for (const { name, make, connection, close } of STORES) {
  test(`${name}: hide, list, skip a repeat, scope by database, and unhide`, async () => {
    const store = make();
    try {
      const scope = { connectionId: await connection(), databaseName: "/tmp/hidden.db" };
      assert.deepEqual(await store.list(scope), []);
      const orders = await store.add(scope, { name: "orders", schema: null, kind: "table" });
      await store.add(scope, { name: "active_users", schema: "public", kind: "view" });
      const again = await store.add(scope, { name: "orders", schema: null, kind: "table" });
      assert.equal(again.id, orders.id);
      assert.deepEqual(
        (await store.list(scope)).map((h: { name: string; kind: string; schema: string | null }) => [h.name, h.kind, h.schema]),
        [["orders", "table", null], ["active_users", "view", "public"]],
      );
      assert.deepEqual(await store.list({ ...scope, databaseName: "/tmp/other.db" }), []);

      await store.remove(orders.id);
      assert.deepEqual((await store.list(scope)).map((h: { name: string }) => h.name), ["active_users"]);
    } finally {
      await close();
    }
  });
}
