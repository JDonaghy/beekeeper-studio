# Visual parity: Electron vs. the quadraui shell

Side-by-side screenshots of the upstream Electron app and the quadraui
shell, for the same screens against the same database, plus a text dump
of the quadraui shell's TUI rendering of the same screens. Every later
visual-parity issue is checked against this output.

## Running it

From `src-quadraui/`:

```sh
npm run parity-shots            # everything: TUI dump, quadraui, Electron
npm run parity-shots -- --only=quadraui,tui   # skip Electron
```

This writes `parity/<screen>/{electron,quadraui}.png`, `parity/<screen>/tui.txt`,
and regenerates `parity/index.html` (open it in a browser) from whatever
exists on disk, so an `--only=quadraui` run still includes Electron's
screenshots from an earlier one.

Both apps open `test-data/parity/fixture.sqlite`: five customers, eight
orders, and a `recent_orders` view joining them (`test-data/parity/build-
fixture.mjs` built it; re-run that script, then commit the result, if the
fixture itself needs to change -- `parity-shots` itself doesn't regenerate
it).

### What each screen needs set up

| Screen | Setup |
| --- | --- |
| Connection screen | App just launched, one saved connection (the fixture) listed, nothing selected |
| Workspace | Connected; sidebar's `customers` table expanded; a query tab has run `select * from customers` and shows its rows |
| Table tab | `customers` opened from the sidebar as its own tab, showing a page of rows |
| Quick search open | The quick-search/command palette overlay open over the workspace |
| Right-click menu on a table | A right-click on the `customers` sidebar row, with its context menu open |

### quadraui: fully automated

`quadraui-driver.ts` seeds a saved connection straight into a throwaway
app db (`seed-connection.ts`, via `HOME` pointed at a temp directory --
never your real `~/.beekeeper-quadraui`), launches `tsx main.ts --native`
on its own headless `Xvfb` display sized to the window, and clicks/types
its way to each screen through `xdotool`. No human needed; nothing on
your real desktop is touched.

The quadraui shell doesn't have quick search or a sidebar context menu
yet (M1's scope -- see `src-quadraui/main.ts`'s own doc comment and
`ui/sidebar.ts`), so those two screens only get an Electron screenshot
and a note in the index page, not a missing quadraui one.

### Electron: launched for you, driven by you

`electron-driver.ts` isolates `apps/studio`'s own profile (`HOME`/
`XDG_CONFIG_HOME` pointed at a temp directory, same reasoning as above)
and starts `pnpm -F beekeeper-studio electron:serve` on your **real**
`DISPLAY` -- the window actually appears on your screen, because three of
its five screens need a human driving it: this script has no way to
tune or verify pixel coordinates against the real Vue app's layout the
way `quadraui-driver.ts` does against its own (and `apps/studio` isn't
something this tool changes to make capturing easier -- see the root
`CLAUDE.md`). It automates what's generic and keyboard-only (launch,
window placement, Quick Search's `Ctrl+P` accelerator) and otherwise
prints what to click and waits for Enter before each screenshot.

`apps/studio` needs to already build in your environment (`pnpm install`
from the repo root; `pnpm -F beekeeper-studio electron:serve` starting
cleanly on its own is worth confirming once before running this).

### The TUI dump

`tui-dump.ts` drives the exact same `BeekeeperQuadraui` shell in-process,
through `@quadraui/node/testing`'s `harness` (the same one `tests/
shell.test.ts` uses), and writes `harness.screen()`'s text frame. No
display, process spawn, or pixel tuning involved -- the one capture here
that can't go stale the way the native driver's hardcoded coordinates can.
It runs in-process, so there's no child to point `HOME` at a temp
directory the way the other two drivers do -- instead it constructs the
shell with a throwaway in-memory connection store, pre-seeded with the
same "Parity Fixture" row, and never opens a real app db at all.

## Known differences that aren't bugs

- **Font rendering.** Electron/Chromium's font shaping and antialiasing
  differ from quadraui's own renderer; text looks subtly different even
  when it's pixel-identical in content.
- **Shadows and rounding.** Electron's Vue components use CSS
  box-shadows and border-radius; quadraui's widgets render flat,
  rectangular panels. Expect this on every screen, not just one.
- **Window chrome.** Neither screenshot includes OS window
  decorations -- both are cropped to the app's own content area.

## Known limitations of this tool

- The quadraui driver's click coordinates are tuned against one specific
  render (one saved connection, one table, `WINDOW_WIDTH`x`WINDOW_HEIGHT`
  -- see `tools/parity-shots/config.ts`). A layout change that moves the
  connections list, the SQL editor, or the sidebar's first row needs
  these re-tuned; there's no id-based alternative from outside the
  process the way the TUI dump gets from `harness`.
- The Electron driver can only automate what's keyboard-driven; the rest
  is a human following on-screen prompts, by design (see above).
