// Table export, as Beekeeper's ExportModal and ExportManager do it: the
// sidebar menu's "Export To File" and the table footer's Export open the
// dialog (`ui/export-dialog.ts`); Run hands `DbSession.exportTable` the
// request and a toast follows the export, with Cancel and Hide, then says
// how it ended, with Show on success. tests/local-db.test.ts runs the real
// exporters against SQLite.

const test = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("@quadraui/node/testing");
const { clickButton } = require("./support/click-button.ts");
const { BeekeeperQuadraui } = require("../main.ts");
const {
  defaultExportFileName,
  exportRequest,
  newExportForm,
  withFormatExtension,
} = require("../ui/export-dialog.ts");

import type { ExportOutcome, ExportProgress, ExportRequest } from "../services/db.ts";

type H = ReturnType<typeof harness>;

function fakeConnectionStore() {
  return {
    async list() { return []; },
    async get() { return null; },
    async save(input: unknown) { return { id: 1, ...(input as object) }; },
    async remove() {},
  };
}

/** A session whose exports the test drives: each call is recorded with its progress callback and a way to finish it. */
function exportingDb() {
  const calls: {
    request: ExportRequest;
    progress: (p: ExportProgress) => void;
    finish: (o: ExportOutcome) => void;
    aborted: boolean;
  }[] = [];
  const db = {
    async connect() {
      return {
        async query() { return [{ columns: ["x"], rows: [["ok"]], rowCount: 1 }]; },
        async listTables() { return [{ name: "fruit", schema: null, kind: "table" }]; },
        async listColumns() { return [{ name: "id", dataType: "integer", nullable: false, primaryKey: true }]; },
        async selectTop() { return { columns: ["id"], rows: [[1], [2]], rowCount: 2, totalRows: 2 }; },
        async applyChanges() {},
        exportTable(request: ExportRequest, onProgress?: (p: ExportProgress) => void) {
          let finish!: (o: ExportOutcome) => void;
          const done = new Promise<ExportOutcome>((r) => (finish = r));
          const call = { request, progress: (p: ExportProgress) => onProgress?.(p), finish, aborted: false };
          calls.push(call);
          return { done, abort: () => (call.aborted = true) };
        },
        async close() {},
      };
    },
  };
  return { db, calls };
}

async function workspace(db: unknown) {
  const bq = new BeekeeperQuadraui(110, 45, db, fakeConnectionStore());
  await bq.ready;
  const h = harness(bq.app);
  bq.form.path = "mem";
  clickButton(h, "conn:connect");
  await bq.app.drain(5000);
  h.refresh();
  // Lets the "Connected" toast expire so it covers nothing.
  h.tick(24);
  h.refresh();
  bq.exportDirectory = "/exports";
  const revealed: string[] = [];
  bq.native.revealInFileManager = (p: string) => revealed.push(p);
  return { bq, h, revealed };
}

async function until(h: H, done: () => boolean) {
  for (let i = 0; i < 100 && !done(); i++) {
    await new Promise((r) => setTimeout(r, 10));
    h.refresh();
  }
  assert.ok(done(), "timed out");
}

const onScreen = (h: H, text: string) => () => h.screen().includes(text);

async function openFromSidebar(h: H) {
  h.rightClickText("fruit");
  h.refresh();
  h.clickText("Export To File");
  await until(h, onScreen(h, "Export fruit"));
}

test("Export To File opens Beekeeper's dialog; Run exports the whole table, and Show opens its folder", async () => {
  const { db, calls } = exportingDb();
  const { bq, h, revealed } = await workspace(db);
  try {
    await openFromSidebar(h);
    h.assertText(
      "This will export table rows directly to a file.",
      "File Name",
      "Format",
      "CSV",
      "Output Directory",
      "/exports",
      "Choose",
      "Advanced Options",
      "Run",
    );
    assert.match(bq.exportForm.fileName, /^fruit_export_\d{4}-\d\d-\d\d_\d{6}\.csv$/);
    h.assertNotText("Export filtered view");
    const fileName = bq.exportForm.fileName;

    h.clickText("Run");
    await until(h, () => calls.length === 1);
    assert.deepEqual(calls[0].request, {
      table: "fruit",
      schema: null,
      filters: undefined,
      format: "csv",
      filePath: `/exports/${fileName}`,
      chunkSize: 100,
      deleteOnAbort: true,
      outputOptions: { header: true, delimiter: "," },
    });
    await until(h, onScreen(h, "Exporting table 'fruit'"));
    h.assertText("Hide");

    // Progress arrives outside any event, so its toast shows on the app's next tick.
    calls[0].progress({ exported: 1, total: 2 });
    h.tick(1);
    await until(h, onScreen(h, "(50%) Exporting table 'fruit'"));

    calls[0].finish({ status: "completed", exported: 2 });
    await until(h, () => bq.status === "Export of fruit complete");
    h.tick(1);
    await until(h, onScreen(h, "Show"));
    h.assertNotText("Exporting table 'fruit'");
    h.clickText("Show");
    await until(h, () => revealed.length === 1);
    assert.deepEqual(revealed, [`/exports/${fileName}`]);
  } finally {
    h.close();
  }
});

test("the table footer's Export offers the filtered view, and Run sends the filter", async () => {
  const { db, calls } = exportingDb();
  const { bq, h } = await workspace(db);
  try {
    h.find({ id: "sidebar:tree" }).row("fruit").activate();
    await bq.app.drain(5000);
    h.refresh();
    const tab = bq.tabs[bq.activeTabIndex];
    tab.filterMode = "raw";
    tab.rawFilter = "id > 1";
    h.clickWidget(`${tab.id}:footer:export`);
    await until(h, onScreen(h, "Export fruit (Filtered)"));
    h.assertText("Export filtered view");

    h.clickText("Run");
    await until(h, () => calls.length === 1);
    assert.equal(calls[0].request.filters, "id > 1");
  } finally {
    h.close();
  }
});

test("Cancel on the progress toast aborts the export, and Choose sets the output directory", async () => {
  const { db, calls } = exportingDb();
  const { bq, h } = await workspace(db);
  try {
    bq.native.showFolderDialog = async () => "/picked";
    await openFromSidebar(h);
    h.clickText("Choose");
    await until(h, () => bq.exportForm?.directory === "/picked");
    h.clickText("Run");
    await until(h, () => calls.length === 1);
    assert.ok(calls[0].request.filePath.startsWith("/picked/"));
    assert.equal(bq.exportDirectory, "/picked", "the next dialog starts there");

    await until(h, onScreen(h, "Exporting table 'fruit'"));
    h.clickText("Cancel");
    await until(h, () => calls[0].aborted);
    calls[0].finish({ status: "aborted", exported: 0 });
    await until(h, onScreen(h, "fruit export aborted"));
  } finally {
    h.close();
  }
});

test("a failed export says why", async () => {
  const { db, calls } = exportingDb();
  const { bq, h } = await workspace(db);
  try {
    await openFromSidebar(h);
    h.clickText("Run");
    await until(h, () => calls.length === 1);
    calls[0].finish({ status: "error", exported: 0, error: "EACCES: permission denied" });
    await until(h, () => bq.status === "Export of fruit failed: EACCES: permission denied");
  } finally {
    h.close();
  }
});

test("the dialog's file name, extension and options build the request each format needs", () => {
  const now = new Date(2026, 11, 30, 9, 5, 7);
  assert.equal(defaultExportFileName("orders", "sales", "json", now), "sales_orders_export_2026-12-30_090507.json");
  assert.equal(withFormatExtension("orders_export.csv", "sql"), "orders_export.sql");
  assert.equal(withFormatExtension("orders", "sql"), "orders");

  const form = newExportForm("orders", "sales", [{ field: "id", type: ">", value: "3" }], "/out", now);
  assert.equal(form.filtered, true);
  form.formatIdx = 3;
  form.sqlCreateTable = true;
  assert.deepEqual(exportRequest(form)?.outputOptions, { schema: false, createTable: true, preserveColumnOrder: false });
  assert.deepEqual(exportRequest(form)?.filters, [{ field: "id", type: ">", value: "3" }]);
  form.filtered = false;
  assert.equal(exportRequest(form)?.filters, undefined);
  form.formatIdx = 1;
  form.jsonPrettyprint = true;
  assert.deepEqual(exportRequest(form)?.outputOptions, { prettyprint: true });
  form.formatIdx = 2;
  assert.deepEqual(exportRequest(form)?.outputOptions, {});
  form.chunkSize = 3;
  assert.equal(exportRequest(form)?.chunkSize, 10, "Beekeeper's minimum chunk size");
  form.directory = " ";
  assert.equal(exportRequest(form), null);
});
