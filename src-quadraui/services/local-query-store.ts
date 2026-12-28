// In-process `QueryStore` over the studio's own GPL app database: the
// `FavoriteQuery` (saved queries) and `UsedQuery` (run history) models,
// unmodified, in the same appdb `local-connection-store.ts` opens, so a
// saved connection and its history live in one file, as they do in the
// Electron build.
//
// Both models mark `text` as `select: false`, so a plain `find` leaves it
// out; `savedText`/`historyText` and `recordRun`'s repeat check ask for it
// by name.

import { checkSavedQuery, excerptOf, type HistoryEntry, type HistoryInput, type QueryStore, type SavedQuery, type SavedQueryInput } from "./query-store.ts";

const { openAppDb } = require("./local-connection-store.ts");

/** How many runs `listHistory` returns: what Beekeeper's Run History loads. */
const HISTORY_LIMIT = 100;

type FavoriteRow = {
  id: number;
  title: string;
  text: string;
  excerpt: string;
  updatedAt: Date;
  save(): Promise<unknown>;
  remove(): Promise<unknown>;
};

type UsedRow = {
  id: number;
  text: string;
  excerpt: string;
  connectionId: number;
  numberOfRecords: number | bigint | null;
  updatedAt: Date;
  save(): Promise<unknown>;
  remove(): Promise<unknown>;
};

function toSaved(row: FavoriteRow): SavedQuery {
  return { id: row.id, title: row.title, excerpt: row.excerpt, updatedAt: new Date(row.updatedAt).getTime() };
}

function toHistory(row: UsedRow): HistoryEntry {
  return {
    id: row.id,
    excerpt: row.excerpt,
    connectionId: row.connectionId,
    numberOfRecords: Number(row.numberOfRecords ?? 0),
    updatedAt: new Date(row.updatedAt).getTime(),
  };
}

/** `dbPath` defaults to the real per-user app db; tests pass `:memory:`. Give it the same path as the connection store, since only one appdb is open at a time. */
export function createLocalQueryStore(dbPath?: string): QueryStore {
  async function favorites() {
    await openAppDb(dbPath);
    return (await import("@/common/appdb/models/favorite_query")).FavoriteQuery;
  }
  async function used() {
    await openAppDb(dbPath);
    return (await import("@/common/appdb/models/used_query")).UsedQuery;
  }

  return {
    async listSaved() {
      const FavoriteQuery = await favorites();
      const rows: FavoriteRow[] = await FavoriteQuery.find({ order: { title: "ASC", id: "ASC" } });
      return rows.map(toSaved);
    },
    async savedText(id: number) {
      const FavoriteQuery = await favorites();
      const row: FavoriteRow | null = await FavoriteQuery.findOne({ where: { id }, select: { id: true, text: true } });
      return row ? row.text : null;
    },
    async saveQuery(input: SavedQueryInput) {
      checkSavedQuery(input);
      const FavoriteQuery = await favorites();
      const row: FavoriteRow = input.id ? ((await FavoriteQuery.findOneBy({ id: input.id })) ?? new FavoriteQuery()) : new FavoriteQuery();
      row.title = input.title.trim();
      row.text = input.text;
      row.excerpt = excerptOf(input.text);
      await row.save();
      return toSaved(row);
    },
    async removeSaved(id: number) {
      const FavoriteQuery = await favorites();
      const row: FavoriteRow | null = await FavoriteQuery.findOneBy({ id });
      if (row) await row.remove();
    },
    async listHistory() {
      const UsedQuery = await used();
      const rows: UsedRow[] = await UsedQuery.find({ order: { updatedAt: "DESC", id: "DESC" }, take: HISTORY_LIMIT });
      return rows.map(toHistory);
    },
    async historyText(id: number) {
      const UsedQuery = await used();
      const row: UsedRow | null = await UsedQuery.findOne({ where: { id }, select: { id: true, text: true } });
      return row ? row.text : null;
    },
    async recordRun(input: HistoryInput) {
      const UsedQuery = await used();
      const newest: UsedRow | null = await UsedQuery.findOne({
        where: {},
        order: { updatedAt: "DESC", id: "DESC" },
        select: { id: true, text: true },
      });
      const row: UsedRow =
        newest && newest.text.trim() === input.text.trim() ? ((await UsedQuery.findOneBy({ id: newest.id })) as UsedRow) : new UsedQuery();
      row.text = input.text;
      row.excerpt = excerptOf(input.text);
      row.connectionId = input.connectionId;
      row.numberOfRecords = input.numberOfRecords;
      row.updatedAt = new Date();
      await row.save();
      return toHistory(row);
    },
    async removeHistory(id: number) {
      const UsedQuery = await used();
      const row: UsedRow | null = await UsedQuery.findOneBy({ id });
      if (row) await row.remove();
    },
  };
}
