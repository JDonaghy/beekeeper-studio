// Every codicon name `ui/icons.ts` hands out must be one of @quadraui/node's
// own bundled set (`codicon_names::NAMES`) -- an unbundled name fails the
// whole render with a decode error (see `ui/icons.ts`'s own header). This
// renders each one for real through the headless backend instead of trusting
// the name was checked by hand, so a future quadraui bump that drops one
// fails this test instead of every real screen that uses it.

const test = require("node:test");
const assert = require("node:assert/strict");
const { App, Column, Button } = require("@quadraui/node/app");
const { ACTIVITY_BAR_ICONS, CONNECTION_TYPE_ICONS, SCHEMA_OBJECT_ICONS, ROUTINE_TYPE_ICONS, TAB_ICONS, ACTION_ICONS } =
  require("../ui/icons.ts");

function allIcons(): { name: string; icon: { codicon: string; fallback: string } }[] {
  const groups: Record<string, Record<string, { codicon: string; fallback: string }>> = {
    ACTIVITY_BAR_ICONS,
    CONNECTION_TYPE_ICONS,
    SCHEMA_OBJECT_ICONS,
    ROUTINE_TYPE_ICONS,
    TAB_ICONS,
    ACTION_ICONS,
  };
  const out: { name: string; icon: { codicon: string; fallback: string } }[] = [];
  for (const [groupName, group] of Object.entries(groups)) {
    for (const [key, icon] of Object.entries(group)) {
      out.push({ name: `${groupName}.${key}`, icon });
    }
  }
  return out;
}

test("every icon.codicon in ui/icons.ts is a bundled codicon name", () => {
  for (const { name, icon } of allIcons()) {
    assert.doesNotThrow(() => {
      new App(40, 10, { view: () => Column([Button("x", { icon })], {}) });
    }, `${name}'s codicon ${JSON.stringify(icon.codicon)} isn't a bundled codicon name`);
  }
});

test("every icon has a non-empty fallback, except a plain column's (no PK badge)", () => {
  for (const { name, icon } of allIcons()) {
    if (name === "SCHEMA_OBJECT_ICONS.column") continue;
    assert.ok(icon.fallback.length > 0, `${name} has no fallback text`);
  }
});
