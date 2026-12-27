// Side-by-side visual parity between the upstream Electron app and the
// quadraui shell: screenshots of both, plus a TUI text dump of the same
// screens, written under `parity/<screen>/` with a generated
// `parity/index.html` to browse them. See `parity/README.md` for the
// full picture; this file is just the CLI entry point.
//
//     tsx tools/parity-shots/index.ts [--only=quadraui|electron|tui]
//
// Requires the fixture db (`test-data/parity/fixture.sqlite`, built by
// `test-data/parity/build-fixture.mjs` -- already committed, so this is
// only needed after editing the fixture) and, for Electron, a working
// `apps/studio` install (`pnpm install` from the repo root) and a real,
// visible `DISPLAY`.

import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { FIXTURE_DB_PATH, PARITY_DIR } from "./config.ts";
import { writeIndexHtml } from "./index-page.ts";

const execFileAsync = promisify(execFile);

type Target = "quadraui" | "electron" | "tui";
const ALL_TARGETS: Target[] = ["tui", "quadraui", "electron"];

function parseArgs(argv: string[]): Target[] {
  const onlyArg = argv.find((a) => a.startsWith("--only="));
  if (!onlyArg) return ALL_TARGETS;
  const requested = onlyArg.slice("--only=".length).split(",") as Target[];
  for (const t of requested) {
    if (!ALL_TARGETS.includes(t)) throw new Error(`Unknown --only target "${t}" (expected one of ${ALL_TARGETS.join(", ")})`);
  }
  return requested;
}

async function main() {
  const targets = parseArgs(process.argv.slice(2));

  if (!fs.existsSync(FIXTURE_DB_PATH)) {
    throw new Error(
      `Fixture db missing at ${FIXTURE_DB_PATH}. Run \`node test-data/parity/build-fixture.mjs\` first (or check it out -- it's committed).`,
    );
  }

  const log = (prefix: string) => (msg: string) => console.log(`[${prefix}] ${msg}`);

  if (targets.includes("tui")) {
    const { dumpTui } = await import("./tui-dump.ts");
    await dumpTui(log("tui"));
  }
  if (targets.includes("quadraui")) {
    const { captureQuadraui } = await import("./quadraui-driver.ts");
    await captureQuadraui(log("quadraui"));
  }
  if (targets.includes("electron")) {
    const { captureElectron } = await import("./electron-driver.ts");
    await captureElectron(log("electron"));
  }

  await execFileAsync("python3", [path.join(__dirname, "compose.py"), PARITY_DIR]);
  const outPath = writeIndexHtml();
  console.log(`\nWrote ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
