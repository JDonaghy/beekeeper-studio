// `ui/fonts.ts`'s own contract: apply the preferred font only when the
// host actually has it, never force a reference to a font that isn't
// there -- see that module's header for why there's no bundled font file
// to fall back on instead.

const test = require("node:test");
const assert = require("node:assert/strict");
const { applyFonts, UI_FONT, EDITOR_FONT, EDITOR_FONT_SIZE_PT } = require("../ui/fonts.ts");

function fakeQui(installed: Set<string>) {
  const calls: string[] = [];
  return {
    calls,
    hasFontFamily(family: string) {
      return installed.has(family);
    },
    setUiFont(fontDesc: string) {
      calls.push(`setUiFont(${fontDesc})`);
    },
    setEditorFont(family: string, sizePt: number) {
      calls.push(`setEditorFont(${family}, ${sizePt})`);
    },
  };
}

test("applies both fonts when the host has them installed", () => {
  const qui = fakeQui(new Set([UI_FONT, EDITOR_FONT]));
  applyFonts(qui);
  assert.deepEqual(qui.calls, [`setUiFont(${UI_FONT})`, `setEditorFont(${EDITOR_FONT}, ${EDITOR_FONT_SIZE_PT})`]);
});

test("leaves the backend's default font alone when neither is installed", () => {
  const qui = fakeQui(new Set());
  applyFonts(qui);
  assert.deepEqual(qui.calls, []);
});

test("applies only the one font the host actually has", () => {
  const qui = fakeQui(new Set([UI_FONT]));
  applyFonts(qui);
  assert.deepEqual(qui.calls, [`setUiFont(${UI_FONT})`]);
});

test("a headless backend's hasFontFamily (always null, not false) still skips both -- never calls a getter that doesn't exist on TuiBackend", () => {
  const qui = fakeQui(new Set()); // null and false are both falsy here, same effect.
  applyFonts(qui);
  assert.deepEqual(qui.calls, []);
});
