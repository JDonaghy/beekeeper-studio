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
      client: "postgresql" | "mysql";
      host: string;
      port: number;
      user: string;
      password: string;
      database: string;
      ssl?: boolean;
    };

/** The specs that connect to a server, as opposed to opening a file. */
export type ServerConnectionSpec = Exclude<ConnectionSpec, { client: "sqlite" }>;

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

/** One column on a table's Structure view. */
export interface StructureColumn {
  name: string;
  dataType: string;
  nullable: boolean;
  /** The default as the driver reports it (an SQL expression), or `null` for none. */
  defaultValue: string | null;
  /** Driver-specific extras, such as MySQL's `auto_increment`; `null` for none. */
  extra: string | null;
  comment: string | null;
  primaryKey: boolean;
}

/** One index on a table's Structure view. */
export interface StructureIndex {
  name: string;
  unique: boolean;
  primary: boolean;
  /** Its columns in order, each followed by ` DESC` when descending, joined with `, `. */
  columns: string;
}

/** One foreign key the table defines, on its Structure view. */
export interface StructureRelation {
  /** The constraint name; SQLite reports a per-table id instead. */
  name: string;
  /** The table's own column(s), joined with `, ` for a composite key. */
  column: string;
  fkSchema: string | null;
  fkTable: string;
  /** The referenced column(s), in the same order as `column`. */
  fkColumn: string;
  onUpdate: string | null;
  onDelete: string | null;
}

/**
 * One trigger on a table's Structure view. SQLite reports only its name and
 * `CREATE TRIGGER` statement (`sql`); other drivers report the parts and no
 * `sql`.
 */
export interface StructureTrigger {
  name: string;
  timing: string | null;
  manipulation: string | null;
  action: string | null;
  condition: string | null;
  sql: string | null;
}

/** What the driver lets a table's columns be changed by; `false` for a kind of change it can't make (SQLite can only rename, add and drop). */
export interface AlterSupport {
  renameColumn: boolean;
  /** Type, nullability and default. */
  alterColumn: boolean;
  addColumn: boolean;
  dropColumn: boolean;
  /** The type a new column starts with. */
  defaultColumnType: string;
  addIndex: boolean;
  dropIndex: boolean;
  /** Whether an index column can be descending; without it every column is ascending. */
  indexDesc: boolean;
  addRelation: boolean;
  dropRelation: boolean;
  /** The values `ON UPDATE` and `ON DELETE` take, in the driver's own spelling. */
  constraintActions: string[];
  /** Whether a foreign key names its table's schema (Postgres and SQL Server do). */
  relationSchemas: boolean;
}

/** One column a change adds. */
export interface NewColumn {
  name: string;
  dataType: string;
  nullable: boolean;
  /** An SQL expression, or `null` for none. */
  defaultValue: string | null;
}

/** One existing column's changes; a field left out is unchanged. `name` is the new name. */
export interface ColumnEdit {
  /** The column as it is now, before any rename. */
  column: string;
  name?: string;
  dataType?: string;
  nullable?: boolean;
  defaultValue?: string | null;
}

/** A table's column changes, applied together. Beekeeper's `AlterTableSpec`, flattened to plain data. */
export interface AlterTableRequest {
  table: string;
  schema: string | null;
  edits: ColumnEdit[];
  adds: NewColumn[];
  /** Columns to drop, by current name. */
  drops: string[];
}

/** One column of a table being created. */
export interface NewTableColumn {
  name: string;
  dataType: string;
  nullable: boolean;
  /** An SQL expression, or `null` for none. */
  defaultValue: string | null;
  primaryKey: boolean;
  comment: string | null;
}

/** A table to create, as Beekeeper's table builder collects it. */
export interface CreateTableRequest {
  name: string;
  /** `null` for the connection's default schema, and always for drivers with none. */
  schema: string | null;
  columns: NewTableColumn[];
}

/** What a new table starts from and what the driver lets its columns have. */
export interface NewTableDefaults {
  /** Whether the driver can create tables at all. */
  allowed: boolean;
  name: string;
  /** The connection's default schema; `null` where the driver has none. */
  defaultSchema: string | null;
  /** Beekeeper's starting columns: an `id` primary key and `created_at`. */
  columns: NewTableColumn[];
  /** The driver's own type for a column added without one. */
  defaultColumnType: string;
  /** Whether columns can be nullable, take a default, or carry a comment here. */
  nullable: boolean;
  defaultValue: boolean;
  comments: boolean;
}

/** One column of a new index; `desc` is ignored where the driver has no descending columns. */
export interface NewIndexColumn {
  name: string;
  desc: boolean;
}

/** One index a change adds. */
export interface NewIndex {
  name: string;
  unique: boolean;
  columns: NewIndexColumn[];
}

/** A table's index changes, applied together. Beekeeper's `IndexAlterations`, as plain data. */
export interface AlterIndexRequest {
  table: string;
  schema: string | null;
  adds: NewIndex[];
  /** Indexes to drop, by name. */
  drops: string[];
}

/** One foreign key a change adds. */
export interface NewRelation {
  name: string;
  column: string;
  /** The referenced table's schema, or `null` for none. */
  fkSchema: string | null;
  fkTable: string;
  fkColumn: string;
  onUpdate: string;
  onDelete: string;
}

/** A table's foreign key changes, applied together. Beekeeper's `RelationAlterations`, as plain data. */
export interface AlterRelationRequest {
  table: string;
  schema: string | null;
  adds: NewRelation[];
  /** Constraints to drop, by name. */
  drops: string[];
}

/** Everything a table's Structure view shows. A view has columns only. */
export interface TableStructure {
  columns: StructureColumn[];
  indexes: StructureIndex[];
  relations: StructureRelation[];
  triggers: StructureTrigger[];
  /** The table's row count, or `null` for a view. */
  rowCount: number | null;
  /** The table's size on disk in bytes, or `null` when the driver doesn't report it. */
  sizeBytes: number | null;
  /** What its columns can be changed by. Absent (or on a view) means they can't be edited. */
  alter?: AlterSupport;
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

/** One primary-key column and its value: which row an update or delete targets. */
export interface PrimaryKeyValue {
  column: string;
  value: CellValue;
}

/**
 * A table tab's pending edits, applied together in one transaction: the
 * `TableChanges` shape Beekeeper's own clients take. An insert's `data`
 * lists only the columns it sets; the rest take their defaults.
 */
export interface TableChanges {
  inserts: { table: string; schema?: string; data: Record<string, CellValue>[] }[];
  updates: { table: string; schema?: string; column: string; primaryKeys: PrimaryKeyValue[]; value: CellValue }[];
  deletes: { table: string; schema?: string; primaryKeys: PrimaryKeyValue[] }[];
}

/** The file formats a table export writes: Beekeeper's `csv`, `json`, `jsonl` (JSON Lines) and `sql` exporters. */
export type ExportFormat = "csv" | "json" | "jsonl" | "sql";

/**
 * Format-specific options, as Beekeeper's export forms set them: `header`
 * and `delimiter` for CSV, `prettyprint` for JSON, and `createTable`,
 * `schema` and `preserveColumnOrder` for SQL. A format ignores the others.
 */
export interface ExportOutputOptions {
  header?: boolean;
  delimiter?: string;
  prettyprint?: boolean;
  createTable?: boolean;
  schema?: boolean;
  preserveColumnOrder?: boolean;
}

/** One table export: which rows, which format, and where the file goes. */
export interface ExportRequest {
  table: string;
  schema?: string | null;
  /** Only the rows these match, as in `SelectTopOptions.filters`; omitted for the whole table. */
  filters?: FilterClause[] | string;
  format: ExportFormat;
  /** The file to write, replacing any file already there. */
  filePath: string;
  /** Rows read from the database at a time. */
  chunkSize: number;
  /** Whether a cancelled or failed export deletes the partly written file. */
  deleteOnAbort: boolean;
  outputOptions: ExportOutputOptions;
}

/** How far an export has got: rows written, and the total when the database reports one. */
export interface ExportProgress {
  exported: number;
  total: number | null;
}

/** How an export ended. `error` is the driver's or file system's message. */
export interface ExportOutcome {
  status: "completed" | "aborted" | "error";
  exported: number;
  error?: string;
}

/** A running export: `done` settles (never rejects) when it ends; `abort` stops it after the current chunk. */
export interface ExportJob {
  done: Promise<ExportOutcome>;
  abort(): void;
}

/** An open connection. A remote implementation backs this with a session id. */
export interface DbSession {
  /** Runs `sql`; a script with several statements yields one result each. */
  query(sql: string): Promise<QueryResult[]>;
  /** Tables and views in the connected database. */
  listTables(): Promise<TableInfo[]>;
  /** Columns of `table`, in ordinal position order. */
  listColumns(table: string, schema?: string | null): Promise<ColumnInfo[]>;
  /** What `table`'s Structure view shows: columns, and for a table also its indexes, foreign keys, triggers, row count and size. */
  describeTable(table: string, schema: string | null, kind: TableInfo["kind"]): Promise<TableStructure>;
  /** The SQL `alterTable` would run for `request`, as Beekeeper builds it for the driver. */
  alterTableSql(request: AlterTableRequest): Promise<string>;
  /** Applies `request`'s column changes; rejects with the driver's message, leaving the table as it was, when it can't. */
  alterTable(request: AlterTableRequest): Promise<void>;
  /** The query "SQL: Select Top" opens: `table`'s first 100 rows, selecting `columns` (all of them when empty), written the way the driver quotes its names. */
  selectTopSql(table: string, schema: string | null, columns: string[]): Promise<string>;
  /** What a new table starts from, and what the driver lets its columns have. */
  newTableDefaults(): Promise<NewTableDefaults>;
  /** The SQL `createTable` would run for `request`, as Beekeeper builds it for the driver. */
  createTableSql(request: CreateTableRequest): Promise<string>;
  /** Creates the table; rejects with the driver's message, creating nothing, when it can't. */
  createTable(request: CreateTableRequest): Promise<void>;
  /** The SQL `alterIndex` would run for `request`. */
  alterIndexSql(request: AlterIndexRequest): Promise<string>;
  /** Applies `request`'s index changes; rejects with the driver's message when it can't. */
  alterIndex(request: AlterIndexRequest): Promise<void>;
  /** The SQL `alterRelation` would run for `request`. */
  alterRelationSql(request: AlterRelationRequest): Promise<string>;
  /** Applies `request`'s foreign key changes; rejects with the driver's message when it can't. */
  alterRelation(request: AlterRelationRequest): Promise<void>;
  /** One page of `table`'s rows. */
  selectTop(table: string, options: SelectTopOptions): Promise<QueryResult & { totalRows?: number }>;
  /** Applies a table tab's pending edits in one transaction; rejects, with nothing applied, if any of them fails. */
  applyChanges(changes: TableChanges): Promise<void>;
  /** The `CREATE` statement that rebuilds `name`, as the driver reports it: a table's, or a view's. */
  createScript(name: string, schema: string | null, kind: TableInfo["kind"]): Promise<string>;
  /** Renames a table or view; rejects with the driver's message when it can't (SQLite can't rename a view). */
  renameElement(name: string, newName: string, schema: string | null, kind: TableInfo["kind"]): Promise<void>;
  /** Drops a table or view. */
  dropElement(name: string, schema: string | null, kind: TableInfo["kind"]): Promise<void>;
  /** Deletes every row of a table. */
  truncateTable(name: string, schema: string | null): Promise<void>;
  /** Creates `newName` holding a copy of the table's rows; its indexes, relations and triggers aren't copied. */
  duplicateTable(name: string, newName: string, schema: string | null): Promise<void>;
  /** Streams `request.table`'s rows to `request.filePath`, reporting progress after each chunk. */
  exportTable(request: ExportRequest, onProgress?: (progress: ExportProgress) => void): ExportJob;
  close(): Promise<void>;
}

export interface DbService {
  /** Opens a connection; rejects with the driver's error message on failure. */
  connect(spec: ConnectionSpec): Promise<DbSession>;
}
