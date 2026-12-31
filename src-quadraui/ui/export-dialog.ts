// The Export dialog for a table: Beekeeper's `ExportModal.vue`, which
// writes a table's rows to a file through its exporters
// (`services/local-db.ts`'s `exportTable`).
//
// Fields, in Beekeeper's order and wording: File Name, Format (CSV, JSON,
// JSON Lines, SQL), Output Directory with a Choose button, and the
// "Advanced Options" the format's own form adds (CSV: Field Delimitor,
// Include Header; JSON: Pretty-print; SQL: Include Table Schema, Create
// Table Before Inserting, Preserve Column Order) plus Chunk size and
// Delete file on abort/error. Opened on a filtered table tab, it also
// offers "Export filtered view", Beekeeper's second export menu item.
// "Export multiple tables" is a paid feature in Beekeeper's free edition
// and isn't offered.

const path = require("node:path");
const { Button, Checkbox, Column, DropdownField, Form, NumberField, Row, Select, Text, TextField, TextInputField, ToggleField } = require("@quadraui/node/app");
const { cell } = require("./util.ts");

import type { ExportFormat, ExportOutputOptions, ExportRequest, FilterClause } from "../services/db.ts";

/** The formats in Beekeeper's Format list: its label and file extension. */
export const EXPORT_FORMATS: { name: string; key: ExportFormat }[] = [
  { name: "CSV", key: "csv" },
  { name: "JSON", key: "json" },
  { name: "JSON Lines", key: "jsonl" },
  { name: "SQL", key: "sql" },
];

/** What the dialog's fields hold, kept by `main.ts` while it is open. */
export interface ExportFormState {
  table: string;
  schema: string | null;
  /** The table tab's filter; `null` when the dialog was opened for the whole table. */
  filters: FilterClause[] | string | null;
  /** Whether to export only the rows `filters` matches. */
  filtered: boolean;
  fileName: string;
  directory: string;
  formatIdx: number;
  advanced: boolean;
  csvHeader: boolean;
  csvDelimiter: string;
  jsonPrettyprint: boolean;
  sqlSchema: boolean;
  sqlCreateTable: boolean;
  sqlPreserveColumnOrder: boolean;
  chunkSize: number;
  deleteOnAbort: boolean;
}

/** `yyyy-mm-dd_HHMMss`, Beekeeper's file-name timestamp. */
function stamp(now: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}_${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

/** Beekeeper's default file name: `[schema_]table_export_<timestamp>.<ext>`. */
export function defaultExportFileName(table: string, schema: string | null, format: ExportFormat, now: Date): string {
  return `${schema ? `${schema}_` : ""}${table}_export_${stamp(now)}.${format}`;
}

/** `fileName` with its extension swapped for `format`'s, as Beekeeper does when the format changes; a name without one is left alone. */
export function withFormatExtension(fileName: string, format: ExportFormat): string {
  const parts = fileName.split(".");
  if (parts.length < 2) return fileName;
  parts[parts.length - 1] = format;
  return parts.join(".");
}

/** A fresh dialog for `table`, defaulting to CSV in `directory`. */
export function newExportForm(
  table: string,
  schema: string | null,
  filters: FilterClause[] | string | null,
  directory: string,
  now: Date,
): ExportFormState {
  return {
    table,
    schema,
    filters,
    filtered: filters !== null,
    fileName: defaultExportFileName(table, schema, "csv", now),
    directory,
    formatIdx: 0,
    advanced: false,
    csvHeader: true,
    csvDelimiter: ",",
    jsonPrettyprint: false,
    sqlSchema: false,
    sqlCreateTable: false,
    sqlPreserveColumnOrder: false,
    chunkSize: 100,
    deleteOnAbort: true,
  };
}

/** Whether a filter is set: a non-empty clause list or a non-blank raw string. */
export function hasFilter(filters: FilterClause[] | string | null): boolean {
  if (filters === null) return false;
  return typeof filters === "string" ? filters.trim() !== "" : filters.length > 0;
}

/** The file the export writes, or `null` until both a directory and a name are set (Beekeeper's Run stays disabled until then). */
export function exportFilePath(state: ExportFormState): string | null {
  if (!state.directory.trim() || !state.fileName.trim()) return null;
  return path.join(state.directory.trim(), state.fileName.trim());
}

/** The `ExportRequest` the dialog describes, or `null` while it has no file path. */
export function exportRequest(state: ExportFormState): ExportRequest | null {
  const filePath = exportFilePath(state);
  if (filePath === null) return null;
  const format = EXPORT_FORMATS[state.formatIdx].key;
  const outputOptions: ExportOutputOptions =
    format === "csv"
      ? { header: state.csvHeader, delimiter: state.csvDelimiter }
      : format === "json"
        ? { prettyprint: state.jsonPrettyprint }
        : format === "sql"
          ? { schema: state.sqlSchema, createTable: state.sqlCreateTable, preserveColumnOrder: state.sqlPreserveColumnOrder }
          : {};
  return {
    table: state.table,
    schema: state.schema,
    filters: state.filtered && state.filters !== null ? state.filters : undefined,
    format,
    filePath,
    chunkSize: Math.max(10, Math.round(state.chunkSize)),
    deleteOnAbort: state.deleteOnAbort,
    outputOptions,
  };
}

export interface ExportDialogHandlers {
  /** A field changed; `main.ts` merges `patch` into its state. */
  onChange(patch: Partial<ExportFormState>): void;
  /** The Choose button: pick the output directory. */
  onChooseDirectory(): void;
  /** Advanced Options toggled: the dialog re-opens at its new height. */
  onToggleAdvanced(): void;
  /** Enter in the File Name field: run the export, as submitting Beekeeper's form does. */
  onSubmit(): void;
}

/** The terminal's Advanced Options as `Form` fields: the format's own, then Chunk size and Delete file on abort/error, as Beekeeper lists them. */
function advancedFields(state: ExportFormState, handlers: ExportDialogHandlers) {
  const format = EXPORT_FORMATS[state.formatIdx].key;
  const change = handlers.onChange;
  const fields = [];
  if (format === "csv") {
    fields.push(
      TextInputField("Field Delimitor", state.csvDelimiter, { id: "export:delimiter", onChange: (v: string) => change({ csvDelimiter: v }) }),
      ToggleField("Include Header", state.csvHeader, { id: "export:header", onChange: (v: boolean) => change({ csvHeader: v }) }),
    );
  } else if (format === "json") {
    fields.push(ToggleField("Pretty-print", state.jsonPrettyprint, { id: "export:prettyprint", onChange: (v: boolean) => change({ jsonPrettyprint: v }) }));
  } else if (format === "sql") {
    fields.push(
      ToggleField("Include Table Schema (If Applicable)", state.sqlSchema, { id: "export:sql-schema", onChange: (v: boolean) => change({ sqlSchema: v }) }),
      ToggleField("Create Table Before Inserting", state.sqlCreateTable, { id: "export:create-table", onChange: (v: boolean) => change({ sqlCreateTable: v }) }),
      ToggleField("Preserve Column Order", state.sqlPreserveColumnOrder, { id: "export:column-order", onChange: (v: boolean) => change({ sqlPreserveColumnOrder: v }) }),
    );
  }
  fields.push(
    NumberField("Chunk size", state.chunkSize, 10, 1_000_000, { id: "export:chunk-size", step: 10, onChange: (v: number) => change({ chunkSize: v }) }),
    ToggleField("Delete file on abort/error", state.deleteOnAbort, { id: "export:delete-on-abort", onChange: (v: boolean) => change({ deleteOnAbort: v }) }),
  );
  return fields;
}

/**
 * Heights and widths inside the dialog, in layout pixels (on a terminal a
 * row is 16 and a column 8), plus the dialog's own width and how many
 * layout pixels make one unit of `showDialog`'s size (a terminal sizes the
 * dialog in cells).
 */
function metrics(compact: boolean) {
  return compact
    ? { line: 16, field: 16, numberField: 48, check: 16, gap: 0, label: 19 * 8, format: 0, button: 10 * 8, rowGap: 8, width: 72, unit: 16 }
    : { line: 20, field: 30, numberField: 30, check: 26, gap: 8, label: 0, format: 130, button: 80, rowGap: 8, width: 600, unit: 1 };
}

type Metrics = ReturnType<typeof metrics>;

/** Beekeeper's intro, with its last sentence split so it fits the dialog's width. */
const INTRO = [
  "This will export table rows directly to a file.",
  "You can choose the format and file name.",
  "For tables with many rows, this will run in the background,",
  "allowing you to continue to do other work.",
];

/** The Advanced Options form's height on a terminal: a row per field, with Chunk size's number box taking `numberField`. */
function advancedHeight(fields: number, m: Metrics): number {
  return (fields - 1) * m.field + m.numberField;
}

/** A desktop checkbox with its label to the right, as Beekeeper's export forms lay them out. */
function checkRow(m: Metrics, id: string, label: string, value: boolean, onChange: (v: boolean) => void): [unknown, number] {
  return [Row([Checkbox(value, { id, size: 24, onChange }), Text(label, { size: "1fr", valign: "Center" })], { size: m.check }), m.check];
}

/** The desktop Advanced Options: labels above the text fields and beside the checkboxes, as in Beekeeper. */
function desktopAdvanced(state: ExportFormState, m: Metrics, change: (patch: Partial<ExportFormState>) => void): [unknown, number][] {
  const out: [unknown, number][] = [];
  const labelled = (label: string, field: unknown) => {
    out.push([Text(label, { size: m.line, valign: "Center" }), m.line], [field, m.field]);
  };
  const format = EXPORT_FORMATS[state.formatIdx].key;
  if (format === "csv") {
    labelled("Field Delimitor", TextField(state.csvDelimiter, { id: "export:delimiter", size: m.field, onChange: (v: string) => change({ csvDelimiter: v }) }));
    out.push(checkRow(m, "export:header", "Include Header", state.csvHeader, (v) => change({ csvHeader: v })));
  } else if (format === "json") {
    out.push(checkRow(m, "export:prettyprint", "Pretty-print", state.jsonPrettyprint, (v) => change({ jsonPrettyprint: v })));
  } else if (format === "sql") {
    out.push(
      checkRow(m, "export:sql-schema", "Include Table Schema (If Applicable)", state.sqlSchema, (v) => change({ sqlSchema: v })),
      checkRow(m, "export:create-table", "Create Table Before Inserting", state.sqlCreateTable, (v) => change({ sqlCreateTable: v })),
      checkRow(m, "export:column-order", "Preserve Column Order", state.sqlPreserveColumnOrder, (v) => change({ sqlPreserveColumnOrder: v })),
    );
  }
  labelled(
    "Chunk size",
    TextField(String(state.chunkSize), {
      id: "export:chunk-size",
      size: m.field,
      onChange: (v: string) => {
        const n = Number.parseInt(v, 10);
        if (Number.isFinite(n)) change({ chunkSize: n });
      },
    }),
  );
  out.push(checkRow(m, "export:delete-on-abort", "Delete file on abort/error", state.deleteOnAbort, (v) => change({ deleteOnAbort: v })));
  return out;
}

/**
 * The dialog's pieces top to bottom, each with its height, so the content
 * and `exportDialogSize` agree. On the desktop the labels sit above the
 * fields and File Name and Format share a row, as in Beekeeper's modal; a
 * terminal puts them in a `Form`, labels beside the fields.
 */
function sections(state: ExportFormState, compact: boolean, handlers: ExportDialogHandlers): [unknown, number][] {
  const m = metrics(compact);
  const change = handlers.onChange;
  const out: [unknown, number][] = INTRO.map((t) => [Text(t, { size: m.line }), m.line]);
  out.push([Text("", { size: m.gap }), m.gap]);
  const setFormat = (idx: number) => change({ formatIdx: idx, fileName: withFormatExtension(state.fileName, EXPORT_FORMATS[idx].key) });
  const pick = [
    TextField(state.directory, { id: "export:directory", size: "1fr", onChange: (v: string) => change({ directory: v }) }),
    Button("Choose", { id: "export:choose", size: m.button, variant: "Secondary", onClick: () => handlers.onChooseDirectory() }),
  ];
  if (compact) {
    const main = [
      TextInputField("File Name", state.fileName, {
        id: "export:file-name",
        onChange: (v: string) => change({ fileName: v }),
        onSubmit: () => handlers.onSubmit(),
      }),
      DropdownField("Format", EXPORT_FORMATS.map((f) => cell(f.name)), state.formatIdx, { id: "export:format", onChange: setFormat }),
    ];
    if (hasFilter(state.filters)) {
      main.push(ToggleField("Export filtered view", state.filtered, { id: "export:filtered", onChange: (v: boolean) => change({ filtered: v }) }));
    }
    out.push([Form(main, { id: "export:form", size: main.length * m.field }), main.length * m.field]);
    out.push([Row([Text("Output Directory", { size: m.label, valign: "Center" }), ...pick], { size: m.field, gap: m.rowGap }), m.field]);
  } else {
    out.push([Row([Text("File Name", { size: "1fr", valign: "Center" }), Text("Format", { size: m.format, valign: "Center" })], { size: m.line, gap: m.rowGap }), m.line]);
    out.push([
      Row(
        [
          TextField(state.fileName, {
            id: "export:file-name",
            size: "1fr",
            onChange: (v: string) => change({ fileName: v }),
            onSubmit: () => handlers.onSubmit(),
          }),
          Select(EXPORT_FORMATS.map((f) => f.name), { id: "export:format", selectedIdx: state.formatIdx, size: m.format, onChange: setFormat }),
        ],
        { size: m.field, gap: m.rowGap },
      ),
      m.field,
    ]);
    if (hasFilter(state.filters)) {
      out.push(checkRow(m, "export:filtered", "Export filtered view", state.filtered, (v) => change({ filtered: v })));
    }
    out.push([Text("", { size: m.gap }), m.gap]);
    out.push([Text("Output Directory", { size: m.line, valign: "Center" }), m.line]);
    out.push([Row(pick, { size: m.field, gap: m.rowGap }), m.field]);
  }
  out.push([Text("", { size: m.gap }), m.gap]);
  out.push([
    Button(`${state.advanced ? "\u25be" : "\u25b8"} Advanced Options`, {
      id: "export:advanced",
      size: m.field,
      variant: "Ghost",
      onClick: () => handlers.onToggleAdvanced(),
    }),
    m.field,
  ]);
  if (state.advanced) {
    if (compact) {
      const adv = advancedFields(state, handlers);
      const height = advancedHeight(adv.length, m);
      out.push([Form(adv, { id: "export:advanced-form", size: height }), height]);
    } else {
      out.push(...desktopAdvanced(state, m, change));
    }
  }
  return out;
}

/** The dialog's content: Beekeeper's intro lines, then the fields. */
export function renderExportDialog(state: ExportFormState, compact: boolean, handlers: ExportDialogHandlers) {
  return Column(sections(state, compact, handlers).map(([node]) => node));
}

/** The dialog box's width and content height, for `showDialog`. */
export function exportDialogSize(state: ExportFormState, compact: boolean): { width: number; height: number } {
  const m = metrics(compact);
  const noop = { onChange() {}, onChooseDirectory() {}, onToggleAdvanced() {}, onSubmit() {} };
  const height = sections(state, compact, noop).reduce((sum, [, h]) => sum + h, 0);
  return { width: m.width, height: Math.ceil(height / m.unit) };
}

/** The dialog title: `Export <table>`, with Beekeeper's "(Filtered)" when only the filtered rows go. */
export function exportDialogTitle(state: ExportFormState): string {
  return `Export ${state.table}${state.filtered && hasFilter(state.filters) ? " (Filtered)" : ""}`;
}

module.exports = {
  EXPORT_FORMATS,
  defaultExportFileName,
  exportDialogSize,
  exportDialogTitle,
  exportFilePath,
  exportRequest,
  hasFilter,
  newExportForm,
  renderExportDialog,
  withFormatExtension,
};
