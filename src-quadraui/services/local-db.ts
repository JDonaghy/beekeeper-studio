// In-process `DbService` over the studio's own GPL DB clients, unmodified.
//
// Clients are constructed directly, not through
// `src-commercial/backend/lib/db/client.ts`'s `createConnection` factory:
// that tree is under the commercial licence and this fork never uses it.

import type {
  CellValue,
  ColumnInfo,
  ConnectionSpec,
  ServerConnectionSpec,
  DbService,
  DbSession,
  ExportJob,
  ExportOutcome,
  ExportProgress,
  ExportRequest,
  AlterIndexRequest,
  CreateTableRequest,
  NewTableDefaults,
  AlterRelationRequest,
  AlterSupport,
  AlterTableRequest,
  FilterClause,
  QueryResult,
  SelectTopOptions,
  StructureColumn,
  TableChanges,
  TableInfo,
  TableStructure,
} from "./db.ts";

require("../studio-runtime.ts");

/**
 * `joinFilters`/`normalizeFilters` are plain functions with no Vue/Vuex
 * dependency of their own -- safe to reuse here unmodified, the same as
 * the schema/selectTop methods below. Loaded lazily (dynamic `import()`,
 * the same convention `makeSqliteClient`/`makePostgresClient` already
 * follow for `@/...`-aliased GPL modules) rather than at module scope,
 * since this file has no top-level `await` of its own.
 */
async function filterUtils(): Promise<{
  joinFilters: (filters: string[], ops: FilterClause[]) => string;
  normalizeFilters: (filters: FilterClause[]) => FilterClause[];
}> {
  return import("@/common/utils.ts");
}

// `PostgresClient` pulls in `@/lib/db/authentication/azure.ts`, which
// unconditionally imports a `typeorm`-decorated entity
// (`@/common/appdb/models/token_cache.ts`). `tsx`'s decorator transform only
// renders those as the legacy, `experimentalDecorators`-style decorators
// `typeorm` expects when `TSX_TSCONFIG_PATH` points at a tsconfig that sets
// that flag — `package.json`'s `test`/`start` scripts set it to
// `apps/studio/tsconfig.json`, which does (via its own `extends` chain).
// Without it `tsx` renders the new, non-`typeorm`-compatible decorator
// semantics for every file in the process, not just this one, and the first
// `postgresql.ts` import crashes deep inside `typeorm`.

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

/** Minimal `IDbConnectionServer`/`IDbConnectionDatabase` shape that
 * `PostgresClient` and its `PsqlConnector` read: `server.config.client`,
 * `.host`, `.port`, `.user`, `.password`, `.ssl`, `.readOnlyMode`,
 * `.socketPathEnabled` (left `false`, no `.sshTunnel`/`.iamAuthOptions`/
 * `.azureAuthOptions`, so the connector takes its plain TCP path), and
 * `database.database`/`.connecting`/`.connected`. */
async function makePostgresClient(spec: ServerConnectionSpec) {
  const { PostgresClient } = await import("@/lib/db/clients/postgresql.ts");
  const server = {
    config: {
      client: "postgresql",
      host: spec.host,
      port: spec.port,
      user: spec.user,
      password: spec.password,
      ssl: spec.ssl ?? false,
      readOnlyMode: false,
      socketPathEnabled: false,
    },
    db: {},
  };
  const database = { database: spec.database, connecting: false, connected: false };
  return new PostgresClient(server, database);
}

/**
 * `MysqlClient` reads the same `server.config` fields `PostgresClient` does
 * (`client`, `host`, `port`, `user`, `password`, `ssl`, `readOnlyMode`,
 * `socketPathEnabled`), with no SSH tunnel or cloud auth, so its connector
 * takes its plain TCP path.
 */
async function makeMysqlClient(spec: ServerConnectionSpec) {
  const { MysqlClient } = await import("@/lib/db/clients/mysql.ts");
  const server = {
    config: {
      client: "mysql",
      host: spec.host,
      port: spec.port,
      user: spec.user,
      password: spec.password,
      ssl: spec.ssl ?? false,
      readOnlyMode: false,
      socketPathEnabled: false,
    },
    db: {},
  };
  const database = { database: spec.database, connecting: false, connected: false };
  return new MysqlClient(server, database);
}

/** Converts a driver value to the wire-safe form the interface promises.
 *
 * Postgres values that aren't already JSON data:
 * - `numeric`/`int8` arrive pre-stringified by `pg`'s own type parsers
 *   (avoiding precision loss past 2^53), so the `string` branch below
 *   passes them through unchanged;
 * - `json`/`jsonb` arrive as parsed objects/arrays; the fallback branch
 *   re-stringifies them to JSON text;
 * - arrays (`int[]`, `text[]`, ...) arrive as JS arrays, which the same
 *   fallback branch stringifies the same way;
 * - `date`/`timestamp`/`timestamptz` arrive as text, not a JS `Date`
 *   (`postgresql.ts` overrides `pg`'s default parser for exactly this
 *   reason), so they also pass through the `string` branch unchanged;
 * - `bytea` arrives as a `Buffer`, which `instanceof Uint8Array` below
 *   catches the same way as SQLite's `blob`. */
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

/** The slice of `SqliteClient`/`BasicDatabaseClient` schema methods that back
 * `DbSession.listTables`/`listColumns`/`selectTop`.
 *
 * `listTables`/`listViews` take an explicit `null` filter, not an omitted
 * argument: `PostgresClient.listViews` defaults its parameter to
 * `{ schema: 'public' }` when the caller passes nothing, which would hide
 * every other schema. `SqliteClient` ignores the argument either way, and
 * its rows never carry a `schema`. */
interface SchemaClient {
  listTables(filter: null): Promise<{ name: string; schema?: string }[]>;
  listViews(filter: null): Promise<{ name: string; schema?: string }[]>;
  listTableColumns(
    table: string,
    schema?: string,
  ): Promise<{ columnName: string; dataType: string; nullable: boolean; defaultValue?: unknown; extra?: unknown; comment?: unknown }[]>;
  /** Indexes, foreign keys, triggers and (on drivers that report it) size of a table -- `BasicDatabaseClient.getTableProperties`. */
  getTableProperties(table: string, schema?: string): Promise<{
    size?: number;
    indexes: { name: string; unique: boolean; primary: boolean; columns: { name: string; order?: unknown }[] }[];
    relations: {
      constraintName?: string;
      fromColumn: string | string[];
      toSchema?: string;
      toTable: string;
      toColumn: string | string[];
      onUpdate?: string;
      onDelete?: string;
    }[];
    triggers: Record<string, unknown>[];
  } | null>;
  getPrimaryKeys(table: string, schema?: string): Promise<{ columnName: string }[]>;
  getTableLength(table: string, schema?: string): Promise<number>;
  selectTop(
    table: string,
    offset: number,
    limit: number,
    orderBy: { field: string; dir: "ASC" | "DESC" }[],
    filters: string | FilterClause[],
    schema?: string,
  ): Promise<{ result: Record<string, unknown>[]; fields: { name: string }[] }>;
  /** A single clause's own literal-valued `WHERE` fragment (no leading `WHERE`), for `getFilteredDataCount` below -- `BasicDatabaseClient.getQueryForFilter`. */
  getQueryForFilter(filter: FilterClause): Promise<string>;
  /** The row count a raw `WHERE`-clause body (no leading `WHERE`) matches -- `BasicDatabaseClient.getFilteredDataCount`. Empty string on failure. */
  getFilteredDataCount(table: string, schema: string | null, filter: string): Promise<string>;
}

async function listTables(client: SchemaClient): Promise<TableInfo[]> {
  const [tables, views] = await Promise.all([client.listTables(null), client.listViews(null)]);
  return [
    ...tables.map((t) => ({ name: toCell(t.name) as string, schema: toCell(t.schema ?? null) as string | null, kind: "table" as const })),
    ...views.map((v) => ({ name: toCell(v.name) as string, schema: toCell(v.schema ?? null) as string | null, kind: "view" as const })),
  ];
}

async function listColumns(client: SchemaClient, table: string, schema?: string | null): Promise<ColumnInfo[]> {
  const [columns, primaryKeys] = await Promise.all([
    client.listTableColumns(table, schema ?? undefined),
    client.getPrimaryKeys(table, schema ?? undefined),
  ]);
  const pkNames = new Set(primaryKeys.map((pk) => pk.columnName));
  return columns.map((c) => ({
    name: toCell(c.columnName) as string,
    dataType: toCell(c.dataType) as string,
    nullable: toCell(c.nullable) as boolean,
    primaryKey: pkNames.has(c.columnName),
  }));
}

/** `toCell`, then `null` for an empty string as well as a missing value. */
function optionalText(value: unknown): string | null {
  const cell = toCell(value ?? null);
  return cell === null || cell === "" ? null : String(cell);
}

function joinColumns(value: string | string[]): string {
  return Array.isArray(value) ? value.join(", ") : value;
}

/** What the driver's dialect lets a table's columns be changed by (`disabledFeatures.alter` in `@shared/lib/dialects`), as Beekeeper's own Structure editor reads it. */
async function alterSupport(dialect: string): Promise<AlterSupport> {
  const { getDialectData } = await import("@shared/lib/dialects/index.ts");
  const data = getDialectData(dialect as never);
  const off = (data.disabledFeatures?.alter ?? {}) as Record<string, boolean | undefined>;
  const disabled = data.disabledFeatures ?? {};
  const indexesOk = !off.everything && !off.indexes && !disabled.indexes;
  const relationsOk = !off.everything && !disabled.relations;
  return {
    addIndex: indexesOk,
    dropIndex: indexesOk,
    indexDesc: !disabled.index?.desc,
    addRelation: relationsOk && !off.addConstraint,
    dropRelation: relationsOk && !off.dropConstraint,
    constraintActions: [...((data as { constraintActions?: string[] }).constraintActions ?? [])],
    relationSchemas: dialect === "postgresql" || dialect === "sqlserver",
    renameColumn: !off.everything && !off.renameColumn,
    alterColumn: !off.everything && !off.alterColumn,
    addColumn: !off.everything && !off.addColumn,
    dropColumn: !off.everything && !off.dropColumn,
    defaultColumnType: data.defaultColumnType || "VARCHAR(255)",
  };
}

/** Beekeeper's `AlterTableSpec` for `request`: each edit one `SchemaItemChange` per changed field. */
function toAlterSpec(request: AlterTableRequest) {
  const alterations: { changeType: string; columnName: string; newValue: string | boolean | null }[] = [];
  for (const edit of request.edits) {
    if (edit.name !== undefined) alterations.push({ changeType: "columnName", columnName: edit.column, newValue: edit.name });
    if (edit.dataType !== undefined) alterations.push({ changeType: "dataType", columnName: edit.column, newValue: edit.dataType });
    if (edit.nullable !== undefined) alterations.push({ changeType: "nullable", columnName: edit.column, newValue: edit.nullable });
    if (edit.defaultValue !== undefined) alterations.push({ changeType: "defaultValue", columnName: edit.column, newValue: edit.defaultValue });
  }
  return {
    table: request.table,
    schema: request.schema ?? undefined,
    alterations,
    adds: request.adds.map((a) => ({ columnName: a.name, dataType: a.dataType, nullable: a.nullable, defaultValue: a.defaultValue })),
    drops: request.drops,
    reorder: null,
  };
}

/** Beekeeper's `IndexAlterations` for `request`: each column ascending unless `desc`, and with no order at all where the dialect has no descending columns. */
function toIndexSpec(request: AlterIndexRequest, desc: boolean) {
  return {
    table: request.table,
    schema: request.schema ?? undefined,
    additions: request.adds.map((a) => ({
      name: a.name || undefined,
      unique: a.unique,
      columns: a.columns.map((c) => (desc ? { name: c.name, order: c.desc ? "DESC" : "ASC" } : { name: c.name })),
    })),
    drops: request.drops.map((name) => ({ name })),
  };
}

/** Beekeeper's `RelationAlterations` for `request`. */
function toRelationSpec(request: AlterRelationRequest) {
  return {
    table: request.table,
    schema: request.schema ?? undefined,
    additions: request.adds.map((a) => ({
      constraintName: a.name || undefined,
      fromColumn: a.column,
      toSchema: a.fkSchema ?? undefined,
      toTable: a.fkTable,
      toColumn: a.fkColumn,
      onUpdate: a.onUpdate,
      onDelete: a.onDelete,
    })),
    drops: request.drops,
  };
}

/**
 * `DbSession.describeTable`. SQLite's `getTableProperties` reports the row
 * count as `size`, so a size in bytes is only taken from other drivers.
 */
async function describeTable(
  client: SchemaClient,
  dialect: string,
  reportsSize: boolean,
  table: string,
  schema: string | null,
  kind: TableInfo["kind"],
): Promise<TableStructure> {
  const s = schema ?? undefined;
  const [columns, primaryKeys] = await Promise.all([client.listTableColumns(table, s), client.getPrimaryKeys(table, s)]);
  const pkNames = new Set(primaryKeys.map((pk) => pk.columnName));
  const structureColumns: StructureColumn[] = columns.map((c) => ({
    name: toCell(c.columnName) as string,
    dataType: toCell(c.dataType) as string,
    nullable: Boolean(toCell(c.nullable)),
    defaultValue: optionalText(c.defaultValue),
    extra: optionalText(c.extra),
    comment: optionalText(c.comment),
    primaryKey: pkNames.has(c.columnName),
  }));
  if (kind === "view") {
    return { columns: structureColumns, indexes: [], relations: [], triggers: [], rowCount: null, sizeBytes: null };
  }
  const [properties, rowCount] = await Promise.all([client.getTableProperties(table, s), client.getTableLength(table, s)]);
  return {
    columns: structureColumns,
    indexes: (properties?.indexes ?? []).map((i) => ({
      name: String(toCell(i.name)),
      unique: Boolean(i.unique),
      primary: Boolean(i.primary),
      columns: i.columns.map((c) => `${c.name}${c.order === "DESC" ? " DESC" : ""}`).join(", "),
    })),
    relations: (properties?.relations ?? []).map((r) => ({
      name: optionalText(r.constraintName) ?? "",
      column: joinColumns(r.fromColumn),
      fkSchema: optionalText(r.toSchema),
      fkTable: r.toTable,
      fkColumn: joinColumns(r.toColumn),
      onUpdate: optionalText(r.onUpdate),
      onDelete: optionalText(r.onDelete),
    })),
    triggers: (properties?.triggers ?? []).map((t) => ({
      name: String(toCell(t.name ?? "")),
      timing: optionalText(t.timing),
      manipulation: optionalText(t.manipulation),
      action: optionalText(t.action),
      condition: optionalText(t.condition),
      sql: optionalText(t.sql),
    })),
    rowCount: Number(rowCount),
    sizeBytes: reportsSize && typeof properties?.size === "number" ? properties.size : null,
    alter: await alterSupport(dialect),
  };
}

/**
 * The row count `filters` matches, against the whole table (not just the
 * loaded page) -- `BasicDatabaseClient.getFilteredDataCount`, which wants a
 * single literal-valued `WHERE`-clause body, not the parameterised
 * `?`-placeholder form `client.selectTop` builds internally for the page
 * query itself. A raw-mode string is already that body; a builder-mode
 * clause list is turned into one the same way Beekeeper's own
 * `TableLength.vue` does -- each clause's own literal fragment
 * (`getQueryForFilter`) joined by its `op` (`joinFilters`). `undefined`
 * (an empty filter, or the count call itself failing) leaves the caller to
 * fall back to the table's plain, unfiltered length.
 */
async function filteredRowCount(
  client: SchemaClient,
  table: string,
  schema: string | undefined,
  filters: string | FilterClause[],
): Promise<number | undefined> {
  let filterString: string;
  if (typeof filters === "string") {
    filterString = filters;
  } else if (filters.length === 0) {
    return undefined;
  } else {
    const { joinFilters } = await filterUtils();
    const fragments = await Promise.all(filters.map((f) => client.getQueryForFilter(f)));
    filterString = joinFilters(fragments, filters);
  }
  if (!filterString.trim()) return undefined;
  const count = await client.getFilteredDataCount(table, schema ?? null, filterString);
  return count === "" ? undefined : Number(count);
}

async function selectTop(
  client: SchemaClient,
  table: string,
  options: SelectTopOptions,
): Promise<QueryResult & { totalRows?: number }> {
  const orderBy = (options.orderBy ?? []).map((o) => ({ field: o.column, dir: o.direction }));
  const schema = options.schema ?? undefined;
  // Drops an incomplete filter row (no value yet, bar a null-check
  // operator) and splits an `in`/`not in` value into its list, the same
  // normalisation the real Beekeeper UI runs before a filter ever reaches
  // a driver. A blank raw string becomes `[]` (no filter) rather than
  // passing through: `buildSelectTopQuery` treats *any* string filter,
  // blank or not, as a literal `WHERE` body (`WHERE ${filters}`), so an
  // empty string would build a dangling `WHERE` with nothing after it.
  const filters: string | FilterClause[] =
    typeof options.filters === "string"
      ? options.filters.trim()
        ? options.filters
        : []
      : (await filterUtils()).normalizeFilters(options.filters ?? []);
  const [page, totalRows] = await Promise.all([
    client.selectTop(table, options.offset, options.limit, orderBy, filters, schema),
    filteredRowCount(client, table, schema, filters).then((count) => count ?? client.getTableLength(table, schema)),
  ]);
  const columns = page.fields.map((f) => f.name);
  const rows = page.result.map((row) => columns.map((c) => toCell(row[c])));
  // Postgres' `COUNT(*)` is a bigint, which the driver renders as a string;
  // row counts stay well inside `Number`'s safe range, so this keeps the
  // field a plain `number` as the interface promises.
  return { columns, rows, rowCount: rows.length, totalRows: Number(totalRows) };
}

/**
 * `ExportRequest.filters` normalised the way `selectTop` does it: a blank raw
 * string or an empty clause list means the whole table.
 */
async function exportFilters(filters: ExportRequest["filters"]): Promise<string | FilterClause[]> {
  if (typeof filters === "string") return filters.trim() ? filters : [];
  return (await filterUtils()).normalizeFilters(filters ?? []);
}

/** The constructor every Beekeeper exporter (`@/lib/export`) shares. */
type ExporterClass = new (
  filePath: string,
  connection: unknown,
  table: { name: string; schema?: string; entityType: "table" },
  query: string,
  queryName: string,
  filters: string | FilterClause[],
  options: { chunkSize: number; deleteOnAbort: boolean },
  outputOptions: unknown,
  managerNotify: boolean,
) => {
  status: string;
  error: Error | null;
  countExported: number;
  onProgress(cb: (p: { totalRecords: number; countExported: number }) => void): void;
  exportToFile(): Promise<void>;
  abort(): void;
};

/**
 * Runs one of Beekeeper's own exporters (`@/lib/export`, the GPL code its
 * Export dialog uses): it streams the table through
 * `selectTopStream` in `chunkSize` rows and writes each chunk to the file.
 * The exporter never throws; it records an error on itself, and deletes the
 * file on an abort or error when `deleteOnAbort` is set.
 */
function exportTable(client: unknown, request: ExportRequest, onProgress?: (progress: ExportProgress) => void): ExportJob {
  let aborted = false;
  let exporter: InstanceType<ExporterClass> | null = null;
  const run = async (): Promise<ExportOutcome> => {
    const formats: Record<ExportRequest["format"], ExporterClass> = await import("@/lib/export/index.ts").then((m) => ({
      csv: m.CsvExporter,
      json: m.JsonExporter,
      jsonl: m.JsonLineExporter,
      sql: m.SqlExporter,
    }));
    const filters = await exportFilters(request.filters);
    const table = { name: request.table, schema: request.schema ?? undefined, entityType: "table" as const };
    const options = { chunkSize: request.chunkSize, deleteOnAbort: request.deleteOnAbort };
    const Exporter = formats[request.format];
    // JSON Lines has no output options, so its constructor takes one argument fewer.
    exporter =
      request.format === "jsonl"
        ? new (Exporter as unknown as new (...args: unknown[]) => InstanceType<ExporterClass>)(request.filePath, client, table, "", "", filters, options, false)
        : new Exporter(request.filePath, client, table, "", "", filters, options, request.outputOptions, false);
    exporter.onProgress((p) => onProgress?.({ exported: p.countExported, total: p.totalRecords >= 0 ? p.totalRecords : null }));
    if (aborted) exporter.abort();
    await exporter.exportToFile();
    const exported = exporter.countExported;
    if (exporter.status === "completed") return { status: "completed", exported };
    if (exporter.status === "aborted") return { status: "aborted", exported };
    return { status: "error", exported, error: exporter.error?.message ?? "Export failed" };
  };
  return {
    done: run().catch((err: Error) => ({ status: "error" as const, exported: 0, error: err.message })),
    abort: () => {
      aborted = true;
      exporter?.abort();
    },
  };
}

/** The client's `DatabaseElement` value for a table or view: the enum's own string values (`'TABLE'`, `'VIEW'`), so no import of it is needed. */
/** The driver's defaults for a new table: Beekeeper's `BasicTable` template (an `id` and `created_at`), and what the dialect lets a column have. */
async function newTableDefaults(client: any, dialect: string): Promise<NewTableDefaults> {
  const { getDialectData } = await import("@shared/lib/dialects/index.ts");
  const { BasicTable } = await import("@/lib/data/table_templates.ts");
  const data = getDialectData(dialect as never);
  const off = data.disabledFeatures ?? {};
  const template = BasicTable.toSchema(dialect as never);
  return {
    allowed: !off.createTable,
    name: template.name,
    defaultSchema: (await client.defaultSchema?.()) ?? null,
    columns: template.columns.map((c: any) => ({
      name: c.columnName,
      dataType: c.dataType,
      nullable: !!c.nullable,
      defaultValue: c.defaultValue ?? null,
      primaryKey: !!c.primaryKey,
      comment: c.comment ?? null,
    })),
    defaultColumnType: data.defaultColumnType || "varchar(255)",
    nullable: !off.nullable,
    defaultValue: !off.defaultValue,
    comments: !off.comments,
  };
}

/** Beekeeper's own `CREATE TABLE` for `request`: the builder's `Schema` goes through `SqlGenerator`, as its table builder's does through the `generator/build` handler. */
async function createTableSql(dialect: string, dbName: string, request: CreateTableRequest): Promise<string> {
  const { SqlGenerator } = await import("@shared/lib/sql/SqlGenerator.ts");
  const generator = new SqlGenerator(dialect as never, { dbConfig: {}, dbName });
  return generator.buildSql({
    name: request.name,
    schema: request.schema ?? undefined,
    columns: request.columns.map((c) => ({
      columnName: c.name,
      dataType: c.dataType,
      nullable: c.nullable,
      defaultValue: c.defaultValue ?? undefined,
      primaryKey: c.primaryKey,
      comment: c.comment ?? undefined,
    })),
  } as never);
}

function elementType(kind: TableInfo["kind"]): any {
  return kind === "view" ? "VIEW" : "TABLE";
}

function createLocalDbService(): DbService {
  return {
    async connect(spec: ConnectionSpec): Promise<DbSession> {
      const client =
        spec.client === "sqlite" ? await makeSqliteClient(spec.path) : spec.client === "mysql" ? await makeMysqlClient(spec) : await makePostgresClient(spec);
      await client.connect();
      const dbName = spec.client === "sqlite" ? "main" : spec.database;
      return {
        async query(sql: string) {
          const results: DriverResult[] = await client.executeQuery(sql);
          return results.map(toQueryResult);
        },
        listTables: () => listTables(client),
        listColumns: (table: string, schema?: string | null) => listColumns(client, table, schema),
        describeTable: (table: string, schema: string | null, kind: TableInfo["kind"]) =>
          describeTable(client, spec.client, spec.client !== "sqlite", table, schema, kind),
        alterTableSql: (request: AlterTableRequest) => client.alterTableSql(toAlterSpec(request)),
        alterTable: async (request: AlterTableRequest) => {
          await client.alterTable(toAlterSpec(request));
        },
        selectTopSql: async (table: string, schema: string | null, columns: string[]) =>
          client.selectTopSql(table, 0, 100, [], [], schema ?? undefined, columns.length > 0 ? columns : ["*"]),
        newTableDefaults: () => newTableDefaults(client, spec.client),
        createTableSql: (request: CreateTableRequest) => createTableSql(spec.client, dbName, request),
        createTable: async (request: CreateTableRequest) => {
          await client.executeQuery(await createTableSql(spec.client, dbName, request));
        },
        alterIndexSql: async (request: AlterIndexRequest) => (await client.alterIndexSql(toIndexSpec(request, (await alterSupport(spec.client)).indexDesc))) ?? "",
        alterIndex: async (request: AlterIndexRequest) => {
          await client.alterIndex(toIndexSpec(request, (await alterSupport(spec.client)).indexDesc));
        },
        alterRelationSql: async (request: AlterRelationRequest) => (await client.alterRelationSql(toRelationSpec(request))) ?? "",
        alterRelation: async (request: AlterRelationRequest) => {
          await client.alterRelation(toRelationSpec(request));
        },
        selectTop: (table: string, options: SelectTopOptions) => selectTop(client, table, options),
        // The client's own `applyChanges` runs every insert, update and
        // delete inside one BEGIN/COMMIT and rolls back on the first error.
        applyChanges: async (changes: TableChanges) => {
          await client.applyChanges(changes);
        },
        exportTable: (request: ExportRequest, onProgress?: (progress: ExportProgress) => void) => exportTable(client, request, onProgress),
        async createScript(name: string, schema: string | null, kind: TableInfo["kind"]) {
          const script: string | string[] =
            kind === "view" ? await client.getViewCreateScript(name, schema ?? undefined) : await client.getTableCreateScript(name, schema ?? undefined);
          return Array.isArray(script) ? String(script[0] ?? "") : String(script ?? "");
        },
        async renameElement(name: string, newName: string, schema: string | null, kind: TableInfo["kind"]) {
          await client.setElementName(name, newName, elementType(kind), schema ?? undefined);
        },
        async dropElement(name: string, schema: string | null, kind: TableInfo["kind"]) {
          await client.dropElement(name, elementType(kind), schema ?? undefined);
        },
        async truncateTable(name: string, schema: string | null) {
          await client.truncateElement(name, elementType("table"), schema ?? undefined);
        },
        async duplicateTable(name: string, newName: string, schema: string | null) {
          await client.duplicateTable(name, newName, schema ?? undefined);
        },
        close: () => client.disconnect(),
      };
    },
  };
}

module.exports = { createLocalDbService };
