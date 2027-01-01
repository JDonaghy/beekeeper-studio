// Drives the upstream Electron app through every parity screen and
// screenshots each into `parity/<screen>/electron.png`, with no human input.
//
// The app is the built `apps/studio` bundle (`pnpm -F beekeeper-studio
// build`), started in upstream's own test mode (`TEST_MODE=1`, the switch its
// Playwright E2E suite uses: it loads the built renderer instead of a dev
// server and keeps its app db in `./tmp` under the working directory). It
// runs on a throwaway `Xvfb` display from a temp working directory and `HOME`,
// so neither the operator's screen nor their real Beekeeper profile is
// touched. Playwright attaches over the Chrome DevTools protocol and steps
// through the screens with the same kinds of locators upstream's
// `apps/studio/e2e` page components use (test ids, roles, visible text).
//
// The window is dark. `--force-dark-mode` makes Electron's `nativeTheme`
// report dark, which Beekeeper's "system" theme follows; `GTK_THEME` alone
// doesn't always take. The page's `prefers-color-scheme` is emulated as
// dark too, and set again before every shot because connecting reloads
// the page. `XDG_CONFIG_HOME` is left alone: pointing it at the temp
// directory makes GTK ignore `GTK_THEME`.

import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { startXvfb } from "./xvfb.ts";
import { placeWindow, sleep, waitForWindow } from "./window.ts";
import { FIXTURE_DB_PATH, REPO_ROOT, SCREENS, WINDOW_HEIGHT, WINDOW_WIDTH, type ScreenId, screenDir } from "./config.ts";

const STUDIO_DIR = path.join(REPO_ROOT, "apps", "studio");
const MAIN_JS = path.join(STUDIO_DIR, "dist", "main.js");
const ELECTRON_BIN = path.join(STUDIO_DIR, "node_modules", "electron", "dist", "electron");
const CDP_PORT = 9333;
const WINDOW_TITLE = "Beekeeper Studio";

type Page = any;

async function connectToApp(): Promise<{ browser: any; page: Page }> {
  const { chromium } = createRequire(path.join(STUDIO_DIR, "package.json"))("playwright");
  const deadline = Date.now() + 60000;
  for (;;) {
    try {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
      for (;;) {
        const page = browser.contexts().flatMap((c: any) => c.pages())[0];
        if (page) return { browser, page };
        if (Date.now() > deadline) throw new Error("Electron exposed no page");
        await sleep(300);
      }
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await sleep(500);
    }
  }
}

const sidebarTable = (page: Page, name: string) =>
  page.locator("span.table-name.truncate", { hasText: name }).first();

export async function captureElectron(log: (msg: string) => void): Promise<void> {
  if (!fs.existsSync(MAIN_JS)) {
    throw new Error(`${MAIN_JS} is missing. Build the Electron app first: \`pnpm -F beekeeper-studio build\` from the repo root.`);
  }
  if (!fs.existsSync(ELECTRON_BIN)) {
    throw new Error(`${ELECTRON_BIN} is missing. Install without ELECTRON_SKIP_BINARY_DOWNLOAD so the Electron binary is downloaded.`);
  }
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "parity-electron-"));
  fs.mkdirSync(path.join(workDir, "tmp"));
  const xvfb = await startXvfb(WINDOW_WIDTH, WINDOW_HEIGHT);
  let child: ChildProcess | null = null;
  let browser: any = null;
  try {
    log(`Starting the Electron app on ${xvfb.display}...`);
    child = spawn(ELECTRON_BIN, [MAIN_JS, "--disable-gpu", "--force-dark-mode", `--remote-debugging-port=${CDP_PORT}`], {
      cwd: workDir,
      env: {
        ...process.env,
        DISPLAY: xvfb.display,
        HOME: workDir,
        TEST_MODE: "1",
        // Test mode turns window close listeners off unless this is set.
        BKS_TEST_WINDOW_CLOSE_LISTENERS: "1",
        ELECTRON_DISABLE_SANDBOX: "1",
        GTK_THEME: "Adwaita:dark",
      },
      stdio: "ignore",
      detached: true,
    });
    const windowId = await waitForWindow(xvfb.display, WINDOW_TITLE, 60000);
    await placeWindow(xvfb.display, windowId, WINDOW_WIDTH, WINDOW_HEIGHT);
    let page: Page;
    ({ browser, page } = await connectToApp());
    await page.emulateMedia({ colorScheme: "dark" });
    await page.getByTestId("new-connection").first().waitFor({ timeout: 30000 });

    const wanted = new Set(SCREENS.filter((s) => s.electron).map((s) => s.id));
    const shoot = async (id: ScreenId) => {
      if (!wanted.has(id)) return;
      log(`Screen: ${id}`);
      // Connecting reloads the page, which drops the emulated colour
      // scheme, so set it again before every shot.
      await page.emulateMedia({ colorScheme: "dark" });
      // The dark theme doesn't always take on the first try; a light shot
      // would compare against the wrong theme, so wait for Beekeeper's own
      // dark-theme class on the body and fail rather than shoot a light one.
      await page.waitForFunction(() => document.body.classList.contains("dark-theme"), undefined, { timeout: 15000 });
      await sleep(800);
      fs.mkdirSync(screenDir(id), { recursive: true });
      await page.screenshot({ path: path.join(screenDir(id), "electron.png"), timeout: 15000 });
    };

    try {
      await page.getByText("Don't show again").click({ timeout: 3000 });
    } catch {
      // The first-run welcome notice doesn't always appear.
    }

    // Connection screen: the fixture saved as a SQLite connection, and selected.
    await page.getByTestId("new-connection").first().click();
    await page.getByTestId("connection-type-sqlite").click();
    await page.getByTestId("connection-type-picker-next").click();
    await page.locator("#Database").fill(FIXTURE_DB_PATH);
    await page.getByPlaceholder("Connection Name").fill("Parity Fixture");
    await page.getByRole("button", { name: "Save" }).click();
    await page.getByText("Connection Saved").waitFor({ timeout: 10000 });
    await page.getByText("Connection Saved").waitFor({ state: "hidden", timeout: 15000 });
    await shoot("connections");

    // Workspace: connected, the query run, `customers` expanded.
    await page.getByRole("button", { name: "Connect" }).click();
    const editor = page.locator("#tab-0").getByRole("textbox");
    await editor.waitFor({ timeout: 30000 });
    await editor.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.type("select * from customers");
    await page.keyboard.press("Escape");
    await page.locator("#tab-0").getByRole("button", { name: "Run" }).click();
    await page.getByRole("gridcell", { name: "Ada Lovelace" }).first().waitFor({ timeout: 15000 });
    await sidebarTable(page, "customers")
      .locator('xpath=ancestor::a//span[contains(@class, "open-close")]')
      .click();
    await page.mouse.move(800, 300);
    await shoot("workspace");

    // Download menu: the query results' Download button, its menu open.
    await page.getByRole("button", { name: "Download" }).first().click();
    await page.getByText("Download as CSV").first().waitFor({ timeout: 5000 });
    await sleep(300);
    await shoot("download-menu");
    await page.keyboard.press("Escape");
    await page.getByText("Download as CSV").first().waitFor({ state: "hidden", timeout: 5000 });

    // Quick search over the workspace.
    await page.keyboard.press("Control+p");
    await page.getByPlaceholder("Quick Search").waitFor({ timeout: 5000 });
    await shoot("quick-search");
    await page.keyboard.press("Escape");

    // Right-click menu on the `customers` table.
    await sidebarTable(page, "customers").click({ button: "right" });
    await page.getByText("View Data").waitFor({ timeout: 5000 });
    await shoot("context-menu");

    // Table tab: `customers` opened as its own tab, through the menu's View Data.
    await page.getByText("View Data").click();
    await sleep(2000);
    await page.mouse.move(800, 300);
    await shoot("table-tab");

    // Structure: the `orders` table's Structure tab, through the menu's View Structure.
    await sidebarTable(page, "orders").click({ button: "right" });
    await page.getByText("View Structure").waitFor({ timeout: 5000 });
    await page.getByText("View Structure").click();
    await page.getByText("Default Value").first().waitFor({ timeout: 15000 });
    await sleep(1000);
    await page.mouse.move(800, 300);
    await shoot("structure");

    // Saved Queries and Run History: the workspace query saved as
    // "Customer list", then each activity-bar panel opened in turn.
    await page.locator(".tab-title", { hasText: "Query #1" }).first().click();
    await page.locator("#tab-0").getByRole("textbox").click();
    await page.keyboard.press("Control+s");
    await page.locator('input[name="title"]').waitFor({ timeout: 5000 });
    await page.keyboard.type("Customer list");
    await page.keyboard.press("Enter");
    await page.getByText("Query Saved").waitFor({ timeout: 10000 });
    await page.getByText("Query Saved").waitFor({ state: "hidden", timeout: 15000 });
    await page.locator('a.nav-item[title="Saved Queries"]').click();
    await page.locator(".sidebar-favorites").getByText("Customer list").waitFor({ timeout: 5000 });
    await page.mouse.move(800, 300);
    await shoot("saved-queries");
    await page.locator('a.nav-item[title="Run History"]').click();
    await page.locator(".sidebar-history").getByText("select * from customers").waitFor({ timeout: 5000 });
    await page.mouse.move(800, 300);
    await shoot("history");

    // Table editing: back on the `customers` tab, a row added with the
    // status bar's + and Grace Hopper's row deleted from its row menu.
    await page.locator(".tab-title", { hasText: "customers" }).first().click();
    await page.locator(".statusbar-actions .btn-flat", { has: page.locator("i.material-icons", { hasText: /^add$/ }) }).first().click();
    await page.getByRole("gridcell", { name: "Grace Hopper" }).first().click({ button: "right" });
    await page.getByText("Delete row").first().click();
    await sleep(500);
    await page.mouse.move(800, 300);
    await shoot("table-editing");

    // Closing that tab with its pending changes: the confirmation.
    await page.locator(".nav-item", { hasText: "customers" }).first().locator(".tab-close").click();
    await page.getByText("You will lose unsaved changes").first().waitFor({ timeout: 5000 });
    await sleep(500);
    await shoot("close-confirm");

    // Export: the sidebar's customers menu, Export To File, Advanced Options open.
    await page.keyboard.press("Escape");
    await page.getByText("You will lose unsaved changes").first().waitFor({ state: "hidden", timeout: 5000 });

    // Editing cells in place: Alan Turing's email changed by a double-click
    // edit, then Katherine Johnson's name left open in its editor.
    await page.getByRole("gridcell", { name: "alan@example.com" }).first().dblclick();
    await page.keyboard.press("End");
    for (let i = 0; i < "@example.com".length; i++) await page.keyboard.press("Backspace");
    await page.keyboard.type(".turing@example.com");
    await page.keyboard.press("Enter");
    await page.getByRole("gridcell", { name: "Katherine Johnson" }).first().dblclick();
    await page.keyboard.press("End");
    await sleep(500);
    await shoot("inline-edit");
    await page.keyboard.press("Escape");
    await page.locator('a.nav-item[title="Database"]').click();
    await sidebarTable(page, "customers").click({ button: "right" });
    await page.getByText("Export To File").first().click();
    await page.locator(".export-modal").getByText("Advanced Options").waitFor({ timeout: 5000 });
    await page.locator(".export-modal").getByText("Advanced Options").click();
    await page.locator(".export-modal").getByText("Chunk size").waitFor({ timeout: 5000 });
    await sleep(500);
    await page.mouse.move(800, 300);
    await shoot("export");

    // Pinned: customers, then orders, pinned from each row's hover pin button.
    await page.keyboard.press("Escape");
    await page.locator(".export-modal").first().waitFor({ state: "hidden", timeout: 5000 });
    for (const name of ["customers", "orders"]) {
      const row = page
        .locator("div.list-item.table-item")
        .filter({ has: page.locator("span.table-name", { hasText: new RegExp(`^${name}$`) }) })
        .first();
      await row.locator("a.list-item-btn").first().hover();
      // The pin button only shows on hover, by CSS that Playwright doesn't
      // count as visible; its handler is on mousedown, which a forced click sends.
      await row.locator(".btn-icon.pin").first().click({ force: true });
      await sleep(300);
    }
    await page.getByText("Pinned").first().waitFor({ timeout: 5000 });
    await page.mouse.move(800, 300);
    await sleep(500);
    await shoot("pinned");

    // Closing the window with an unsaved query tab (the saved "Customer
    // list", edited): the confirmation. Last, since Close Window would end
    // the app.
    await page.locator(".tab-title", { hasText: "Customer list" }).first().click();
    await page.locator("#tab-0").getByRole("textbox").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" ");
    await sleep(300);
    await page.evaluate(() => window.close());
    await page.getByText("Close this window?").first().waitFor({ timeout: 5000 });
    await sleep(500);
    await page.mouse.move(800, 300);
    await shoot("window-close");
  } finally {
    try {
      await browser?.close();
    } catch {
      // Closing a CDP connection to an app that is about to be killed can throw.
    }
    if (child?.pid) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // Already gone.
      }
    }
    await xvfb.stop();
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}
