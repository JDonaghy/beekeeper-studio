// Shared shapes between main.ts and the ui/*.ts render helpers. Type-only
// (erased at build time) -- the runtime pieces each module needs (cell(),
// Document, ...) are required where they're used instead.

import type { PendingChanges } from "./table-edits.ts";
import type { PendingStructure } from "./structure-edits.ts";
import type { PendingIndexes, PendingRelations } from "./structure-keys.ts";
import type { Document } from "@quadraui/node/app";
import type { CellEditState } from "@quadraui/node/wire";
import type { CellValue, ColumnInfo, NewTableColumn, NewTableDefaults, TableStructure } from "../services/db.ts";

/** One statement's worth of a query tab's last run -- `QueryTab.results` holds one per statement a multi-statement script produced. */
export interface QueryResultSet {
  columns: string[];
  rows: CellValue[][];
  rowCount: number;
  /** The grid's sorted column, an index into `columns`, and its direction; unset in the order the query returned. `rows` is kept in this order. */
  sort?: { col: number; ascending: boolean };
  /** Column widths the user dragged, in the results `Table`'s `columnOverrides` shape (its row-number column first). */
  columnOverrides?: (number | null)[];
}

/** One open query tab: its own editor session and its own last run's results. */
export interface QueryTab {
  kind: "query";
  id: string;
  title: string;
  doc: Document;
  /** One entry per statement the last run produced; empty before the first run or after a run that errored. */
  results: QueryResultSet[];
  /** Which of `results` the results area is showing -- the active result tab when there's more than one. */
  activeResultIndex: number;
  /** How long the last run took, across every statement; `null` before the first run. */
  queryMs: number | null;
  /** The last run's error message, or `null` on success or before the first run. Mutually exclusive with a non-empty `results`: a fresh run clears whichever one it doesn't fill. */
  error: string | null;
  /**
   * The editor text as it stood right after this tab was opened or last
   * saved -- `ui/tabs.ts`'s own tab strip shows the unsaved-changes marker
   * (`TabOptions.isDirty`) whenever `doc.getText()` no longer matches this.
   * `_saveTab` (`main.ts`) moves this up to the current text on Save, same
   * as opening a tab sets it to whatever text it opened with.
   */
  savedText: string;
  /** The saved query (`services/query-store.ts`) this tab edits, or `null` for a query that hasn't been saved. Save writes back to it without asking for a name. */
  savedQueryId: number | null;
}

/**
 * One row filter builder row, awaiting a wire id of its own -- the UI
 * state `ui/tabs.ts`'s own filter bar edits; `main.ts`'s own
 * `_tableFilterClauses` turns the committed set into the `FilterClause[]`
 * `DbService.selectTop` wants. `type`/`op` mirror `FilterClause`'s own
 * fields exactly (the comparison operator and the AND/OR conjunction into
 * the row before it); `op` is ignored on the first row.
 */
export interface BuilderFilterRow {
  field: string;
  type: string;
  value: string;
  op: "AND" | "OR";
}

/**
 * One open table tab: the rows it currently has loaded are a slice of the
 * real table, `rows[0]` sitting at absolute index `windowStart` -- the
 * shell never holds the whole table, only whatever page the results
 * `Table` last asked for (`DbService.selectTop`, windowed through
 * `items_window`/`RowsRequested`).
 */
export interface TableTab {
  kind: "table";
  id: string;
  title: string;
  tableName: string;
  schema: string | null;
  /** `TableInfo["kind"]` (`services/db.ts`) at the moment this tab opened -- which tab-strip icon `ui/tabs.ts`'s own `renderTabsArea` picks, table vs. view. */
  entityKind: "table" | "view";
  columns: string[];
  /**
   * `columns`' own type/primary-key metadata, fetched once (`DbSession.
   * listColumns`) when the tab opens -- independent of `columns` itself,
   * which `selectTop`'s own result repopulates on every page/sort/filter
   * reload. Empty until that fetch resolves; the results `Table`'s header
   * falls back to the bare column name until then.
   */
  columnInfo: ColumnInfo[];
  rows: CellValue[][];
  /** Rows added and rows marked for deletion, not yet applied (`ui/table-edits.ts`). */
  pending: PendingChanges;
  /** The grid's selected row, as a display index (`ui/table-edits.ts`), or `null`: what Ctrl+D and Ctrl+Alt+- act on. */
  selectedRow: number | null;
  /** The cell being edited in place, or `null`: its display row, its `columns` index, and the edit's text and caret (`Table`'s `editing`). */
  editing: { row: number; col: number; edit: CellEditState } | null;
  /** The grid's column cursor, a `columns` index, or `null` before one is reported or on the row numbers: with `selectedRow`, the cell Backspace sets to NULL. */
  cursorCol: number | null;
  /** Absolute index of `rows[0]` in the table's full row set. */
  windowStart: number;
  /** Total row count as the driver reports it (post-filter, once a filter is active); `null` before the first page lands. */
  rowCount: number | null;
  /** The sorted column's index into `columns`, or `null` for the driver's default order. */
  sortCol: number | null;
  sortAscending: boolean;
  /** Column widths the user dragged, in the results `Table`'s `columnOverrides` shape (its row-number column first). */
  columnOverrides?: (number | null)[];
  /** The row count last requested -- reused as the page size on a re-sort. */
  lastLimit: number;
  /**
   * The paging footer's own page-size control: the row count every
   * explicit page navigation (Prev/Next/refresh/a filter or page-size
   * change) requests, independent of whatever count the results `Table`'s
   * own viewport-driven `RowsRequested` happens to ask for while scrolling
   * (`lastLimit`, above).
   */
  pageSize: number;
  /**
   * Bumped on every re-sort, filter change, page-size change, explicit
   * Prev/Next/refresh and folded into the results `Table`'s own widget id,
   * forcing a remount. Every one of those resets (or deliberately moves)
   * the loaded window, but the widget's own scroll position is host-owned
   * and would otherwise still point at wherever the user had scrolled to
   * under the *previous* id's load -- remounting is what actually drops
   * that stale position (a same-id re-render with a merely-consistent
   * reset window still leaves the widget showing nothing, confirmed
   * against `@quadraui/node`).
   */
  reloadSeq: number;
  /** "builder" (column/operator/value rows, Beekeeper's default) or "raw" (a literal `WHERE`-clause body) -- `RowFilterBuilder.vue`'s own toggle. */
  filterMode: "builder" | "raw";
  /** The builder's own clause rows -- always at least one, even when its `value` is blank (an inactive clause `local-db.ts`'s own `normalizeFilters` drops before it ever reaches a driver). */
  builderFilters: BuilderFilterRow[];
  /** The raw filter mode's own literal `WHERE`-clause body (no leading `WHERE`); blank means no filter. */
  rawFilter: string;
  loading: boolean;
  /**
   * Bumped by the caller just before every `selectTop` request and
   * captured in that call's own closure. `_loadTablePage` drops a response
   * or error whose captured value no longer matches this field, so a late
   * reply to a superseded request (an in-flight unsorted page losing a
   * race to a sort, or two scroll pages landing out of order) can't
   * overwrite the newer one.
   */
  loadSeq: number;
}

/** Which grid a Structure tab shows: Beekeeper's pills, in its order. */
export type StructurePill = "columns" | "indexes" | "relations" | "triggers";

/** A table's Structure tab: its columns and, for a table, its indexes, foreign keys and triggers. Only the Columns grid can be edited. */
export interface StructureTab {
  kind: "structure";
  id: string;
  title: string;
  tableName: string;
  schema: string | null;
  entityKind: "table" | "view";
  /** `null` until `DbSession.describeTable` answers. */
  structure: TableStructure | null;
  /** The error `describeTable` rejected with, or `null`. */
  error: string | null;
  activePill: StructurePill;
  /** Column changes not yet applied (`ui/structure-edits.ts`). */
  pending: PendingStructure;
  /** Index and foreign key changes not yet applied (`ui/structure-keys.ts`); each pill keeps its own. */
  pendingIndexes: PendingIndexes;
  pendingRelations: PendingRelations;
  /** The active grid's selected row, or `null`: the row the row menu acts on. */
  selectedRow: number | null;
  /** The cell being edited in place in the active grid, or `null`: its row, its column, and the edit's text and caret (`Table`'s `editing`). */
  editing: { row: number; col: number; edit: CellEditState } | null;
  /** The message Apply or Copy to SQL last failed with, shown over the grid until the next try. */
  applyError: string | null;
}

/** Beekeeper's table builder: a table being designed, not yet created (`ui/new-table.ts`). */
export interface NewTableTab {
  kind: "new-table";
  id: string;
  title: string;
  /** What the driver starts a new table from and allows; `null` until `DbSession.newTableDefaults` answers. */
  defaults: NewTableDefaults | null;
  /** The table's name, and its schema (`""` for the connection's default). */
  name: string;
  schema: string;
  columns: NewTableColumn[];
  /** The grid's selected row, or `null`: the row the row menu acts on. */
  selectedRow: number | null;
  /** The cell being edited in place, or `null`: its row, its column, and the edit's text and caret (`Table`'s `editing`). */
  editing: { row: number; col: number; edit: CellEditState } | null;
  /** The message Create Table or Copy to SQL last failed with, shown over the grid until the next try. */
  error: string | null;
  /** A create is running: a second one is ignored. */
  creating: boolean;
}

/** The Settings tab (`ui/settings.ts`): there is one, and the settings it edits live on the app. */
export interface SettingsTab {
  kind: "settings";
  id: string;
  title: string;
}

export type Tab = QueryTab | TableTab | StructureTab | NewTableTab | SettingsTab;
