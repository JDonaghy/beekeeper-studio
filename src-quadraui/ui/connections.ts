// The connection screen: a `List` of saved connections next to a `Form`
// for the selected (or new) one, whose fields change with the chosen
// driver. Shown instead of the workspace until a connection succeeds
// (main.ts's `screen`).

import type { ConnectionSummary } from "../services/connection-store.ts";
import { connectionTypeIcon } from "./icons.ts";

const { Button, Column, DropdownField, Form, List, NumberField, PasswordField, Row, Text, TextInputField, ToggleField } = require("@quadraui/node/app");
const { cell } = require("./util.ts");

/** Drivers the form switches between -- same set `db.ts`'s `ConnectionSpec` supports, same order the `Driver` dropdown lists them in. */
export const DRIVERS = ["sqlite", "postgresql"] as const;
export type Driver = (typeof DRIVERS)[number];
const DRIVER_LABELS = ["SQLite", "PostgreSQL"].map((label) => cell(label));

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
  form: ConnectionFormState;
  status: string;
  onSelect: (idx: number) => void;
  onFieldChange: (patch: Partial<ConnectionFormState>) => void;
  onBrowse: () => void;
  onNew: () => void;
  onSave: () => void;
  onRemove: () => void;
  onConnect: () => void;
  onTest: () => void;
}

function renderConnectionsScreen(options: ConnectionsScreenOptions) {
  const driver = DRIVERS[options.form.driverIdx];

  const fields = [
    TextInputField("Name", options.form.name, { id: "conn:name", onChange: (v: string) => options.onFieldChange({ name: v }) }),
    DropdownField("Driver", DRIVER_LABELS, options.form.driverIdx, {
      id: "conn:driver",
      onChange: (idx: number) => options.onFieldChange({ driverIdx: idx }),
    }),
  ];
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
      ToggleField("Remember password", options.form.rememberPassword, {
        id: "conn:rememberPassword",
        onChange: (v: boolean) => options.onFieldChange({ rememberPassword: v }),
      }),
    );
  }

  const list = List(
    options.connections.map((c) => ({ text: cell(c.name), detail: cell(c.driver), icon: connectionTypeIcon(c.driver) })),
    {
      id: "connections:list",
      selected: options.selectedIndex ?? undefined,
      onSelect: (idx: number) => options.onSelect(idx),
      onActivate: (idx: number) => options.onSelect(idx),
    },
  );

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

  return Column([
    Row([list, Form(fields, { id: "conn:form" })]),
    Row(buttons),
    Text(options.status, { id: "conn:status" }),
  ]);
}

module.exports = { renderConnectionsScreen, blankForm, DRIVERS };
