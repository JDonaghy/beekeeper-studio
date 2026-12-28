// The saved-queries and run-history store the UI talks to: Beekeeper's
// `FavoriteQuery` ("Saved Queries") and `UsedQuery` ("Run History") rows.
// Same shape of rule as `db.ts`: every method is async, arguments and
// results are plain JSON data (dates as epoch milliseconds), and this file
// imports nothing at runtime, so a browser build can include it.
//
// Listing returns each query's `excerpt` (its first 250 characters), never
// its full text: a saved query can be up to 2,000,000 characters, and the
// sidebar only shows the start. `savedText`/`historyText` fetch one query's
// full text when it is opened.

/** One saved query, as the Saved Queries list shows it. */
export interface SavedQuery {
  id: number;
  title: string;
  excerpt: string;
  /** Epoch milliseconds. */
  updatedAt: number;
}

/** What `QueryStore.saveQuery` writes: a new query when `id` is omitted, else an update of that one. */
export interface SavedQueryInput {
  id?: number;
  title: string;
  text: string;
}

/** One run of a query, as the Run History list shows it. */
export interface HistoryEntry {
  id: number;
  excerpt: string;
  /** The saved connection the query ran on. */
  connectionId: number;
  /** Rows the run returned, summed over its statements. */
  numberOfRecords: number;
  /** Epoch milliseconds of the run, or of its latest repeat (see `recordRun`). */
  updatedAt: number;
}

/** What `QueryStore.recordRun` writes. */
export interface HistoryInput {
  text: string;
  connectionId: number;
  numberOfRecords: number;
}

export interface QueryStore {
  /** Every saved query, sorted by title. */
  listSaved(): Promise<SavedQuery[]>;
  /** One saved query's full text, or `null` if `id` no longer exists. */
  savedText(id: number): Promise<string | null>;
  /** Creates or updates a saved query; rejects when the title or the text is blank. */
  saveQuery(input: SavedQueryInput): Promise<SavedQuery>;
  removeSaved(id: number): Promise<void>;
  /** The 100 most recent runs, across every connection, newest first. */
  listHistory(): Promise<HistoryEntry[]>;
  /** One run's full text, or `null` if `id` no longer exists. */
  historyText(id: number): Promise<string | null>;
  /**
   * Records a successful run. When the newest entry already holds the same
   * text (ignoring surrounding whitespace), that entry is updated instead:
   * its time and row count change, and no new row is added. That is what
   * Beekeeper's query tab does, so pressing Run again doesn't fill the list.
   */
  recordRun(input: HistoryInput): Promise<HistoryEntry>;
  removeHistory(id: number): Promise<void>;
}

/** The first 250 characters of `text`, which is what Beekeeper stores as a query's excerpt. */
export function excerptOf(text: string): string {
  return text.substring(0, 250);
}

/** The error `saveQuery` rejects with, worded as Beekeeper's save dialog words it. */
export function checkSavedQuery(input: SavedQueryInput): void {
  if (!input.title.trim() || !input.text.trim()) {
    throw new Error("You need both a title, and some query text.");
  }
}
