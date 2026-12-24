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
export type ConnectionSpec =
  | { client: "sqlite"; path: string }
  | {
      client: "postgresql";
      host: string;
      port: number;
      user: string;
      password: string;
      database: string;
      ssl?: boolean;
    };

/** A single value in a result row, already in wire-safe form. */
export type CellValue = string | number | boolean | null;

export interface QueryResult {
  columns: string[];
  rows: CellValue[][];
  /** Rows affected or returned, as the driver reports it. */
  rowCount: number;
}

/** A table or view, as it appears in the schema browser. */
export interface TableInfo {
  name: string;
  /** `null` for drivers without schemas, such as SQLite. */
  schema: string | null;
  kind: "table" | "view";
}

/** A single column, as it appears in a table tab. */
export interface ColumnInfo {
  name: string;
  dataType: string;
  nullable: boolean;
  primaryKey: boolean;
}

export interface OrderByClause {
  column: string;
  direction: "ASC" | "DESC";
}

export interface SelectTopOptions {
  offset: number;
  limit: number;
  orderBy?: OrderByClause[];
  schema?: string | null;
}

/** An open connection. A remote implementation backs this with a session id. */
export interface DbSession {
  /** Runs `sql`; a script with several statements yields one result each. */
  query(sql: string): Promise<QueryResult[]>;
  /** Tables and views in the connected database. */
  listTables(): Promise<TableInfo[]>;
  /** Columns of `table`, in ordinal position order. */
  listColumns(table: string, schema?: string | null): Promise<ColumnInfo[]>;
  /** One page of `table`'s rows. */
  selectTop(table: string, options: SelectTopOptions): Promise<QueryResult & { totalRows?: number }>;
  close(): Promise<void>;
}

export interface DbService {
  /** Opens a connection; rejects with the driver's error message on failure. */
  connect(spec: ConnectionSpec): Promise<DbSession>;
}
