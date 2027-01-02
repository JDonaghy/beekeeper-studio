# beekeeper-quadraui: roadmap

> **Resuming? Switch to the `parity-pin-buttons` branch first.** The unfinished work
> is there, not on `master`:
>
> ```
> git fetch origin && git switch parity-pin-buttons
> ```
>
> Then read "In progress (paused)" below. This file is on both branches. Once
> `parity-pin-buttons` is merged, remove this notice.

Status as of 2027-01-01, when the effort was paused.

## Why this exists

This fork of Beekeeper Studio (GPLv3, `JDonaghy/beekeeper-studio`) replaces its
Electron + Vue UI with [quadraui](https://github.com/JDonaghy/quadraui), through
`@quadraui/node`. The point isn't a better Beekeeper. The point is **evidence that
quadraui can stand in for Electron** in a real, large desktop app:

- **One TypeScript codebase, several front ends.** The same `src-quadraui/` app runs:
  - as a native desktop window (GTK now; macOS and Windows through quadraui's other
    backends);
  - as a full TUI in a terminal;
  - later in a browser, behind the gateway in quadraui's `docs/WEB_GATEWAY_PROPOSAL.md`.
- **Faster and lighter than Electron:** no Chromium and no bundled Node runtime per
  window.
- **An ambitious, real target.** Beekeeper is a mature, popular SQL client with a lot
  of UI: connection screens, a schema tree, a SQL editor, data grids with inline
  editing, context menus, dialogs, export. Matching it screen for screen shows that
  quadraui's widget set holds up beyond demos.
- **It drives quadraui itself.** Every gap the port hits becomes a quadraui issue, and
  the fix goes in the library rather than being worked around here. That's a standing
  rule: *don't work around a missing quadraui feature*. The port is effectively
  quadraui's acceptance test for "Electron equivalent".

### Bounds

- It stays a GPLv3 fork that tracks upstream closely. An upstream merge is unlikely
  (Beekeeper sells a commercial edition), so we don't optimise for one, but we don't
  drift so far that it's impossible either.
- **Never import or copy code from `src-commercial/`.** The parity target is the
  **free edition**.
- I/O stays behind async, JSON-safe service interfaces (`src-quadraui/services/`), so
  a remote implementation can replace the local one for the browser/gateway build.
- The upstream Electron app keeps working. `apps/studio` changes stay small and
  upstreamable.
- Every UI change ships a headless test (`@quadraui/node/testing`'s harness, no
  hard-coded coordinates), plus a parity side-by-side when it's visual.

## How the work is done

- **One feature at a time**, each on its own branch off `master`, as its own PR.
  The user merges fork PRs by hand.
- **Parity side-by-sides:** `npm run parity-shots` in `src-quadraui/` drives both apps
  on Xvfb, against `test-data/parity/fixture.sqlite`. It writes
  `parity/<screen>/{electron,quadraui,compare}.png` and `tui.txt`, and regenerates
  `parity/index.html`, the gallery to open. Only `tui.txt` and `index.html` are
  tracked. Revert `tui.txt` diffs that are only query timing ("N ms").
- **Tests:** `npm test` in `src-quadraui/` (166 tests as of the pin work).
- **A quadraui gap** gets an issue on `JDonaghy/quadraui`, scoped to one backend, and
  goes into `coord drive-queue add quadraui N`. Then: release quadraui, bump
  `@quadraui/node` in the fork, and finish the fork feature.
- **Known hitch:** GitHub disabled Actions on the fork (support request filed
  2026-12-27), so coord parks fork PRs as "CI never ran". The user merges them by hand.

## Done so far

The fork is on `@quadraui/node` ^0.27.0. It's merged through PR #49:

- **Setup, services and the app frame:** coord setup (#1–#2); `DbService` with
  schema browsing and a PostgreSQL driver (#3, #9, #13); the connection screen with
  saved connections and a file picker (#14); the workspace with the sidebar schema
  tree, query tabs and status bar (#10).
- **Visual parity passes:** themes, fonts and icons; the app frame on ShellApp;
  connection screen; query tab; table tab; tab strip; quick search, toasts, dialogs
  and context menus (#24–#34, #38).
- **Features:**
  - paged table tabs (#12); a read-only Structure tab (#35);
  - saved queries and run history (#36);
  - sort and resize result columns (#34);
  - add, clone and delete rows with apply/reset (#39); inline cell editing (#47);
    Set as NULL (#48);
  - a confirm on closing a tab (#40) or the window (#46) with unsaved changes;
  - export a table to a file (#41); the query results Download menu (#42/#43);
  - a Pinned list in the sidebar (#44);
  - Run and Download menus opening against their buttons (#49).
- **Parity screens in the gallery (16):** connections, workspace, table-tab,
  quick-search, context-menu, structure, saved-queries, history, table-editing,
  close-confirm, inline-edit, export, download-menu, pinned, window-close, plus the
  query tab.

## In progress (paused): sidebar pin/unpin buttons

- **Branch:** `parity-pin-buttons`, pushed to `origin` as a WIP commit. It changes
  `src-quadraui/{main.ts, ui/icons.ts, ui/sidebar.ts, tests/pins.test.ts}`.
- **What it does:** Beekeeper's pin button at a table row's right end.
  - On an Entities row: a pin on hover, or the pinned icon always once the table is
    pinned; a click toggles the pin.
  - On a Pinned row: a × that unpins.
  - Pin/Unpin come out of the right-click menu, as in Beekeeper.
  - It uses `Tree`'s `rowActions`/`onRowAction` (`RowActionTree`).
- **Icons:** `pin`/`pinned` aren't in quadraui's codicon *name* table, but the bundled
  font is the full codicon set. So they're `{glyph: "\ueb2b" / "\ueba0", fallback}`
  icons. That's the intended route for an icon outside the named set, not a
  workaround. A correction saying so is posted on quadraui #3930.
- **Blocked on quadraui**, all filed and queued:
  - **#4166**: row buttons paint and hit-test on pixel surfaces (GTK). Today they
    exist only on TUI, so the native window has no pin buttons. **This is the
    blocker.**
  - **#4167**: `@quadraui/node/testing` understands `row_action_tree` (rows,
    `activate`/`toggle`, a verb to press a row's button). Without it, 23 fork tests
    that do `h.find({id: "sidebar:tree"}).row(...)` throw.
  - **#4168**: a press on a row button that arrives as a double-click (a second
    click within 400 ms and one cell) is lost. The fork's pin tests wait out the
    interval for now. Remove that once this is fixed.
  - **#4169**: a hidden on-hover button reserves its columns, so narrow TUI sidebar
    names are always cut short ("order_tota…"). That breaks
    `structure-tab.test.ts`'s "a view's Structure tab…" test.
- **To finish:**
  1. Release quadraui with those fixes.
  2. Bump `@quadraui/node`.
  3. Switch the tests to the new harness verbs and drop the double-click waits.
  4. Refresh the `pinned` parity screen, with a hover shot.
  5. Open the PR.
- **Smaller known differences:** Electron swaps the pinned icon for an × while you
  hover over it; `RowAction` has no hover icon. Electron also shows the pin only on
  hover of an unpinned row, which matches.

## Waiting on a quadraui release

quadraui 0.27.0 is the latest release. These are fixed on `develop`, or queued, and
the fork wants them in the next release (0.27.1 or 0.28):

- **#4154:** `showDialog` Enter presses the default button. The fork's tests can then
  press Enter instead of clicking "Close Window".
- **#4155:** the harness can send a window close.
- **#4156:** the built-in quit keys (`q`, Escape, Ctrl-C) go through `onWindowClose`.
  The fork's close confirm then covers them, and `closeWindow`'s chained-handler
  workaround can go.
- **#4165:** a rect-anchored context menu's TUI border ring covers its trigger. Drop
  the extra cell in `menuAnchor` in `main.ts` once this is released.
- **#4166–#4169:** the pin-button work above.

After the release:
- bump the fork;
- remove each workaround, all marked by comments naming their issue;
- refresh the parity shots.

Fork issue **#29** (anchor the Run dropdown under its chevron) is effectively done by
PR #49 and earlier work. Check and close it.

## Remaining Electron features (free edition), not started

Roughly in the order they'd be worth doing:

1. **SQL editor depth:**
   - autocomplete of tables and columns;
   - the query tab on quadraui's `CodeEditor` (quadraui #3274, #3837 for a typed
     completions popup at the caret);
   - the longer-term vim/VS Code editor epic (quadraui #3766, #3261).
2. **Table context menu:** done, apart from Import from File, which is a paid feature in
   the community edition. The menu has View Data, View Structure, Export To File, Copy
   Name, Pin, Hide, "SQL: Create", "SQL: Select Top", Rename, Drop, Truncate, Duplicate
   and Refresh.
3. **Create Table and structure editing:** done. The Structure tab edits columns,
   indexes and foreign keys, and a New Table tab (the sidebar's New button, File > New
   Table) creates tables. Left out on purpose until quadraui has the widgets:
   - column types and foreign key targets are typed, not picked from a list (Beekeeper
     autocompletes them); an index's columns are typed as `a, b DESC`;
   - rows can't be dragged to reorder in the table builder;
   - Create Table from a File (paid) and the MongoDB collection builder.
   The Postgres tests for all of this need a database and weren't run locally (no
   Docker on the development machine); their first run is in CI.
4. **Settings screen:** started. The activity bar's Settings item opens a Settings tab
   with Theme (the family), Appearance (Auto follows the OS, or Light or Dark) and
   Confirm before closing unsaved tabs. They're saved as Beekeeper's own `themeId`,
   `appearance` and `dontConfirmWindowClose`, and the theme applies at the next start.
   Not there yet:
   - fonts and editor options (the fonts are fixed: Inter and JetBrains Mono when
     installed);
   - following the OS while running (`SystemThemeChanged`): Auto reads the OS
     preference when the choice is made or the app starts.
   Beekeeper's own Settings screen isn't in the GPL source (the `settings` tab type has
   no renderer there), so this layout is the fork's own.
5. **Query results extras:** nothing free is left. The Download menu (CSV, Excel, JSON,
   Markdown, and the clipboard copies) is done. The rest, checked against the community
   build:
   - Edit Data on query results is paid (it opens the upgrade dialog);
   - "Download Full Resultset" is paid (the menu item carries the stars icon);
   - Visualize lists the items plugins add, so it waits on a plugin system.
6. **More drivers and connection options**, tested against Beekeeper's GPL clients
   (SQLite, PostgreSQL and MySQL work today; MariaDB, SQL Server and the rest are
   separate drivers still to do).
7. **Visual details** seen in the side-by-sides:
   - Electron frames the inline cell editor in a yellow box around the text;
   - Electron dims the window behind a dialog and uses a red destructive button.
8. **Browser build:** the gateway and wasm route in quadraui's
   `docs/WEB_GATEWAY_PROPOSAL.md`. The service interfaces are already shaped for it.
9. **macOS and Windows native runs** of the fork. Only Linux/GTK and TUI have been
   exercised.

## Open quadraui issues that touch this port

- **#3930:** larger bundled icon set or host-supplied icons (image icons in the
  bindings and TUI are the open part).
- **#3894:** a MenuButton inside a ToolbarStrip Group paints a blank label.
- **#3921:** on TUI, a menu click over the sidebar divider goes to the divider.
- **#3629:** RadioGroup and NumberInput form fields in the bindings (for Settings and
  connection forms).
- **#3274, #3837, #3766, #3261:** the editor items above.
- **#4165–#4169:** above.

## Housekeeping left over

- **quadraui:**
  - delete the stale branches `release-0.27.0` and `sync/main-into-develop-v0.27.0`;
  - the local `node-v0.24.0`/`py-v0.24.0` tags differ from the remote ones (left
    alone).
- **quadraui checkout:** branch `docs-editor-crates-audit` has the user's own
  uncommitted changes. Leave them be.
