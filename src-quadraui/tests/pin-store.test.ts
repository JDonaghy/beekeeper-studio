// The local PinStore over the studio's own `PinnedEntity` model, on a
// throwaway in-memory appdb, and the in-memory PinStore held to the same
// behaviour. Each local test closes the appdb in its own `finally`, for the
// reason `local-connection-store.test.ts` gives.

const test = require("node:test");
const assert = require("node:assert/strict");
const { closeAppDb, createLocalConnectionStore } = require("../services/local-connection-store.ts");
const { createLocalPinStore } = require("../services/local-pin-store.ts");
const { createMemoryPinStore } = require("../services/memory-pin-store.ts");

/** A saved connection's id, for the local store's `connectionId`. */
async function savedConnectionId(): Promise<number> {
  const record = await createLocalConnectionStore(":memory:").save({ name: "Pins", driver: "sqlite", rememberPassword: false, path: "/tmp/pins.db" });
  return record.id;
}

const STORES = [
  { name: "local", make: () => createLocalPinStore(":memory:"), connection: savedConnectionId, close: () => closeAppDb() },
  { name: "memory", make: () => createMemoryPinStore(), connection: async () => 7, close: async () => {} },
];

for (const { name, make, connection, close } of STORES) {
  test(`${name}: pin, list in order, skip a repeat, and unpin`, async () => {
    const store = make();
    try {
      const scope = { connectionId: await connection(), databaseName: "/tmp/pins.db" };
      assert.deepEqual(await store.list(scope), []);
      const orders = await store.add(scope, { name: "orders", schema: null, kind: "table" });
      await store.add(scope, { name: "active_users", schema: null, kind: "view" });
      const again = await store.add(scope, { name: "orders", schema: null, kind: "table" });
      assert.equal(again.id, orders.id);
      const pins = await store.list(scope);
      assert.deepEqual(
        pins.map((p: { name: string; kind: string; schema: string | null }) => [p.name, p.kind, p.schema]),
        [["orders", "table", null], ["active_users", "view", null]],
      );
      assert.ok(pins[0].position < pins[1].position);

      assert.deepEqual(await store.list({ ...scope, databaseName: "/tmp/other.db" }), []);

      await store.remove(orders.id);
      assert.deepEqual((await store.list(scope)).map((p: { name: string }) => p.name), ["active_users"]);
    } finally {
      await close();
    }
  });
}
