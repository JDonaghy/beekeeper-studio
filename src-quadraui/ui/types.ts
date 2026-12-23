// Shared shapes between main.ts and the ui/*.ts render helpers. Type-only
// (erased at build time) -- the runtime pieces each module needs (cell(),
// Document, ...) are required where they're used instead.

import type { Document } from "@quadraui/node/app";
import type { CellValue } from "../services/db.ts";

/** One open query tab: its own editor session and its own last result set. */
export interface QueryTab {
  id: string;
  title: string;
  doc: Document;
  columns: string[];
  rows: CellValue[][];
  rowCount: number | null;
  queryMs: number | null;
}
