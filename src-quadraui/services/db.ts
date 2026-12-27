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

/**
 * One row filter builder clause -- Beekeeper's own `TableFilter` shape
 * (`apps/studio/src/lib/db/models.ts`), carried here unchanged: `field` a
 * column name, `type` a comparison operator (`"="`, `"like"`, `"is"`, ...),
 * `value` the comparison value (a comma-separated list for `"in"`/`"not
 * in"`; omitted/ignored for `"is"`/`"is not"`), `op` the conjunction
 * (`"AND"`/`"OR"`) joining this clause to the one before it -- ignored on
 * the first clause of a `SelectTopOptions.filters` array.
 */
export interface FilterClause {
  field: string;
  type: string;
  value?: string;
  op?: "AND" | "OR";
}

export interface SelectTopOptions {
  offset: number;
  limit: number;
  orderBy?: OrderByClause[];
  schema?: string | null;
  /**
   * The row filter: either the builder's own clause list (ANDed/ORed per
   * clause, as `FilterClause.op` says), or a raw SQL `WHERE`-clause body
   * (no leading `WHERE`) in raw-filter mode. Omitted, or an empty array/
   * blank string, means no filter.
   */
  filters?: FilterClause[] | string;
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
