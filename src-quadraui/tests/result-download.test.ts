// The query results' Download menu: each download writes Beekeeper's file
// through a save dialog, each copy puts Beekeeper's text on the clipboard,
// and both menus on the query tab open where their button painted.

const { clickButton } = require("./support/click-button.ts");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { harness } = require("@quadraui/node/testing");
const { BeekeeperQuadraui } = require("../main.ts");
const { downloadContents, downloadFileName, downloadTitle } = require("../ui/result-download.ts");

function fakeConnectionStore() {
  return {
    async list() { return []; },
    async get() { return null; },
    async save(input: unknown) { return { id: 1, ...(input as object) }; },
    async remove() {},
  };
}

/** A `DbService` whose every query returns the same two people. */
function fakeDb() {
  return {
    async connect() {
      return {
        async query() {
          return [{ columns: ["id", "name"], rows: [[1, 'Ada "A"'], [2, null]], rowCount: 2 }];
        },
        async listTables() { return []; },
        async listColumns() { return []; },
        async close() {},
      };
    },
  };
}

async function withResults(run: (bq: any, h: any) => Promise<void>) {
  const bq = new BeekeeperQuadraui(100, 45, fakeDb(), fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  try {
    bq.form.path = "mem";
    clickButton(h, "conn:connect");
    await bq.app.drain(5000);
    // Lets the "Connected" toast expire so it covers nothing.
    h.tick(24);
    h.refresh();
    bq.tabs[0].doc.setText("select * from people");
    h.clickText("Run");
    await bq.app.drain(5000);
    h.refresh();
    await run(bq, h);
  } finally {
    h.close();
  }
}

/** Where `text` first appears on screen, as a row and column, or `null`. */
function locate(h: any, text: string): { row: number; col: number } | null {
  const lines: string[] = h.screen().split("\n");
  for (let row = 0; row < lines.length; row++) {
    const col = lines[row].indexOf(text);
    if (col >= 0) return { row, col };
  }
  return null;
}

/** Opens the Download menu from the results footer and picks `label`. */
async function pick(bq: any, h: any, label: string) {
  h.clickText("Download");
  h.refresh();
  h.assertText("Download as CSV", "Download as Excel", "Download as JSON", "Download as Markdown", "Copy to Clipboard (TSV / Excel)");
  h.clickText(label);
  await bq.app.drain(5000);
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 10));
    h.tick(1);
  }
  h.refresh();
}

test("the Download menu opens above its button in the results footer, and leaves the button showing", async () => {
  await withResults(async (_bq, h) => {
    const button = locate(h, "Download");
    assert.ok(button, "Download shows under the results");
    h.clickText("Download");
    h.refresh();
    const first = locate(h, "Download as CSV");
    const last = locate(h, "Copy to Clipboard (TSV / Excel)");
    assert.ok(first && last, "the menu opened");
    // The footer sits at the bottom, so the menu flips above the button.
    assert.ok(last.row < button.row, `menu's last item row ${last.row} above button row ${button.row}`);
    assert.ok(button.row - first.row <= 10, `menu row ${first.row} near button row ${button.row}`);
    assert.ok(Math.abs(first.col - button.col) <= 30, `menu col ${first.col} near button col ${button.col}`);
    const lines: string[] = h.screen().split("\n");
    assert.equal(lines[button.row].slice(button.col, button.col + "Download".length), "Download", "the button isn't covered");
  });
});

test("the Run chevron's menu opens under the chevron, not over it", async () => {
  await withResults(async (_bq, h) => {
    const chevron = locate(h, "\u25be");
    assert.ok(chevron, "the Run chevron shows");
    h.clickText("\u25be");
    h.refresh();
    const item = locate(h, "Run current");
    assert.ok(item, "the menu opened");
    assert.ok(item.row > chevron.row && item.row - chevron.row <= 3, `menu row ${item.row} just under chevron row ${chevron.row}`);
    const lines: string[] = h.screen().split("\n");
    assert.equal(lines[chevron.row][chevron.col], "\u25be", "the chevron isn't covered");
  });
});

test("Download as CSV saves Beekeeper's CSV where the save dialog says", async () => {
  await withResults(async (bq, h) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bq-download-"));
    let asked: any = null;
    bq.native.showFileSaveDialog = async (options: any) => {
      asked = options;
      return path.join(dir, options.initialFilename);
    };
    await pick(bq, h, "Download as CSV");
    assert.match(asked.initialFilename, /^query_results-\d{4}-\d{2}-\d{2}_\d{5,6}\.csv$/);
    assert.deepEqual(asked.filters, [["CSV", ["csv"]]]);
    const written = fs.readFileSync(path.join(dir, asked.initialFilename), "utf8");
    assert.equal(written, '"id","name"\n"1","Ada ""A"""\n"2",""');
    h.assertText(`Saved ${asked.initialFilename}`);
  });
});

test("Download as Excel writes a workbook, and a cancelled save writes nothing", async () => {
  await withResults(async (bq, h) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bq-download-"));
    bq.native.showFileSaveDialog = async (options: any) => path.join(dir, options.initialFilename);
    await pick(bq, h, "Download as Excel");
    const [file] = fs.readdirSync(dir);
    assert.match(file, /\.xlsx$/);
    assert.equal(fs.readFileSync(path.join(dir, file)).subarray(0, 2).toString(), "PK");
    bq.native.showFileSaveDialog = async () => null;
    await pick(bq, h, "Download as JSON");
    assert.deepEqual(fs.readdirSync(dir), [file]);
  });
});

test("Copy to Clipboard puts Beekeeper's TSV, JSON and Markdown on the clipboard", async () => {
  await withResults(async (bq, h) => {
    const copied: string[] = [];
    bq.native.clipboard.writeText = (text: string) => copied.push(text);
    await pick(bq, h, "Copy to Clipboard (TSV / Excel)");
    await pick(bq, h, "Copy to Clipboard (JSON)");
    await pick(bq, h, "Copy to Clipboard (Markdown)");
    assert.deepEqual(copied, [
      '"id"\t"name"\r\n"1"\t"Ada ""A"""\r\n"2"\t',
      '[{"id":1,"name":"Ada \\"A\\""},{"id":2,"name":null}]',
      '| id | name    |\n| -- | ------- |\n| 1  | Ada "A" |\n| 2  |         |',
    ]);
  });
});

test("a saved query names its download after itself, and JSON and Markdown follow Beekeeper", async () => {
  assert.equal(downloadFileName(downloadTitle("Monthly Report"), "json", new Date(2026, 11, 30, 17, 5, 9)), "monthly_report-2026-12-30_50509.json");
  const result = { columns: ["id", "name"], rows: [[1, null]], rowCount: 1 };
  assert.equal(await downloadContents(result, "json", "x"), '[\n  {\n    "id": 1,\n    "name": null\n  }\n]');
  assert.equal(await downloadContents(result, "md", "x"), "| id | name |\n| -- | ---- |\n| 1  |      |");
});
