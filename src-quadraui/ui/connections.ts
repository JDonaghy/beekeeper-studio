// The connection screen: a left column of saved and recent connections
// next to a right side of a driver-tile grid (an `IconGrid`, Beekeeper's
// own `ConnectionTypePickerModal` inlined rather than opened as a modal --
// this fork's shell has no modal host) over a `Form` for the chosen
// driver. Shown instead of the workspace until a connection succeeds
// (main.ts's `screen`).

import type { ConnectionSummary } from "../services/connection-store.ts";
import { connectionTypeIcon } from "./icons.ts";

const { Button, Column, Form, IconGrid, List, NumberField, PasswordField, Row, Text, TextInputField, ToggleField } = require("@quadraui/node/app");
const { cell } = require("./util.ts");

/** Drivers the form actually switches between -- the same set `db.ts`'s `ConnectionSpec` supports. `ALL_DRIVER_TILES` below lists every driver the grid shows; a value missing from here is one of the tiles greyed out instead of enabled. */
export const DRIVERS = ["sqlite", "postgresql"] as const;
export type Driver = (typeof DRIVERS)[number];

/**
 * Every driver tile the grid shows, in `apps/studio/src/lib/db/types.ts`'s
 * own `ConnectionTypes` order -- so the layout matches Beekeeper's
 * connection-type picker even though most of these aren't connectable yet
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
  /** Connections used successfully this session, most recent first -- main.ts's `recentConnections`. Empty on a first run, same as `connections`. */
  recent: ConnectionSummary[];
  form: ConnectionFormState;
  status: string;
  onSelect: (idx: number) => void;
  /** A click on a `recent` row -- re-loads it into the form the same way `onSelect` does for a saved row, if it's still in `connections`. */
  onSelectRecent: (idx: number) => void;
  onFieldChange: (patch: Partial<ConnectionFormState>) => void;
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

function renderConnectionsScreen(options: ConnectionsScreenOptions) {
  const driver = DRIVERS[options.form.driverIdx];

  const driverTiles = ALL_DRIVER_TILES.map((d) => ({
    id: `conn:driver-tile:${d.value}`,
    icon: connectionTypeIcon(d.value),
    label: cell(d.label),
    // Beekeeper's picker marks a licence-locked type with a star icon
    // instead of dimming it -- this fork has no licence tiers, so a
    // not-yet-supported driver is dimmed instead, same meaning ("you can
    // see it, you can't pick it yet") with the decoration this widget
    // actually has.
    decoration: isSupportedDriver(d.value) ? undefined : "Muted",
  }));
  const selectedTile = ALL_DRIVER_TILES.findIndex((d) => d.value === driver);

  const driverGrid = IconGrid(driverTiles, {
    id: "conn:driver-grid",
    selected: selectedTile,
    onSelect: (idx: number) => {
      const picked = ALL_DRIVER_TILES[idx];
      if (!picked || !isSupportedDriver(picked.value)) return;
      options.onFieldChange({ driverIdx: DRIVERS.indexOf(picked.value) });
    },
  });

  // Driver-specific fields first (Beekeeper's own per-driver form), Name
  // and Remember Password last -- the same grouping `SaveConnectionForm`
  // puts right above its own Save button, once the driver's connectable.
  const fields = [];
  if (driver === "sqlite") {
    fields.push(
      TextInputField("Path", options.form.path, {
        id: "conn:path",
        placeholder: "/path/to/database.sqlite",
        onChange: (v: string) => options.onFieldChange({ path: v }),
      }),
    );
  } else {
    fields.push(
      TextInputField("Host", options.form.host, { id: "conn:host", onChange: (v: string) => options.onFieldChange({ host: v }) }),
      NumberField("Port", Number(options.form.port) || 0, 0, 65535, {
        id: "conn:port",
        onChange: (v: number) => options.onFieldChange({ port: String(v) }),
      }),
      TextInputField("User", options.form.user, { id: "conn:user", onChange: (v: string) => options.onFieldChange({ user: v }) }),
      PasswordField("Password", options.form.password, { id: "conn:password", onChange: (v: string) => options.onFieldChange({ password: v }) }),
      TextInputField("Database", options.form.database, { id: "conn:database", onChange: (v: string) => options.onFieldChange({ database: v }) }),
      ToggleField("SSL", options.form.ssl, { id: "conn:ssl", onChange: (v: boolean) => options.onFieldChange({ ssl: v }) }),
    );
  }
  fields.push(
    TextInputField("Name", options.form.name, { id: "conn:name", onChange: (v: string) => options.onFieldChange({ name: v }) }),
    ToggleField("Remember password", options.form.rememberPassword, {
      id: "conn:rememberPassword",
      onChange: (v: boolean) => options.onFieldChange({ rememberPassword: v }),
    }),
  );

  // Beekeeper's own empty state ("Welcome to Beekeeper Studio" / "Start by
  // adding new connection") stands in for the saved list on a first run
  // with nothing saved yet -- the form/buttons on the right stay exactly
  // as they are, there's always a connection to build even with no saved
  // ones to pick from.
  const savedSection =
    options.connections.length === 0
      ? Column([
          Text("Welcome to Beekeeper Studio", { id: "connections:empty-title" }),
          // Deliberately not "No Saved Connections": every button label
          // below ("Save", "Connect", ...) is a `clickText` target too, and
          // that text's own "Save" substring would shadow the real Save
          // button for every click after this state first renders.
          Text("No connections yet", { id: "connections:empty-detail" }),
        ])
      : List(options.connections.map(connectionRow), {
          id: "connections:list",
          selected: options.selectedIndex ?? undefined,
          onSelect: (idx: number) => options.onSelect(idx),
          onActivate: (idx: number) => options.onSelect(idx),
        });

  const recentSection =
    options.recent.length === 0
      ? null
      : List(options.recent.map(connectionRow), {
          id: "connections:recent",
          title: cell("Recent"),
          onSelect: (idx: number) => options.onSelectRecent(idx),
          onActivate: (idx: number) => options.onSelectRecent(idx),
        });

  const buttons = [
    Button("New", { id: "conn:new", onClick: options.onNew }),
    Button("Save", { id: "conn:save", onClick: options.onSave }),
    Button("Remove", { id: "conn:remove", onClick: options.onRemove, disabled: options.form.id === null }),
    Button("Test", { id: "conn:test", onClick: options.onTest }),
    Button("Connect", { id: "conn:connect", onClick: options.onConnect }),
  ];
  if (driver === "sqlite") {
    buttons.splice(1, 0, Button("Browse...", { id: "conn:browse", onClick: options.onBrowse }));
  }

  const leftColumn = recentSection ? [savedSection, recentSection] : [savedSection];

  return Column([
    Row([Column(leftColumn), Column([driverGrid, Form(fields, { id: "conn:form" })])]),
    Row(buttons),
    Text(options.status, { id: "conn:status" }),
  ]);
}

module.exports = { renderConnectionsScreen, blankForm, DRIVERS, ALL_DRIVER_TILES, isSupportedDriver };
