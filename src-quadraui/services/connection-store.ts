// The saved-connections store the UI talks to. Same shape of rule as
// `db.ts`: every method is async, arguments and results are plain JSON
// data (no class instances), and this file imports nothing at runtime
// (the `ConnectionSpec` import below is `type`-only, erased at build
// time) so a browser build can include it.
//
// Rules that keep a remote implementation possible: see `db.ts`.

import type { ConnectionSpec } from "./db.ts";

/** One driver this fork's connection form knows how to build -- the same set `db.ts`'s `ConnectionSpec` supports. */
export type ConnectionDriver = "sqlite" | "postgresql" | "mysql";

/** A saved connection's row in the list, with nothing sensitive in it. */
export interface ConnectionSummary {
  id: number;
  name: string;
  driver: ConnectionDriver;
}

/**
 * A saved connection's full fields, for the edit form and for connecting.
 *
 * `password` is present only when the connection remembers one (the GPL
 * model's `rememberPassword` flag) -- the same thing upstream's own
 * `SavedConnection` does: a remembered password sits in an encrypted
 * column at rest and comes back out decrypted once a single record is
 * loaded, but an unremembered one is never written at all, so there is
 * nothing to send back. `ConnectionSummary`'s list rows never carry it
 * either way -- listing every saved connection at once is the one place a
 * remote implementation would otherwise ship every password over the
 * wire for rows nobody asked to open yet.
 */
export interface ConnectionRecord extends ConnectionSummary {
  rememberPassword: boolean;
  // sqlite
  path?: string;
  // postgresql and mysql
  host?: string;
  port?: number;
  user?: string;
  database?: string;
  ssl?: boolean;
  password?: string;
}

/** `ConnectionRecord` without the id a new connection doesn't have yet. */
export type ConnectionInput = Omit<ConnectionRecord, "id">;

export interface ConnectionStore {
  /** Saved connections for the sidebar list -- no secrets, see `ConnectionSummary`. */
  list(): Promise<ConnectionSummary[]>;
  /** One connection's full record, or `null` if `id` no longer exists. */
  get(id: number): Promise<ConnectionRecord | null>;
  /** Creates (`id` omitted) or updates (`id` given) a connection; rejects on an invalid record (e.g. an empty name). */
  save(input: ConnectionInput & { id?: number }): Promise<ConnectionRecord>;
  remove(id: number): Promise<void>;
}

/** Builds the `DbService.connect` argument a saved connection's own fields describe. */
export function toConnectionSpec(record: ConnectionRecord): ConnectionSpec {
  if (record.driver === "sqlite") {
    return { client: "sqlite", path: record.path ?? "" };
  }
  return {
    client: record.driver,
    host: record.host ?? "localhost",
    port: record.port ?? (record.driver === "mysql" ? 3306 : 5432),
    user: record.user ?? "",
    password: record.password ?? "",
    database: record.database ?? "",
    ssl: record.ssl,
  };
}
