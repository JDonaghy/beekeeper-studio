// A `QueryStore` that keeps everything in memory and forgets it on exit.
// `main.ts` uses it when the caller injects its own connection store (the
// tests do), so a headless run never writes to the real app database. It
// follows the same rules as `local-query-store.ts`, including the repeat
// check in `recordRun`.

import { checkSavedQuery, excerptOf, type HistoryEntry, type HistoryInput, type QueryStore, type SavedQuery, type SavedQueryInput } from "./query-store.ts";

const HISTORY_LIMIT = 100;

/** `now` stands in for the clock, so a test can choose the times it sees. */
export function createMemoryQueryStore(now: () => number = Date.now): QueryStore {
  const saved: (SavedQuery & { text: string })[] = [];
  const history: (HistoryEntry & { text: string })[] = [];
  let nextId = 1;

  const savedView = ({ text: _text, ...rest }: SavedQuery & { text: string }): SavedQuery => ({ ...rest });
  const historyView = ({ text: _text, ...rest }: HistoryEntry & { text: string }): HistoryEntry => ({ ...rest });
  /** Newest first; a tie (two runs in the same millisecond) goes to the later id. */
  const newestFirst = () => [...history].sort((a, b) => b.updatedAt - a.updatedAt || b.id - a.id);

  return {
    async listSaved() {
      return [...saved].sort((a, b) => a.title.localeCompare(b.title) || a.id - b.id).map(savedView);
    },
    async savedText(id: number) {
      return saved.find((q) => q.id === id)?.text ?? null;
    },
    async saveQuery(input: SavedQueryInput) {
      checkSavedQuery(input);
      let row = input.id === undefined ? undefined : saved.find((q) => q.id === input.id);
      if (!row) {
        row = { id: nextId++, title: "", text: "", excerpt: "", updatedAt: 0 };
        saved.push(row);
      }
      row.title = input.title.trim();
      row.text = input.text;
      row.excerpt = excerptOf(input.text);
      row.updatedAt = now();
      return savedView(row);
    },
    async removeSaved(id: number) {
      const at = saved.findIndex((q) => q.id === id);
      if (at !== -1) saved.splice(at, 1);
    },
    async listHistory() {
      return newestFirst().slice(0, HISTORY_LIMIT).map(historyView);
    },
    async historyText(id: number) {
      return history.find((h) => h.id === id)?.text ?? null;
    },
    async recordRun(input: HistoryInput) {
      const newest = newestFirst()[0];
      let row = newest && newest.text.trim() === input.text.trim() ? newest : undefined;
      if (!row) {
        row = { id: nextId++, text: "", excerpt: "", connectionId: 0, numberOfRecords: 0, updatedAt: 0 };
        history.push(row);
      }
      row.text = input.text;
      row.excerpt = excerptOf(input.text);
      row.connectionId = input.connectionId;
      row.numberOfRecords = input.numberOfRecords;
      row.updatedAt = now();
      return historyView(row);
    },
    async removeHistory(id: number) {
      const at = history.findIndex((h) => h.id === id);
      if (at !== -1) history.splice(at, 1);
    },
  };
}
