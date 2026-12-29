// `ui/util.ts`'s `timeAgo` against the library Beekeeper's sidebar uses
// (`javascript-time-ago`, en-US, its default style), loaded from
// `apps/studio`'s own dependencies, over ages from now to six years back.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createRequire } = require("node:module");
const { timeAgo } = require("../ui/util.ts");

const studioRequire = createRequire(path.resolve(__dirname, "../../apps/studio/package.json"));
const TimeAgo = studioRequire("javascript-time-ago");
const en = studioRequire("javascript-time-ago/locale/en");

test("timeAgo words every age the way javascript-time-ago does", () => {
  const Lib = TimeAgo.default ?? TimeAgo;
  Lib.addDefaultLocale(en.default ?? en);
  const lib = new Lib("en-US");
  const now = Date.UTC(2026, 5, 1);
  const mismatches: string[] = [];
  const HOUR = 3600;
  const DAY = 24 * HOUR;
  for (let s = 0; s < 6 * 365 * DAY; s += s < 2 * HOUR ? 7 : s < 120 * DAY ? 337 : 7919) {
    const expected = lib.format(now - s * 1000, { now });
    const actual = timeAgo(now - s * 1000, now);
    if (expected !== actual) mismatches.push(`${s}s: expected ${expected}, got ${actual}`);
  }
  assert.deepEqual(mismatches.slice(0, 10), []);
});

test("a time in the future reads just now", () => {
  assert.equal(timeAgo(2_000_000, 1_000_000), "just now");
});
