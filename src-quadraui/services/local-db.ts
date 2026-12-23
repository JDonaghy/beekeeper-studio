// In-process `DbService` over the studio's own GPL DB clients, unmodified.
//
// Clients are constructed directly, not through
// `src-commercial/backend/lib/db/client.ts`'s `createConnection` factory:
// that tree is under the commercial licence and this fork never uses it.

import type { CellValue, ConnectionSpec, DbService, DbSession, QueryResult } from "./db.ts";

require("../studio-runtime.ts");

/** Minimal `IDbConnectionServer`/`IDbConnectionDatabase` shape that
 * `SqliteClient` and `BasicDatabaseClient` read: `server.config.client`,
 * `server.config.readOnlyMode`, `server.config.options.createDatabaseFile`,
 * `server.db[...]` in `disconnect()`, and `database.database`/`.connecting`/
 * `.connected`. */
async function makeSqliteClient(dbPath: string) {
  const { SqliteClient } = await import("@/lib/db/clients/sqlite.ts");
  const server = {
    config: { client: "sqlite", readOnlyMode: false, options: {} },
    db: {},
  };
  const database = { database: dbPath, connecting: false, connected: false };
  return new SqliteClient(server, database);
}

/** Converts a driver value to the wire-safe form the interface promises. */
function toCell(value: unknown): CellValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Uint8Array) return Buffer.from(value).toString("hex");
  return JSON.stringify(value);
}

type DriverResult = { fields: { name: string }[]; rows: Record<string, unknown>[]; rowCount: number | null };

function toQueryResult(result: DriverResult): QueryResult {
  const columns = result.fields.map((f) => f.name);
  const rows = result.rows.map((row) => columns.map((c) => toCell(row[c])));
  return { columns, rows, rowCount: result.rowCount ?? rows.length };
}

function createLocalDbService(): DbService {
  return {
    async connect(spec: ConnectionSpec): Promise<DbSession> {
      const client = await makeSqliteClient(spec.path);
      await client.connect();
      return {
        async query(sql: string) {
          const results: DriverResult[] = await client.executeQuery(sql);
          return results.map(toQueryResult);
        },
        close: () => client.disconnect(),
      };
    },
  };
}

module.exports = { createLocalDbService };
