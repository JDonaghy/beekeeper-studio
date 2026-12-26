// Fails if `ui/themes.generated.ts` is stale against Beekeeper's own theme
// stylesheets -- re-runs `tools/generate-themes.ts`'s generator in-memory
// and diffs its output against the checked-in file's exact bytes, so a
// `style.css`/`semantics.scss`/`component.css` change with no re-run of
// `npm run generate:themes` fails CI instead of silently drifting.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { generate, renderModule } = require("../tools/generate-themes.ts");

const OUTPUT_FILE = path.join(__dirname, "../ui/themes.generated.ts");

test("ui/themes.generated.ts matches a fresh run of the generator", () => {
  const fresh = renderModule(generate());
  const committed = fs.readFileSync(OUTPUT_FILE, "utf8");
  assert.equal(
    fresh,
    committed,
    "ui/themes.generated.ts is stale -- run `npm run generate:themes` from src-quadraui/ and commit the result",
  );
});

test("every generated theme covers the same set of fields", () => {
  const entries = generate();
  assert.ok(entries.length > 0);
  const fields = Object.keys(entries[0].theme).sort();
  for (const entry of entries) {
    assert.deepEqual(Object.keys(entry.theme).sort(), fields, `${entry.id} has a different field set`);
  }
});

test("every colour field is an 8-digit hex string and every _alpha field is a 0..1 number", () => {
  const entries = generate();
  for (const entry of entries) {
    for (const [field, value] of Object.entries(entry.theme)) {
      if (field.endsWith("_alpha")) {
        assert.equal(typeof value, "number", `${entry.id}.${field}`);
        assert.ok((value as number) >= 0 && (value as number) <= 1, `${entry.id}.${field} out of range: ${value}`);
      } else {
        assert.match(value as string, /^#[0-9a-f]{8}$/, `${entry.id}.${field}`);
      }
    }
  }
});
