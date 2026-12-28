# Visual parity: Electron vs. the quadraui shell

Screenshots of the upstream Electron app and the quadraui shell on the same
screens, against the same database, plus a text dump of the quadraui shell's
TUI rendering. Every visual-parity change is checked against this output:
capture, compare, change, capture again.

## Running it

From `src-quadraui/`:

```sh
npm run parity-shots                          # TUI dump, quadraui, Electron
npm run parity-shots -- --only=quadraui,tui   # skip Electron
```

It writes, per screen:

- `parity/<screen>/electron.png` and `parity/<screen>/quadraui.png`, 1280x800;
- `parity/<screen>/compare.png`, the two side by side and labelled: the one
  image to look at when comparing a screen;
- `parity/<screen>/tui.txt`, the TUI frame;

and regenerates `parity/index.html` (open it in a browser) from whatever is on
disk, so an `--only=quadraui` run still shows Electron's shots from an earlier
run. Nothing needs a person: both apps run on throwaway `Xvfb` displays, and a
full run takes under a minute.

### Prerequisites

- `Xvfb` and `xdotool` on `PATH`.
- Python 3 with Pillow (`pip install pillow`), used to grab the quadraui window
  and to compose `compare.png`.
- For Electron: a root `pnpm install` *without* `ELECTRON_SKIP_BINARY_DOWNLOAD`
  (so the Electron binary is downloaded), then `pnpm -F beekeeper-studio build`
  from the repo root (writes `apps/studio/dist/`). Rebuild after pulling
  upstream changes.

Both apps open `test-data/parity/fixture.sqlite`: five customers, eight orders,
and a `recent_orders` view joining them. `test-data/parity/build-fixture.mjs`
built it; re-run that script and commit the result if the fixture needs to
change.

### The screens

| Screen | State |
| --- | --- |
| `connections` | One saved connection (the fixture, SQLite), selected, its form showing |
| `workspace` | Connected; `customers` expanded in the sidebar; a query tab has run `select * from customers` |
| `table-tab` | `customers` open as its own table tab |
| `quick-search` | The quick-search overlay open over the workspace |
| `context-menu` | The right-click menu on `customers` in the sidebar |

`tools/parity-shots/config.ts` lists them; add a screen there and in both
drivers.

### quadraui

`scenes.ts` drives a fresh `BeekeeperQuadraui` to each screen in-process
through `@quadraui/node/testing` (widget ids and visible text, never pixel
positions), with an in-memory connection store seeded with the fixture, so no
real app db is touched. The TUI dump (`tui-dump.ts`) writes the harness frame;
the native capture (`quadraui-driver.ts`) runs `scene.ts <screen>`, which
drives the same steps and then opens the native window, and grabs it once two
consecutive frames are identical.

### Electron

`electron-driver.ts` starts the built `apps/studio` bundle in upstream's own
test mode (`TEST_MODE=1`, as its Playwright E2E suite does), from a temp
working directory and `HOME`, with a dark system theme. Playwright attaches
over the Chrome DevTools protocol and walks the screens with the same kinds of
locators `apps/studio/e2e/pageComponents` uses: it saves the fixture as a new
SQLite connection, connects, runs the query, expands the table, opens quick
search and the context menu, and opens the table tab through View Data.
`apps/studio` is run as built, never modified.

## Differences that aren't bugs

- **Font rendering.** Chromium's shaping and antialiasing differ from
  quadraui's renderer, so text looks subtly different even where layout
  matches.
- **Window chrome.** Electron draws its own title bar (logo, menus, window
  buttons) inside the page; the quadraui window has a menu bar but no title
  bar, and neither shot includes OS decorations.
- **Edition notices.** Upstream's free edition shows "Upgrade" prompts the
  fork doesn't reproduce.
