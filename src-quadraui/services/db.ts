// The database service the UI talks to. The UI holds a `DbService` and
// never imports a DB client, so the same UI runs against the local
// implementation (`local-db.ts`, in-process, desktop and TUI) or against
// a remote one that forwards each call to a gateway.
//
// Rules that keep a remote implementation possible:
// - every method is async;
// - arguments and results are plain JSON data: no class instances,
//   Buffers, Dates or bigints (implementations convert those to
//   `CellValue`s before returning);
// - this file imports nothing, so a browser build can include it.

/** What to connect to. One variant per driver; add drivers here. */
export type ConnectionSpec = { client: "sqlite"; path: string };

/** A single value in a result row, already in wire-safe form. */
export type CellValue = string | number | boolean | null;

export interface QueryResult {
  columns: string[];
  rows: CellValue[][];
  /** Rows affected or returned, as the driver reports it. */
  rowCount: number;
}

/** An open connection. A remote implementation backs this with a session id. */
export interface DbSession {
  /** Runs `sql`; a script with several statements yields one result each. */
  query(sql: string): Promise<QueryResult[]>;
  close(): Promise<void>;
}

export interface DbService {
  /** Opens a connection; rejects with the driver's error message on failure. */
  connect(spec: ConnectionSpec): Promise<DbSession>;
}
