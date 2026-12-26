// Writes one saved connection into the app db a `tsx main.ts --native`
// (or an Electron) process started with the same `HOME` will read on
// launch -- run before that process starts so its connections screen
// already lists the fixture, with nothing to type.
//
//     tsx tools/parity-shots/seed-connection.ts <name> <sqliteFixturePath>
//
// Honours `HOME` the same way `electron-shim.ts`'s `getPath("userData")`
// does, so pointing `HOME` at a throwaway directory keeps this out of the
// real `~/.beekeeper-quadraui`.

const { createLocalConnectionStore, closeAppDb } = require("../../services/local-connection-store.ts");

async function main() {
  const [name, fixturePath] = process.argv.slice(2);
  if (!name || !fixturePath) {
    console.error("usage: tsx seed-connection.ts <name> <sqliteFixturePath>");
    process.exit(1);
  }
  const store = createLocalConnectionStore();
  await store.save({ name, driver: "sqlite", rememberPassword: false, path: fixturePath });
  await closeAppDb();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
