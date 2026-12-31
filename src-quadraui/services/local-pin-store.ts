// In-process `PinStore` over the studio's own GPL app database: the
// `PinnedEntity` model, unmodified, in the same appdb
// `local-connection-store.ts` opens, so pins made here and in the Electron
// build are the same rows. Pins are scoped to the local workspace (-1),
// which is the only one the free edition has.

import { nextPinPosition, pinMatches, type Pin, type PinScope, type PinStore, type PinTarget } from "./pin-store.ts";

const { openAppDb } = require("./local-connection-store.ts");

const LOCAL_WORKSPACE = -1;

type PinRow = {
  id: number;
  connectionId: number;
  workspaceId: number;
  databaseName: string;
  schemaName?: string | null;
  entityName: string;
  entityType: string;
  position: number;
  save(): Promise<unknown>;
  remove(): Promise<unknown>;
};

function toPin(row: PinRow): Pin {
  return {
    id: row.id,
    name: row.entityName,
    schema: row.schemaName ?? null,
    kind: row.entityType === "view" ? "view" : "table",
    position: Number(row.position),
  };
}

/** `dbPath` defaults to the real per-user app db; tests pass `:memory:`. Give it the same path as the connection store, since only one appdb is open at a time. */
export function createLocalPinStore(dbPath?: string): PinStore {
  async function model() {
    await openAppDb(dbPath);
    return (await import("@/common/appdb/models/PinnedEntity")).PinnedEntity;
  }
  async function rows(scope: PinScope): Promise<PinRow[]> {
    const PinnedEntity = await model();
    return PinnedEntity.find({
      where: { connectionId: scope.connectionId, workspaceId: LOCAL_WORKSPACE, databaseName: scope.databaseName },
      order: { position: "ASC", id: "ASC" },
    });
  }

  return {
    async list(scope: PinScope) {
      // Only tables and views: the sidebar doesn't list routines yet.
      return (await rows(scope)).filter((r) => r.entityType === "table" || r.entityType === "view").map(toPin);
    },
    async add(scope: PinScope, target: PinTarget) {
      const current = (await rows(scope)).map(toPin);
      const existing = current.find((p) => pinMatches(p, target));
      if (existing) return existing;
      const PinnedEntity = await model();
      const row: PinRow = new PinnedEntity();
      row.connectionId = scope.connectionId;
      row.workspaceId = LOCAL_WORKSPACE;
      row.databaseName = scope.databaseName;
      row.schemaName = target.schema ?? null;
      row.entityName = target.name;
      row.entityType = target.kind;
      row.position = nextPinPosition(current);
      await row.save();
      return toPin(row);
    },
    async remove(id: number) {
      const PinnedEntity = await model();
      const row: PinRow | null = await PinnedEntity.findOneBy({ id });
      if (row) await row.remove();
    },
  };
}
