// Grid sizing shared by every results-style `Table` in the shell: the query
// tab's results, a table tab's rows and the Structure tab's grids. Sizes are
// chosen per surface, since quadraui reads some of them as pixels on the
// desktop and as whole cells on a terminal.

import type { CellValue } from "../services/db.ts";

const { getCurrentCtx } = require("@quadraui/node");
const { cell } = require("./util.ts");

/**
 * Beekeeper's own result-grid row pitch
 * (`assets/styles/app/vendor/tabulator.scss`'s `$row-height`), carried over
 * verbatim so a pixel-backend render matches; `rowHeight` has no effect on
 * a terminal backend, where a row is always one cell (`TableOptions.
 * rowHeight`'s own doc).
 *
 * `cellPaddingX` is the opposite: its own doc says it's pixels on a pixel
 * backend but *whole cells* on a terminal, so the same number means two
 * very different things depending on backend. A pixel-sized value (e.g.
 * Beekeeper's own `$gutter-w` = `0.8rem` against a 16px root) is enormous
 * once read as terminal cells -- enough to make a `Table`'s computed
 * per-cell content width go non-positive and the whole grid (header and
 * body, every column, not just a cramped one) paint blank, confirmed down
 * to a bare, non-nested `Table` with no app code involved. So it's chosen
 * per surface: Beekeeper's own gutter (0.8rem, about 13 px, of which each
 * side gets half) on the desktop, and `1` on a terminal so a several-column
 * result stays legible in a narrow pane.
 */
const RESULT_ROW_HEIGHT_PX = 30;

function resultCellPaddingX(): number {
  return getCurrentCtx()?.cellGrid() ?? true ? 1 : 6;
}

/**
 * Result columns as wide as their widest value, as Beekeeper's grid sizes
 * them, rather than an equal share of the pane. quadraui's own
 * `ColumnWidth::Content` measures only the header today
 * (JDonaghy/quadraui#3923), so the cells are measured here with the render
 * context and each column gets that as a fixed native width. The slack
 * covers the cell padding, and no column is narrower than a short number
 * needs: pixels on the desktop, cells on a terminal.
 * Outside a render (no context) the columns fall back to `Content`.
 */
function contentWidths(titles: string[], rows: string[][]): unknown[] {
  const ctx = getCurrentCtx();
  if (!ctx) return titles.map(() => ({ Content: { min: 0, max: 480 } }));
  const slack = ctx.cellGrid() ? 4 : 24;
  const narrowest = ctx.cellGrid() ? 4 : 48;
  return titles.map((title, col) => {
    let widest = ctx.measureText(title)[0];
    for (const row of rows) widest = Math.max(widest, ctx.measureText(row[col] ?? "")[0]);
    return { Native: Math.max(narrowest, Math.ceil(widest) + slack) };
  });
}

/**
 * A grid's columns and rows as Beekeeper lays them out: a right-aligned
 * row-number column first, then every column sized to its content. The
 * rows are numbered from `firstRow`, or labelled one by one when `labels`
 * is given instead. `lastRow` is the highest number the grid can show, so
 * the number column is wide enough for it before those rows load.
 */
function numberedGrid(titles: string[], rows: CellValue[][], firstRow: number | string[], lastRow: number) {
  const allTitles = ["", ...titles];
  const label = (i: number) => (typeof firstRow === "number" ? String(firstRow + i) : firstRow[i]);
  const texts = rows.map((row, i) => [label(i), ...row.map((v) => (v === null ? "NULL" : String(v)))]);
  const widths = contentWidths(allTitles, [...texts, [String(lastRow)]]);
  return {
    columns: allTitles.map((title, i) => ({ title, width: widths[i], ...(i === 0 ? { align: "Right" } : {}) })),
    rows: texts.map((row) => ({ cells: row.map(cell) })),
  };
}

/** A button just wide enough for `label`: `[ label ]` on a terminal, the label plus Beekeeper's button padding on the desktop. */
function buttonWidth(label: string): number {
  return getCurrentCtx()?.cellGrid() ?? true ? (label.length + 4) * 8 : label.length * 8 + 24;
}

/** A filter bar row's height: one line on a terminal, Beekeeper's 30 px control height on the desktop. */
function filterRowHeight(): number {
  return getCurrentCtx()?.cellGrid() ?? true ? 16 : 30;
}

/** The space between the filter bar's controls: none on a terminal, where every cell counts. */
function filterGap(): number {
  return getCurrentCtx()?.cellGrid() ?? true ? 0 : 6;
}

module.exports = { buttonWidth, contentWidths, filterGap, filterRowHeight, numberedGrid, RESULT_ROW_HEIGHT_PX, resultCellPaddingX };
