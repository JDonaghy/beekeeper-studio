// The query results' Download menu, as `QueryEditorStatusBar.vue` offers
// it in Beekeeper's free edition: the loaded result as a CSV, Excel, JSON
// or Markdown file, or copied to the clipboard as TSV, JSON or Markdown.
// The files follow `ResultTable.vue`'s `download` and its Tabulator
// downloaders: CSV quotes every field and leaves a null cell empty, Excel
// writes nulls as empty cells and objects as JSON, JSON is the rows as
// objects keyed by column name. The clipboard copies follow its
// `clipboard`. "Download Full Resultset" is a paid feature in the free
// edition and isn't offered.
//
// The libraries are Beekeeper's own dependencies, loaded from
// `apps/studio` where they're installed.

import type { CellValue } from "../services/db.ts";
import type { QueryResultSet } from "./types.ts";

const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createRequire } = require("node:module");
const { cell } = require("./util.ts");

const studioRequire = createRequire(path.join(__dirname, "..", "..", "apps", "studio", "package.json"));

export type DownloadFormat = "csv" | "xlsx" | "json" | "md";
export type CopyFormat = "tsv" | "json" | "md";

/** The menu's download items, in Beekeeper's order. */
export const DOWNLOAD_FORMATS: { key: DownloadFormat; label: string; filter: string }[] = [
  { key: "csv", label: "Download as CSV", filter: "CSV" },
  { key: "xlsx", label: "Download as Excel", filter: "Excel" },
  { key: "json", label: "Download as JSON", filter: "JSON" },
  { key: "md", label: "Download as Markdown", filter: "Markdown" },
];

/** The menu's clipboard items, after a separator. */
export const COPY_FORMATS: { key: CopyFormat; label: string }[] = [
  { key: "tsv", label: "Copy to Clipboard (TSV / Excel)" },
  { key: "json", label: "Copy to Clipboard (JSON)" },
  { key: "md", label: "Copy to Clipboard (Markdown)" },
];

/** The Download menu's items; each id is `${tabId}:download:<format>` or `${tabId}:copy:<format>`. */
export function downloadMenuItems(tabId: string) {
  return [
    ...DOWNLOAD_FORMATS.map((f) => ({ id: `${tabId}:download:${f.key}`, label: cell(f.label) })),
    { id: null, label: cell("") },
    ...COPY_FORMATS.map((f) => ({ id: `${tabId}:copy:${f.key}`, label: cell(f.label) })),
  ];
}

/** Splits a Download menu item id into its tab and action, or `null` for another menu's item. */
export function parseDownloadItem(id: string): { tabId: string; action: "download"; format: DownloadFormat } | { tabId: string; action: "copy"; format: CopyFormat } | null {
  const m = /^(.*):(download|copy):(\w+)$/.exec(id);
  if (!m) return null;
  if (m[2] === "download" && DOWNLOAD_FORMATS.some((f) => f.key === m[3])) return { tabId: m[1], action: "download", format: m[3] as DownloadFormat };
  if (m[2] === "copy" && COPY_FORMATS.some((f) => f.key === m[3])) return { tabId: m[1], action: "copy", format: m[3] as CopyFormat };
  return null;
}

/** The sheet and file base name: the saved query's title in snake case, else `query_results`, as Beekeeper names them. */
export function downloadTitle(savedTitle: string | null): string {
  return savedTitle ? studioRequire("lodash").snakeCase(savedTitle) : "query_results";
}

/** Beekeeper's download file name: `<title>-<yyyy-mm-dd_hMMss>.<format>`, with its 12-hour, unpadded hour. */
export function downloadFileName(title: string, format: DownloadFormat, now: Date): string {
  const dateFormat = studioRequire("dateformat");
  return `${title}-${dateFormat(now, "yyyy-mm-dd_hMMss")}.${format}`;
}

/** The result's rows as objects keyed by column name, as `ResultTable.vue`'s `dataToJson` gives them. */
function records(result: QueryResultSet): Record<string, CellValue>[] {
  return result.rows.map((row) => Object.fromEntries(result.columns.map((c, i) => [c, row[i]])));
}

/** A cell for the Excel and Markdown files: Beekeeper writes objects as JSON, and Excel's nulls as empty cells. */
function plain(value: CellValue, nullAs: CellValue): CellValue {
  if (value === null) return nullAs;
  return typeof value === "object" ? JSON.stringify(value) : value;
}

/** Tabulator's CSV field: always quoted, quotes doubled, null and undefined empty. */
function csvField(value: unknown): string {
  const text = value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  return `"${text.split('"').join('""')}"`;
}

async function markdownTable(rows: unknown[][]): Promise<string> {
  const mod = await import(pathToFileURL(studioRequire.resolve("markdown-table")).href);
  return mod.markdownTable(rows.map((r) => r.map((v) => (v === null || v === undefined ? "" : String(v)))));
}

/** The file Beekeeper writes for `format`: text, or the workbook's bytes for Excel. */
export async function downloadContents(result: QueryResultSet, format: DownloadFormat, title: string): Promise<string | Buffer> {
  if (format === "csv") {
    return [result.columns.map(csvField).join(","), ...result.rows.map((r) => r.map(csvField).join(","))].join("\n");
  }
  if (format === "json") return JSON.stringify(records(result), null, "  ");
  if (format === "md") return markdownTable([result.columns, ...result.rows.map((r) => r.map((v) => plain(v, null)))]);
  const XLSX = studioRequire("xlsx");
  const sheet = XLSX.utils.aoa_to_sheet([result.columns, ...result.rows.map((r) => r.map((v) => plain(v, "")))]);
  const book = XLSX.utils.book_new();
  // Excel limits a sheet name to 31 characters and reserves "history".
  XLSX.utils.book_append_sheet(book, sheet, title.toLowerCase() === "history" ? "history-sheet" : title.slice(0, 31));
  return XLSX.write(book, { type: "buffer" });
}

/** The clipboard text for `format`, or `null` for an empty result, which Beekeeper doesn't copy. */
export async function clipboardContents(result: QueryResultSet, format: CopyFormat): Promise<string | null> {
  if (result.rows.length === 0) return null;
  const rows = records(result);
  if (format === "json") return JSON.stringify(rows);
  if (format === "md") return markdownTable([result.columns, ...result.rows.map((r) => r.map((v) => plain(v, null)))]);
  const Papa = studioRequire("papaparse");
  return Papa.unparse(rows, { header: true, delimiter: "\t", quotes: true, escapeFormulae: true });
}

module.exports = {
  COPY_FORMATS,
  DOWNLOAD_FORMATS,
  clipboardContents,
  downloadContents,
  downloadFileName,
  downloadMenuItems,
  downloadTitle,
  parseDownloadItem,
};
