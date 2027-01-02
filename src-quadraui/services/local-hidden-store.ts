// In-process `HiddenStore` over the studio's own GPL app database: the
// `HiddenEntity` model, unmodified, in the same appdb `local-connection-store.ts`
// opens, so what's hidden here and in the Electron build are the same rows.
// Scoped to the local workspace (-1), the only one the free edition has.

import { hiddenMatches, type HiddenEntity, type HiddenScope, type HiddenStore, type HiddenTarget } from "./hidden-store.ts";

const { openAppDb } = require("./local-connection-store.ts");

const LOCAL_WORKSPACE = -1;

type HiddenRow = {
  id: number;
  connectionId: number;
  workspaceId: number;
  databaseName: string;
  schemaName?: string | null;
  entityName: string;
  entityType: string;
  save(): Promise<unknown>;
  remove(): Promise<unknown>;
};

function toHidden(row: HiddenRow): HiddenEntity {
  return { id: row.id, name: row.entityName, schema: row.schemaName ?? null, kind: row.entityType === "view" ? "view" : "table" };
}

/** `dbPath` defaults to the real per-user app db; tests pass `:memory:`. Give it the same path as the connection store, since only one appdb is open at a time. */
export function createLocalHiddenStore(dbPath?: string): HiddenStore {
  async function model() {
    await openAppDb(dbPath);
    return (await import("@/common/appdb/models/HiddenEntity")).HiddenEntity;
  }
  async function rows(scope: HiddenScope): Promise<HiddenRow[]> {
    const HiddenEntityRow = await model();
    return HiddenEntityRow.find({
      where: { connectionId: scope.connectionId, workspaceId: LOCAL_WORKSPACE, databaseName: scope.databaseName },
      order: { id: "ASC" },
    });
  }

  return {
    async list(scope: HiddenScope) {
      // Only tables and views: the sidebar doesn't list routines yet.
      return (await rows(scope)).filter((r) => r.entityType === "table" || r.entityType === "view").map(toHidden);
    },
    async add(scope: HiddenScope, target: HiddenTarget) {
      const existing = (await rows(scope)).map(toHidden).find((h) => hiddenMatches(h, target));
      if (existing) return existing;
      const HiddenEntityRow = await model();
      const row: HiddenRow = new HiddenEntityRow();
      row.connectionId = scope.connectionId;
      row.workspaceId = LOCAL_WORKSPACE;
      row.databaseName = scope.databaseName;
      row.schemaName = target.schema ?? null;
      row.entityName = target.name;
      row.entityType = target.kind;
      await row.save();
      return toHidden(row);
    },
    async remove(id: number) {
      const HiddenEntityRow = await model();
      const row: HiddenRow | null = await HiddenEntityRow.findOneBy({ id });
      if (row) await row.remove();
    },
  };
}
