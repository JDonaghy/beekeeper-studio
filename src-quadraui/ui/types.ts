// Shared shapes between main.ts and the ui/*.ts render helpers. Type-only
// (erased at build time) -- the runtime pieces each module needs (cell(),
// Document, ...) are required where they're used instead.

import type { Document } from "@quadraui/node/app";
import type { CellValue } from "../services/db.ts";

/** One statement's worth of a query tab's last run -- `QueryTab.results` holds one per statement a multi-statement script produced. */
export interface QueryResultSet {
  columns: string[];
  rows: CellValue[][];
  rowCount: number;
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
  columns: string[];
  rows: CellValue[][];
  /** Absolute index of `rows[0]` in the table's full row set. */
  windowStart: number;
  /** Total row count as the driver reports it; `null` before the first page lands. */
  rowCount: number | null;
  /** The sorted column's index into `columns`, or `null` for the driver's default order. */
  sortCol: number | null;
  sortAscending: boolean;
  /** The row count last requested -- reused as the page size on a re-sort. */
  lastLimit: number;
  /**
   * Bumped on every re-sort and folded into the results `Table`'s own
   * widget id, forcing a remount. A re-sort resets the loaded window to
   * `0`, but the widget's own scroll position is host-owned and can be
   * scrolled far past that if the user had paged deep into the previous
   * sort -- remounting is what actually drops that stale position (a
   * same-id re-render with a merely-consistent reset window still leaves
   * the widget showing nothing, confirmed against `@quadraui/node`).
   */
  sortSeq: number;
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

export type Tab = QueryTab | TableTab;
