// The local QueryStore over the studio's own `FavoriteQuery`/`UsedQuery`
// models, on a throwaway in-memory appdb, and the in-memory QueryStore
// held to the same behaviour. Each local test closes the appdb in its own
// `finally`, for the reason `local-connection-store.test.ts` gives.

const test = require("node:test");
const assert = require("node:assert/strict");
const { closeAppDb } = require("../services/local-connection-store.ts");
const { createLocalQueryStore } = require("../services/local-query-store.ts");
const { createMemoryQueryStore } = require("../services/memory-query-store.ts");

const STORES = [
  { name: "local", make: () => createLocalQueryStore(":memory:"), close: () => closeAppDb() },
  { name: "memory", make: () => createMemoryQueryStore(), close: async () => {} },
];

for (const { name, make, close } of STORES) {
  test(`${name}: save, list, read, rename and remove a saved query`, async () => {
    const store = make();
    try {
      assert.deepEqual(await store.listSaved(), []);
      const b = await store.saveQuery({ title: "  Big orders ", text: "select * from orders where total > 100" });
      await store.saveQuery({ title: "All customers", text: "select * from customers" });
      assert.equal(b.title, "Big orders");
      assert.equal(b.excerpt, "select * from orders where total > 100");
      assert.ok(b.updatedAt > 0);
      assert.deepEqual((await store.listSaved()).map((q: { title: string }) => q.title), ["All customers", "Big orders"]);
      assert.equal(await store.savedText(b.id), "select * from orders where total > 100");

      await store.saveQuery({ id: b.id, title: "Large orders", text: "select 1" });
      assert.deepEqual((await store.listSaved()).map((q: { title: string }) => q.title), ["All customers", "Large orders"]);
      assert.equal(await store.savedText(b.id), "select 1");

      await store.removeSaved(b.id);
      assert.deepEqual((await store.listSaved()).map((q: { title: string }) => q.title), ["All customers"]);
      assert.equal(await store.savedText(b.id), null);
    } finally {
      await close();
    }
  });

  test(`${name}: a saved query needs a title and some text`, async () => {
    const store = make();
    try {
      await assert.rejects(store.saveQuery({ title: " ", text: "select 1" }), /both a title, and some query text/);
      await assert.rejects(store.saveQuery({ title: "Empty", text: "  " }), /both a title, and some query text/);
    } finally {
      await close();
    }
  });

  test(`${name}: the excerpt is the first 250 characters`, async () => {
    const store = make();
    try {
      const text = `select '${"x".repeat(400)}'`;
      const saved = await store.saveQuery({ title: "Long", text });
      assert.equal(saved.excerpt, text.substring(0, 250));
      assert.equal(await store.savedText(saved.id), text);
    } finally {
      await close();
    }
  });

  test(`${name}: history is newest first, and a repeat of the newest run updates it`, async () => {
    const store = make();
    try {
      await store.recordRun({ text: "select 1", connectionId: 1, numberOfRecords: 1 });
      await store.recordRun({ text: "select 2", connectionId: 2, numberOfRecords: 1 });
      const repeat = await store.recordRun({ text: " select 2\n", connectionId: 2, numberOfRecords: 5 });
      const history = await store.listHistory();
      assert.equal(history.length, 2);
      assert.equal(history[0].id, repeat.id);
      assert.equal(history[0].numberOfRecords, 5);
      assert.equal(history[0].connectionId, 2);
      assert.equal(history[1].excerpt, "select 1");
      assert.equal(await store.historyText(repeat.id), " select 2\n");

      // Running an older query again adds a new entry rather than moving the old one.
      await store.recordRun({ text: "select 1", connectionId: 1, numberOfRecords: 1 });
      assert.deepEqual((await store.listHistory()).map((h: { excerpt: string }) => h.excerpt), ["select 1", " select 2\n", "select 1"]);

      await store.removeHistory(repeat.id);
      assert.deepEqual((await store.listHistory()).map((h: { excerpt: string }) => h.excerpt), ["select 1", "select 1"]);
    } finally {
      await close();
    }
  });
}
