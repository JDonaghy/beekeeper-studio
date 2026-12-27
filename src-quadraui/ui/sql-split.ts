// Splits a SQL script into the statements "Run current"/"Run selection"
// need to find, and converts a `CodeEditor` `Document`'s line/col positions
// (`DocPos`) to a plain character offset into its own `getText()`.
//
// This is a naive top-level `;` splitter, not a SQL parser: it tracks
// single/double-quoted strings and `--` line comments (so a `;` inside
// either doesn't end a statement early) but knows nothing about dollar-
// quoting, block comments, or per-dialect escaping. Good enough to find
// which statement a cursor or selection falls in for a plain multi-
// statement script; a harder one can still be run whole via "Run" (which
// sends the editor's own text to `DbSession.query` unsplit) or by
// selecting it and using "Run selection".

/** One statement of a split script, with its own `[start, end)` character-offset span into the script that was split. */
export interface SqlStatement {
  text: string;
  start: number;
  end: number;
}

export function splitStatements(sql: string): SqlStatement[] {
  const statements: SqlStatement[] = [];
  let start = 0;
  let quote: string | null = null;
  let inLineComment = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "-" && sql[i + 1] === "-") {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === ";") {
      const text = sql.slice(start, i).trim();
      if (text) statements.push({ text, start, end: i });
      start = i + 1;
    }
  }
  const tail = sql.slice(start).trim();
  if (tail) statements.push({ text: tail, start, end: sql.length });
  return statements;
}

/** A `DocPos`-shaped `{line, col}` buffer position to a character offset into `text` -- the same zero-based line/col every `Document` position uses. */
export function posToOffset(text: string, pos: { line: number; col: number }): number {
  const lines = text.split("\n");
  let offset = 0;
  for (let i = 0; i < pos.line && i < lines.length; i++) offset += lines[i].length + 1;
  return offset + pos.col;
}

/**
 * The statement whose span contains `offset`, or the last one for an offset
 * past the final statement's end (e.g. trailing whitespace after the
 * closing `;`). `null` for an empty script.
 *
 * `offset <= s.end + 1`, not `offset <= s.end`: a cursor sitting right
 * after a statement's own `;` (`offset === s.end + 1`) is also the next
 * statement's own `start`, the usual spot a cursor lands right after
 * typing `;`. Beekeeper (and most editors) still treat that as "inside the
 * statement just finished", not the next one -- `statements` is checked in
 * order, so the earlier statement's `+1` match wins over the next
 * statement's own exact `start` match.
 */
export function statementAt(statements: SqlStatement[], offset: number): SqlStatement | null {
  if (!statements.length) return null;
  return statements.find((s) => offset >= s.start && offset <= s.end + 1) ?? statements[statements.length - 1];
}

module.exports = { splitStatements, posToOffset, statementAt };
