// Maps the icons Beekeeper's main screens use (connection types, schema
// objects, tab kinds, toolbar actions) onto quadraui's bundled codicons,
// each paired with a short text fallback for the TUI backend (`cellColors`/
// `backendCaps().color_depth` tells a caller it's on one, same as every
// other TUI-vs-pixel split in this fork).
//
// quadraui names a curated subset of vscode's codicon set, not the full
// ~500-name library -- an unnamed `codicon` fails the whole render
// (`InvalidDescriptorError`/`DecodeFailedError` naming `codicon_names::NAMES`,
// per `@quadraui/node`'s own `AGENTS.md`). Every name below was verified
// against the real headless backend (render a `Button` with that `icon`
// and see whether it throws) rather than assumed from vscode's docs --
// quite a few familiar ones (`key`, `calendar`, `add`, `pin`, `lock`,
// `star`, `server`) have no name, which is why e.g. a primary-key column
// and a plain column share a codicon below and lean on `fallback`/`color`
// to tell them apart.
//
// The font quadraui bundles is the whole codicon set, though, and every GUI
// backend paints from it, so an icon with no name is still reachable by its
// codepoint as a `{glyph, fallback}` icon (`PIN_ICONS` below).
//
// Beekeeper has no per-vendor connection logos in its own CSS/asset set
// either (`apps/studio/src/components/connection/` renders a plain SVG
// wordmark per driver, not something codicons can stand in for) -- every
// connection type below shares the `database` codicon and is told apart
// by `fallback` alone.

/** A quadraui `Icon`: a bundled codicon by name, or a raw glyph from the bundled codicon font by codepoint. `fallback` is what a terminal paints. */
export type Icon = { codicon: string; fallback: string } | { glyph: string; fallback: string };

/** `apps/studio/src/lib/db/types.ts`'s own `DatabaseTypes` -- every connection type Beekeeper's connection screen can create, each a short fallback since there's no per-vendor codicon. */
export const CONNECTION_TYPE_ICONS: Record<string, Icon> = {
  sqlite: { codicon: "database", fallback: "SQ" },
  sqlserver: { codicon: "database", fallback: "MS" },
  redshift: { codicon: "database", fallback: "RS" },
  cockroachdb: { codicon: "database", fallback: "CR" },
  mysql: { codicon: "database", fallback: "MY" },
  postgresql: { codicon: "database", fallback: "PG" },
  mariadb: { codicon: "database", fallback: "MA" },
  cassandra: { codicon: "database", fallback: "CS" },
  scylladb: { codicon: "database", fallback: "SC" },
  oracle: { codicon: "database", fallback: "OR" },
  bigquery: { codicon: "database", fallback: "BQ" },
  firebird: { codicon: "database", fallback: "FB" },
  tidb: { codicon: "database", fallback: "TI" },
  starrocks: { codicon: "database", fallback: "SR" },
  libsql: { codicon: "database", fallback: "LS" },
  clickhouse: { codicon: "database", fallback: "CH" },
  duckdb: { codicon: "database", fallback: "DU" },
  greengage: { codicon: "database", fallback: "GG" },
  mongodb: { codicon: "database", fallback: "MG" },
  sqlanywhere: { codicon: "database", fallback: "SA" },
  surrealdb: { codicon: "database", fallback: "SU" },
  redis: { codicon: "database", fallback: "RD" },
  trino: { codicon: "database", fallback: "TR" },
  bedrock: { codicon: "database", fallback: "BR" },
  dynamodb: { codicon: "database", fallback: "DY" },
  snowflake: { codicon: "database", fallback: "SF" },
};

const DEFAULT_CONNECTION_TYPE_ICON: Icon = { codicon: "database", fallback: "DB" };

export function connectionTypeIcon(driver: string): Icon {
  return CONNECTION_TYPE_ICONS[driver] ?? DEFAULT_CONNECTION_TYPE_ICON;
}

/** `TableOrView["entityType"]` (`db/models.ts`) plus `schema`/`column`/`column-primary-key`, which aren't entity types but share this sidebar. */
export const SCHEMA_OBJECT_ICONS = {
  table: { codicon: "table", fallback: "TBL" },
  view: { codicon: "layout", fallback: "VW" },
  "materialized-view": { codicon: "layers", fallback: "MVW" },
  routine: { codicon: "gear", fallback: "RTN" },
  schema: { codicon: "folder", fallback: "DIR" },
  column: { codicon: "circle", fallback: "" },
  "column-primary-key": { codicon: "circle-filled", fallback: "PK" },
} as const satisfies Record<string, Icon>;

/** `RoutineType` (`db/models.ts`): function/window/aggregate/procedure, each distinct from the generic `routine` icon above once a routine's own kind is known. */
export const ROUTINE_TYPE_ICONS = {
  function: { codicon: "gear", fallback: "FN" },
  window: { codicon: "layout", fallback: "WIN" },
  aggregate: { codicon: "graph", fallback: "AGG" },
  procedure: { codicon: "play", fallback: "PROC" },
} as const satisfies Record<string, Icon>;

/** This fork's own tab kinds (`ui/types.ts`'s `Tab["kind"]`), plus the tab shapes Beekeeper has beyond what's wired up yet (import/export, settings, backup/restore) -- ready for when those land. */
export const TAB_ICONS = {
  query: { codicon: "file-code", fallback: "QRY" },
  table: { codicon: "table", fallback: "TBL" },
  view: { codicon: "layout", fallback: "VW" },
  "table-properties": { codicon: "gear", fallback: "PROP" },
  import: { codicon: "arrow-down", fallback: "IMP" },
  export: { codicon: "arrow-up", fallback: "EXP" },
  settings: { codicon: "gear", fallback: "SET" },
  backup: { codicon: "save", fallback: "BAK" },
  restore: { codicon: "history", fallback: "RES" },
} as const satisfies Record<string, Icon>;

/** The activity bar's own icons (`ui/shell.ts`'s `shellConfig`): `GlobalSidebar.vue`'s three nav items (Database/Saved Queries/Run History) plus the Settings item pinned to the bottom. Every codicon here is already in use elsewhere in this file, so each is already known-bundled. */
export const ACTIVITY_BAR_ICONS = {
  tables: { codicon: "database", fallback: "DB" },
  queries: { codicon: "file-code", fallback: "QRY" },
  history: { codicon: "history", fallback: "HIS" },
  settings: { codicon: "gear", fallback: "SET" },
} as const satisfies Record<string, Icon>;

/** Toolbar/menu actions across the connection screen and the workspace (`ui/menubar.ts`, `ui/connections.ts`, `ui/tabs.ts`'s own per-tab Run button). */
export const ACTION_ICONS = {
  "new-tab": { codicon: "new-file", fallback: "NEW" },
  run: { codicon: "play", fallback: "RUN" },
  quit: { codicon: "close", fallback: "QUIT" },
  save: { codicon: "save", fallback: "SAVE" },
  search: { codicon: "search", fallback: "FIND" },
  filter: { codicon: "filter", fallback: "FILT" },
  refresh: { codicon: "sync", fallback: "SYNC" },
  copy: { codicon: "clippy", fallback: "CPY" },
  delete: { codicon: "trash", fallback: "DEL" },
  connect: { codicon: "link", fallback: "CONN" },
  test: { codicon: "pass-filled", fallback: "TEST" },
  error: { codicon: "error", fallback: "ERR" },
  warning: { codicon: "warning", fallback: "WARN" },
  info: { codicon: "info", fallback: "INFO" },
} as const satisfies Record<string, Icon>;

/**
 * The sidebar's pin buttons (`ui/sidebar.ts`). `pin` and `pinned` have no
 * codicon name in quadraui, so they are glyphs from its bundled codicon font,
 * by codicon 0.0.46's codepoints: U+EB2B `pin` and U+EBA0 `pinned`.
 */
export const PIN_ICONS = {
  pin: { glyph: "\ueb2b", fallback: "\u25cb" },
  pinned: { glyph: "\ueba0", fallback: "\u25cf" },
  unpin: { codicon: "close", fallback: "\u00d7" },
} as const satisfies Record<string, Icon>;
