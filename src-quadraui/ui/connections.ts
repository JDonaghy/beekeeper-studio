// The connection screen, laid out like Beekeeper's `ConnectionInterface`: a
// fixed-width left column (New Connection, the saved and recent lists) and a
// centred, fixed-width card holding the connection type, the driver's own
// fields, Test/Connect, and a Save Connection section. Shown instead of the
// workspace until a connection succeeds (main.ts's `screen`).

import type { ConnectionSummary } from "../services/connection-store.ts";
import { connectionTypeIcon } from "./icons.ts";

const { Button, Checkbox, Column, Form, List, NumberField, PasswordField, Row, Select, Text, TextDisplay, TextField, TextInputField, ToggleField } = require("@quadraui/node/app");
const { cell, HEADING_PT } = require("./util.ts");

/** Drivers the form actually switches between -- the same set `db.ts`'s `ConnectionSpec` supports. `ALL_DRIVER_TILES` below lists every driver the dropdown shows; picking one missing from here is refused. */
export const DRIVERS = ["sqlite", "postgresql", "mysql"] as const;
export type Driver = (typeof DRIVERS)[number];

/** The port a driver listens on unless told otherwise; SQLite has none. */
export const DEFAULT_PORTS: Record<Driver, number | null> = { sqlite: null, postgresql: 5432, mysql: 3306 };

/**
 * Every driver the Connection Type dropdown lists, in
 * `apps/studio/src/lib/db/types.ts`'s own `ConnectionTypes` order, so the
 * list matches Beekeeper's even though most of these aren't connectable yet
 * (`DRIVERS` above is the subset `DbService` supports; `isSupportedDriver`
 * tells the two apart).
 */
export const ALL_DRIVER_TILES: { value: string; label: string }[] = [
  { value: "mysql", label: "MySQL" },
  { value: "tidb", label: "TiDB" },
  { value: "starrocks", label: "StarRocks" },
  { value: "mariadb", label: "MariaDB" },
  { value: "postgresql", label: "Postgres" },
  { value: "sqlite", label: "SQLite" },
  { value: "libsql", label: "LibSQL" },
  { value: "sqlserver", label: "SQL Server" },
  { value: "redshift", label: "Amazon Redshift" },
  { value: "cockroachdb", label: "CockroachDB" },
  { value: "greengage", label: "GreengageDB" },
  { value: "oracle", label: "Oracle" },
  { value: "cassandra", label: "Cassandra" },
  { value: "scylladb", label: "ScyllaDB" },
  { value: "bigquery", label: "BigQuery" },
  { value: "firebird", label: "Firebird" },
  { value: "duckdb", label: "DuckDB" },
  { value: "clickhouse", label: "ClickHouse" },
  { value: "mongodb", label: "MongoDB" },
  { value: "sqlanywhere", label: "SqlAnywhere" },
  { value: "trino", label: "Trino" },
  { value: "surrealdb", label: "SurrealDB" },
  { value: "redis", label: "Redis" },
  { value: "bedrock", label: "Bedrock" },
  { value: "dynamodb", label: "DynamoDB" },
  { value: "snowflake", label: "Snowflake" },
];

export function isSupportedDriver(value: string): value is Driver {
  return (DRIVERS as readonly string[]).includes(value);
}

/** The form's own state -- every field for every driver at once (the unused ones for the current driver are simply not read). Port/ssl/etc. as plain strings/the form's own types, converted to `ConnectionInput`'s shape only when saving/connecting/testing. */
export interface ConnectionFormState {
  id: number | null;
  name: string;
  driverIdx: number;
  path: string;
  host: string;
  port: string;
  user: string;
  password: string;
  database: string;
  ssl: boolean;
  rememberPassword: boolean;
}

export function blankForm(): ConnectionFormState {
  return {
    id: null,
    name: "",
    driverIdx: 0,
    path: "",
    host: "localhost",
    port: "5432",
    user: "",
    password: "",
    database: "",
    ssl: false,
    rememberPassword: true,
  };
}

interface ConnectionsScreenOptions {
  connections: ConnectionSummary[];
  selectedIndex: number | null;
  /** The sidebar Filter's text; the saved list shows only names containing it, case-insensitively. */
  filter: string;
  onFilterChange: (value: string) => void;
  /** Rendering on a cell grid (TUI): the sidebar narrows and the card fills the rest instead of sitting centred at a fixed width. */
  compact: boolean;
  /** Connections used successfully this session, most recent first -- main.ts's `recentConnections`. Empty on a first run, same as `connections`. */
  recent: ConnectionSummary[];
  form: ConnectionFormState;
  status: string;
  onSelect: (idx: number) => void;
  /** A click on a `recent` row -- re-loads it into the form the same way `onSelect` does for a saved row, if it's still in `connections`. */
  onSelectRecent: (idx: number) => void;
  onFieldChange: (patch: Partial<ConnectionFormState>) => void;
  /** A pick in the Connection Type dropdown, by driver value; an unsupported driver is the caller's to refuse. */
  onDriverChange: (driver: string) => void;
  onBrowse: () => void;
  onNew: () => void;
  onSave: () => void;
  onRemove: () => void;
  onConnect: () => void;
  onTest: () => void;
}

/** One `List` row for a saved or recent connection -- same shape either way. */
function connectionRow(c: ConnectionSummary) {
  return { text: cell(c.name), detail: cell(c.driver), icon: connectionTypeIcon(c.driver) };
}

/**
 * Every size on this screen, in portable pixels. On a terminal (a cell grid
 * of 8x16 px cells) each height is a whole number of rows: a row that is a
 * fraction of a cell rounds unpredictably, and a button whose box is taller
 * than its painted pill can be clicked off its paint.
 */
interface Metrics {
  sidebarWidth: number;
  /** The card's width: a fixed width centred in the space on the right, or `"1fr"` to fill it. */
  cardWidth: number | "1fr";
  cardPaddingX: number;
  button: number;
  field: number;
  label: number;
  heading: number;
  /** Point sizes for the card title, the Save Connection heading and the sidebar's section labels; unset on a terminal, which has one font size. */
  titleFont?: number;
  subheadingFont?: number;
  sectionFont?: number;
  formField: number;
  /** Vertical gaps, smallest to largest. */
  gapS: number;
  gapM: number;
  gapL: number;
}

const DESKTOP: Metrics = {
  sidebarWidth: 320,
  cardWidth: 530,
  cardPaddingX: 20,
  button: 26,
  field: 30,
  label: 22,
  heading: 28,
  titleFont: HEADING_PT.title,
  subheadingFont: HEADING_PT.subheading,
  sectionFont: HEADING_PT.section,
  formField: 52,
  gapS: 6,
  gapM: 10,
  gapL: 16,
};

const TERMINAL: Metrics = {
  sidebarWidth: 200,
  cardWidth: "1fr",
  cardPaddingX: 8,
  button: 16,
  field: 16,
  label: 16,
  heading: 16,
  formField: 32,
  gapS: 0,
  gapM: 16,
  gapL: 16,
};

const spacer = () => Text("", { size: "1fr" });

/** `SAVED 1`-style section header: bold caps title and its count. */
function sectionHeader(m: Metrics, title: string, count: number) {
  return TextDisplay([{ spans: [{ text: title, bold: true }, { text: `  ${count}` }] }], { size: m.label, style: fontSize(m.sectionFont) });
}

/**
 * A button sized to its label: 8 px per character (one TUI cell) plus
 * padding, as tall as its row. A fixed width, and no `height`/`valign`,
 * because the testing harness can't see through either: a button sized
 * `"content"` or placed with `valign` paints but is missing from
 * `harness.widgets()`.
 */
function button(label: string, id: string, onClick: () => void, extra: Record<string, unknown> = {}) {
  return Button(label, { id, onClick, size: label.length * 8 + 32, ...extra });
}

/** The left column: New Connection, a filter, and the saved and recent lists, as in `ConnectionSidebar.vue`. */
function renderSidebar(options: ConnectionsScreenOptions, m: Metrics) {
  const needle = options.filter.trim().toLowerCase();
  const shown = options.connections
    .map((c, idx) => ({ c, idx }))
    .filter(({ c }) => !needle || c.name.toLowerCase().includes(needle));
  const selectedRow = shown.findIndex(({ idx }) => idx === options.selectedIndex);
  const saved =
    shown.length === 0
      ? Text("No saved connections", { id: "connections:empty-detail", size: m.label })
      : List(shown.map(({ c }) => connectionRow(c)), {
          id: "connections:list",
          bordered: false,
          // The row open in the card stays highlighted whether or not the
          // list has keyboard focus, as Beekeeper's sidebar does.
          hasFocus: selectedRow !== -1,
          selected: selectedRow === -1 ? undefined : selectedRow,
          onSelect: (row: number) => options.onSelect(shown[row].idx),
          onActivate: (row: number) => options.onSelect(shown[row].idx),
        });
  const recent =
    options.recent.length === 0
      ? spacer()
      : List(options.recent.map(connectionRow), {
          id: "connections:recent",
          bordered: false,
          onSelect: (idx: number) => options.onSelectRecent(idx),
          onActivate: (idx: number) => options.onSelectRecent(idx),
        });
  return Column(
    [
      Button("+ New Connection", { id: "conn:new", onClick: options.onNew, variant: "Secondary", size: m.button }),
      Text("", { size: m.gapS }),
      TextField(options.filter, {
        id: "connections:filter",
        placeholder: "Filter",
        size: m.field,
        onChange: (v: string) => options.onFilterChange(v),
      }),
      Text("", { size: m.gapM }),
      sectionHeader(m, "SAVED", options.connections.length),
      Column([saved], { size: "1fr" }),
      sectionHeader(m, "RECENT", options.recent.length),
      Column([recent], { size: "1fr" }),
    ],
    { size: m.sidebarWidth, padding: options.compact ? undefined : { x: 8, y: 8 } },
  );
}

/**
 * One card row and the height it takes. Every row's height is explicit, and
 * the card's own height is their sum: a `Column` sized `"content"` measures
 * its children's natural heights rather than their declared `size`, which
 * comes out short and clips the last row.
 */
type CardRow = [node: unknown, height: number];

const label = (m: Metrics, text: string): CardRow => [Text(text, { size: m.label, valign: "Center" }), m.label];
/** A `style` that sets only the point size, or none when there is no size to set. */
const fontSize = (pt: number | undefined) => (pt === undefined ? undefined : { font_size: pt });

const heading = (m: Metrics, text: string, pt: number | undefined): CardRow => [
  TextDisplay([{ spans: [{ text, bold: true }] }], { size: m.heading, valign: "Center", style: fontSize(pt) }),
  m.heading,
];
const gap = (height: number): CardRow => [Text("", { size: height }), height];

/** The driver-specific connection fields: a database file for SQLite, a server login otherwise. */
function driverFieldRows(options: ConnectionsScreenOptions, m: Metrics, driver: Driver): CardRow[] {
  if (driver === "sqlite") {
    return [
      label(m, "Database File"),
      [
        Row(
          [
            TextField(options.form.path, {
              id: "conn:path",
              size: "1fr",
              placeholder: "No file selected",
              onChange: (v: string) => options.onFieldChange({ path: v }),
            }),
            button("Choose File", "conn:browse", options.onBrowse, { variant: "Secondary" }),
          ],
          { size: m.field },
        ),
        m.field,
      ],
      gap(m.gapM),
    ];
  }
  const fields = [
    TextInputField("Host", options.form.host, { id: "conn:host", onChange: (v: string) => options.onFieldChange({ host: v }) }),
    NumberField("Port", Number(options.form.port) || 0, 0, 65535, {
      id: "conn:port",
      onChange: (v: number) => options.onFieldChange({ port: String(v) }),
    }),
    TextInputField("User", options.form.user, { id: "conn:user", onChange: (v: string) => options.onFieldChange({ user: v }) }),
    PasswordField("Password", options.form.password, { id: "conn:password", onChange: (v: string) => options.onFieldChange({ password: v }) }),
    TextInputField("Default Database", options.form.database, {
      id: "conn:database",
      onChange: (v: string) => options.onFieldChange({ database: v }),
    }),
    ToggleField("Enable SSL", options.form.ssl, { id: "conn:ssl", onChange: (v: boolean) => options.onFieldChange({ ssl: v }) }),
  ];
  const height = fields.length * m.formField;
  return [[Form(fields, { id: "conn:form", labelPosition: "Top", size: height }), height], gap(m.gapM)];
}

/** The card: the connection itself, then the Save Connection section, as in `ConnectionInterface.vue`. Returns the card and its height. */
function renderCard(options: ConnectionsScreenOptions, m: Metrics): CardRow {
  const driver = DRIVERS[options.form.driverIdx];
  const driverChoice = ALL_DRIVER_TILES.findIndex((d) => d.value === driver);
  const title = options.form.id === null ? "New Connection" : options.form.name || "Connection";

  const saveRow = [
    Checkbox(options.form.rememberPassword, {
      id: "conn:rememberPassword",
      size: 24,
      onChange: (v: boolean) => options.onFieldChange({ rememberPassword: v }),
    }),
    Text("Save Passwords", { size: "1fr", valign: "Center" }),
  ];
  if (options.form.id !== null) saveRow.push(button("Remove", "conn:remove", options.onRemove, { variant: "Ghost" }));
  saveRow.push(button("Save", "conn:save", options.onSave, { variant: "Secondary" }));

  const rows: CardRow[] = [
    gap(m.gapL),
    heading(m, title, m.titleFont),
    gap(m.gapS),
    label(m, "Connection Type"),
    [
      Select(
        ALL_DRIVER_TILES.map((d) => d.label),
        {
          id: "conn:driver",
          selectedIdx: driverChoice,
          size: m.field,
          onChange: (idx: number) => options.onDriverChange(ALL_DRIVER_TILES[idx]?.value ?? ""),
        },
      ),
      m.field,
    ],
    gap(m.gapS),
    ...driverFieldRows(options, m, driver),
    [
      Row(
        [spacer(), button("Test", "conn:test", options.onTest, { variant: "Secondary" }), button("Connect", "conn:connect", options.onConnect, { variant: "Primary" })],
        { size: m.button, gap: 8 },
      ),
      m.button,
    ],
    gap(m.gapL),
    heading(m, "Save Connection", m.subheadingFont),
    [
      TextField(options.form.name, {
        id: "conn:name",
        size: m.field,
        placeholder: "Connection Name",
        onChange: (v: string) => options.onFieldChange({ name: v }),
      }),
      m.field,
    ],
    gap(m.gapS),
    [Row(saveRow, { size: m.button, gap: 8 }), m.button],
    gap(m.gapL),
  ];
  const height = rows.reduce((sum, [, h]) => sum + h, 0);
  return [Column(rows.map(([node]) => node), { size: m.cardWidth, padding: { x: m.cardPaddingX } }), height];
}

function renderConnectionsScreen(options: ConnectionsScreenOptions) {
  const m = options.compact ? TERMINAL : DESKTOP;
  const [card, cardHeight] = renderCard(options, m);
  const right =
    m.cardWidth === "1fr"
      ? Column([card], { size: "1fr" })
      : Column([spacer(), Row([spacer(), card, spacer()], { size: cardHeight }), spacer()], { size: "1fr" });
  return Column([Row([renderSidebar(options, m), right]), Text(options.status, { id: "conn:status", padding: options.compact ? undefined : { x: 8 } })]);
}

module.exports = { renderConnectionsScreen, blankForm, DEFAULT_PORTS, DRIVERS, ALL_DRIVER_TILES, isSupportedDriver };
