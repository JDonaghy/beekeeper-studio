// clipboardWriteText/clipboardReadText were verified against the real
// compiled addon in the earlier prototyping smoke test (a genuine OS
// clipboard round-trip, not just type-shape compatibility) — this is the
// same mapping, trimmed to what main.ts actually uses.
//
// showFileOpenDialog wraps `QuiAppActions.showFileOpenDialog` (quadraui's
// deferred-queue twin of the file-open dialog, safe to call from inside a
// registered button-click handler -- the direct `QuiApp.showFileOpenDialog`
// would raise `ReentrantCallError` there) in a Promise, so main.ts's Browse
// handler can `await` it the same way it awaits a `DbService` call.

interface QuiAppClipboard {
  clipboardWriteText(text: string): void;
  clipboardReadText(): string | null;
}

interface QuiAppFileDialogs {
  showFileOpenDialog(
    title: string | null,
    initialDir: string | null,
    filters: Array<[string, string[]]> | null,
    callback: (path: unknown) => unknown,
  ): void;
}

interface NativeServices {
  clipboard: {
    writeText(text: string): void;
    readText(): string;
  };
  /** Resolves with the chosen path, or `null` if the dialog was cancelled. */
  showFileOpenDialog(options?: { title?: string; initialDir?: string; filters?: Array<[string, string[]]> }): Promise<string | null>;
}

function createNativeServices(app: QuiAppClipboard, actions: QuiAppFileDialogs): NativeServices {
  return {
    clipboard: {
      writeText(text: string): void {
        app.clipboardWriteText(text);
      },
      readText(): string {
        // Electron's clipboard.readText() returns '' on an empty clipboard,
        // not null/undefined — match that so callers don't need to
        // null-check.
        return app.clipboardReadText() ?? "";
      },
    },
    showFileOpenDialog(options = {}): Promise<string | null> {
      return new Promise((resolve) => {
        actions.showFileOpenDialog(options.title ?? null, options.initialDir ?? null, options.filters ?? null, (path) => {
          resolve((path as string | null | undefined) ?? null);
        });
      });
    },
  };
}

module.exports = { createNativeServices };
