// Milestone 1 slice of the quadraui NativePlugin prototype
// (scratchpad/quadraui-native-plugin.prototype.ts from the earlier scoping
// pass). Only clipboard is wired here — file dialogs are deliberately out
// of scope for M1:
//
//   quadraui#3239: showFileOpenDialog/showFileSaveDialog/showFolderDialog
//   have no QuiAppActions deferred twin, so they can't be called from
//   inside a registered button-click handler (ReentrantCallError) the way
//   Beekeeper's own Connect buttons would need. M1's Connect field takes a
//   pasted path instead of a picker until that's resolved upstream.
//
// clipboardWriteText/clipboardReadText were verified against the real
// compiled addon in the earlier prototyping smoke test (a genuine OS
// clipboard round-trip, not just type-shape compatibility) — this is the
// same mapping, trimmed to what main.ts actually uses.

interface QuiAppClipboard {
  clipboardWriteText(text: string): void;
  clipboardReadText(): string | null;
}

interface NativeServices {
  clipboard: {
    writeText(text: string): void;
    readText(): string;
  };
}

function createNativeServices(app: QuiAppClipboard): NativeServices {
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
  };
}

module.exports = { createNativeServices };
