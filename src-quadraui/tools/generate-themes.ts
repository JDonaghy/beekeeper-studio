// Generates `ui/themes.generated.ts` from Beekeeper's own theme stylesheets
// (`apps/studio/public/themes/*/style.css`), so the quadraui shell's palette
// tracks upstream instead of drifting from a hand-copied snapshot.
//
// Run with `npm run generate:themes` from `src-quadraui/` after any of those
// stylesheets (or `apps/studio/src/assets/styles/tokens/{common,semantics}.scss`
// /`component.css`) changes. `tests/themes.test.ts` fails if the checked-in
// output is stale.
//
// Beekeeper's CSS palette is built in three layers, lowest to highest
// precedence, all scoped under `.light-theme`/`.dark-theme`:
//   1. A 12-step `--gray-N`/`--gray-aN` scale plus one scale per named hue
//      (`red`/`orange`/`yellow`/`green`/`blue`/`purple`/`pink`) and an
//      accent scale (`--primary-N`), all generated from each theme's own
//      `--base-*`/`--background` seed colours by the exact same Radix
//      colour-scale algorithm the app itself runs at theme-load time
//      (`apps/studio/src/services/theme/ColorGenerator.ts`, reused
//      unmodified -- see `ThemeCompiler.generateColors` for the reference
//      call sequence this mirrors).
//   2. `tokens/semantics.scss`'s theme-independent aliases from that scale
//      onto semantic names (`--text`, `--border`, `--primary-solid-bg`, ...).
//   3. `tokens/component.css`'s theme-independent aliases from those onto
//      component-level names (`--panel-bg`, `--btn-primary-bg`, ...),
//      which a theme's own stylesheet may override directly (e.g.
//      dracula's `--btn-primary-bg`) -- same precedence as real Beekeeper,
//      since both layers scope to the same selector and the theme's own
//      declarations are applied last here too.
//
// This script resolves that whole cascade per theme/appearance down to
// literal colours, then reads off the handful this fork maps to each
// quadraui `Theme` field (`THEME_FIELD_SOURCES` below).

import * as fs from "node:fs";
import * as path from "node:path";

// `@/services/theme/ColorGenerator.ts` resolves via `apps/studio/tsconfig.json`'s
// `@/*` path (TSX_TSCONFIG_PATH, set by the `generate:themes` script) --
// unmodified GPL code, not copied. It pulls in `colorjs.io`/`bezier-easing`/
// `@radix-ui/colors` from `apps/studio`'s own `node_modules` (an ancestor of
// the file that imports them), not this package's.
type ColorGeneratorCtor = new (options: {
  appearance: "light" | "dark";
  background: string;
  accent?: string;
  gray?: string;
}) => {
  gray: string | undefined;
  generateCss(name: string, accent: string): string;
  generateGrayCss(): string;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ColorGenerator } = require("@/services/theme/ColorGenerator.ts") as { ColorGenerator: ColorGeneratorCtor };
// eslint-disable-next-line @typescript-eslint/no-var-requires
const safeParser = require("postcss-safe-parser");

const REPO_ROOT = path.resolve(__dirname, "../..");
const THEMES_DIR = path.join(REPO_ROOT, "apps/studio/public/themes");
const SEMANTICS_SCSS = path.join(REPO_ROOT, "apps/studio/src/assets/styles/tokens/semantics.scss");
const COMPONENT_CSS = path.join(REPO_ROOT, "apps/studio/src/assets/styles/tokens/component.css");
const FALLBACK_CSS = path.join(REPO_ROOT, "apps/studio/src/assets/styles/tokens/fallback.css");
const OUTPUT_FILE = path.join(__dirname, "../ui/themes.generated.ts");

type Appearance = "light" | "dark";
type VarMap = Map<string, string>;

const HUES = ["red", "orange", "yellow", "green", "blue", "purple", "pink"] as const;

/** One theme stylesheet this fork knows about, and the base label each of its two appearances gets " Dark"/" Light" appended to. */
const THEME_SOURCES: { cssId: string; baseLabel: string }[] = [
  { cssId: "default", baseLabel: "Default" },
  { cssId: "dracula", baseLabel: "Dracula" },
  { cssId: "github", baseLabel: "GitHub" },
  { cssId: "solarized", baseLabel: "Solarized" },
];

// `tokens/semantics.scss` is real SCSS (an `@each` loop over
// `tokens/common.scss`'s `$hues`), not plain CSS -- compiled once up front
// with the project's own `sass`, so this script's alias table tracks the
// loop's output instead of a hand-expanded copy of it. `sass` is a
// dependency of `apps/studio`, not of this package -- resolved the same
// way `services/local-connection-store.ts` resolves `class-validator`,
// since `apps/studio` isn't an ancestor directory of this file.
const studioDir = path.join(REPO_ROOT, "apps/studio");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const sass = require(require.resolve("sass", { paths: [studioDir] }));
const SEMANTICS_CSS: string = sass.compile(SEMANTICS_SCSS).css;
const COMPONENT_CSS_TEXT = fs.readFileSync(COMPONENT_CSS, "utf8");
const FALLBACK_CSS_TEXT = fs.readFileSync(FALLBACK_CSS, "utf8");

/** `ThemeCompiler.readColor`'s own one-level-of-indirection `var(--x)` unwrap, applied to a theme's own declarations only. */
function readBaseColor(vars: VarMap, prop: string): string | undefined {
  const value = vars.get(prop);
  if (value === undefined) return undefined;
  const ref = value.match(/^var\((--[\w-]+)\)$/);
  return ref ? vars.get(ref[1]) : value;
}

/** Every custom property declared on a rule whose selector list contains `.${appearance}-theme`, later declarations winning -- same precedence a browser gives two rules of equal specificity in source order. */
function collectDecls(css: string, appearance: Appearance, into: VarMap): void {
  const selector = `.${appearance}-theme`;
  const root = safeParser(css);
  root.walkRules((rule: { selectors: string[]; nodes: { type: string; prop: string; value: string }[] }) => {
    if (!rule.selectors.includes(selector)) return;
    for (const node of rule.nodes) {
      if (node.type === "decl" && node.prop.startsWith("--")) into.set(node.prop, node.value);
    }
  });
}

/**
 * `tokens/fallback.css`'s own red/orange/yellow/green/blue/purple/pink
 * scales -- the lowest-precedence layer, read only for a hue a theme's own
 * `--base-*` never sets (`default` leaves out every hue but `--base-pink`/
 * `--base-blue`, so `--danger-solid-bg` etc. still need somewhere to
 * resolve). Oddly asymmetric with every other file here: it keys its light
 * values off a bare `body` selector, not `.light-theme` -- the pre-theme
 * baseline CSS paints before any theme class is even applied -- so the
 * light appearance is read off `body` instead of this script's usual
 * `.${appearance}-theme` match.
 */
function collectFallbackDecls(appearance: Appearance, into: VarMap): void {
  const selector = appearance === "light" ? "body" : ".dark-theme";
  const root = safeParser(FALLBACK_CSS_TEXT);
  root.walkRules((rule: { selectors: string[]; nodes: { type: string; prop: string; value: string }[] }) => {
    if (!rule.selectors.includes(selector)) return;
    for (const node of rule.nodes) {
      if (node.type === "decl" && node.prop.startsWith("--")) into.set(node.prop, node.value);
    }
  });
}

/** Parses a bare `--a: 1; --b: 2;` fragment (`ColorGenerator`'s own return shape) by wrapping it in a throwaway rule -- top-level declarations aren't valid CSS on their own. */
function collectFragment(css: string, into: VarMap): void {
  const root = safeParser(`.x{${css}}`);
  for (const node of root.first.nodes) {
    if (node.type === "decl") into.set(node.prop, node.value);
  }
}

/** The generated gray + per-hue + accent scale for one theme/appearance -- `ThemeCompiler.generateColors`'s own call sequence, reused so this script tracks the app's actual palette math instead of a hand-rolled approximation. */
function buildGeneratedScale(themeVars: VarMap, appearance: Appearance): VarMap {
  const scale: VarMap = new Map();
  const colors: Record<string, string | undefined> = {
    accent: readBaseColor(themeVars, "--base-accent"),
    background: readBaseColor(themeVars, "--background") ?? (appearance === "light" ? "#ffffff" : "#121212"),
    gray: readBaseColor(themeVars, "--base-gray"),
    red: readBaseColor(themeVars, "--base-red"),
    orange: readBaseColor(themeVars, "--base-orange"),
    yellow: readBaseColor(themeVars, "--base-yellow"),
    green: readBaseColor(themeVars, "--base-green"),
    blue: readBaseColor(themeVars, "--base-blue"),
    purple: readBaseColor(themeVars, "--base-purple"),
    pink: readBaseColor(themeVars, "--base-pink"),
  };

  let palette;
  try {
    palette = new ColorGenerator({ appearance, background: colors.background as string, accent: colors.accent, gray: colors.gray });
  } catch {
    return scale;
  }
  if (colors.accent) collectFragment(palette.generateCss("primary", colors.accent), scale);
  if (palette.gray) collectFragment(palette.generateGrayCss(), scale);
  for (const hue of HUES) {
    const seed = colors[hue];
    if (seed) collectFragment(palette.generateCss(hue, seed), scale);
  }
  return scale;
}

/** `transparent`, `#rgb[a]`/`#rrggbb[aa]`, or `rgb[a](r, g, b[, a])` -- every literal colour shape this script's inputs actually use -- normalized to 8-digit hex. */
function toHex8(value: string): string {
  const v = value.trim();
  if (v === "transparent") return "#00000000";

  const hex = v.match(/^#([0-9a-fA-F]{3,8})$/);
  if (hex) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4) h = h.split("").map((c) => c + c).join("");
    if (h.length === 6) h += "ff";
    if (h.length !== 8) throw new Error(`Unsupported hex colour: ${value}`);
    return `#${h.toLowerCase()}`;
  }

  const rgb = v.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+))?\s*\)$/);
  if (rgb) {
    const [r, g, b] = [rgb[1], rgb[2], rgb[3]].map((n) => Math.round(Number(n)));
    const a = rgb[4] !== undefined ? Math.round(Number(rgb[4]) * 255) : 255;
    return `#${[r, g, b, a].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  }

  throw new Error(`Unsupported colour value: ${value}`);
}

/** Resolves a raw CSS value to an 8-digit hex colour: follows `var(--x[, fallback])` chains and evaluates the one relative-colour shape these stylesheets use, `rgb(from <colour> r g b / <alpha>)`. */
function resolveValue(vars: VarMap, raw: string, seen: Set<string>): string {
  const varRef = raw.match(/^var\((--[\w-]+)\s*(?:,\s*(.+))?\)$/);
  if (varRef) {
    const [, name, fallback] = varRef;
    if (vars.has(name)) return resolveVar(vars, name, seen);
    if (fallback !== undefined) return resolveValue(vars, fallback.trim(), seen);
    throw new Error(`Unresolved CSS var: ${name}`);
  }

  const relative = raw.match(/^rgb\(from\s+(.+?)\s+r\s+g\s+b\s*\/\s*([\d.]+)\)$/);
  if (relative) {
    const base = toHex8(resolveValue(vars, relative[1].trim(), seen));
    const alpha = Math.round(Number(relative[2]) * 255);
    return `${base.slice(0, 7)}${alpha.toString(16).padStart(2, "0")}`;
  }

  return toHex8(raw);
}

function resolveVar(vars: VarMap, name: string, seen: Set<string>): string {
  if (seen.has(name)) throw new Error(`Cyclic CSS var reference: ${name}`);
  const raw = vars.get(name);
  if (raw === undefined) throw new Error(`Unresolved CSS var: ${name}`);
  seen.add(name);
  return resolveValue(vars, raw, seen);
}

/** 8-digit-hex colour -> `[opaque #rrggbb, alpha 0..1]`, for the quadraui `Theme` fields that pair a colour with its own scalar alpha. */
function splitAlpha(hex8: string): [string, number] {
  const alpha = parseInt(hex8.slice(7, 9), 16) / 255;
  return [hex8.slice(0, 7), alpha];
}

/**
 * Composites a translucent 8-digit-hex colour over an opaque one and returns
 * the opaque result. quadraui's painters use a theme colour's RGB as given
 * and ignore its alpha, so a CSS overlay like `#ffffff1a` (a 10% white tint)
 * would paint solid white. quadraui's own VS Code theme loader flattens the
 * same way (`Color::try_from_hex_over(.., theme.background)`).
 */
function compositeOver(hex8: string, baseHex8: string): string {
  const alpha = parseInt(hex8.slice(7, 9), 16) / 255;
  if (alpha >= 1) return hex8;
  const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  let out = "#";
  for (let i = 0; i < 3; i++) {
    const mixed = Math.round(channel(hex8, i) * alpha + channel(baseHex8, i) * (1 - alpha));
    out += mixed.toString(16).padStart(2, "0");
  }
  return `${out}ff`;
}

/**
 * quadraui `Theme` field -> Beekeeper CSS custom property it carries.
 *
 * Most of these are a direct semantic match (`foreground` <- `--text`,
 * `border_fg` <- `--border`). Where Beekeeper has no dedicated chrome for a
 * quadraui concept (badges, a completion popup, a Kanban board, ...), this
 * reaches for the nearest semantic token instead of leaving quadraui's own
 * default -- `warning_fg`/`lightbulb` both read `--warning-text`, a card's
 * hint colours reuse the flat-badge pair, and so on; each pick is a single
 * var name here, easy to retarget if a better Beekeeper source shows up.
 *
 * `cursor_normal_alpha` has no Beekeeper source (a vim-mode cursor alpha
 * Beekeeper's own CSS never defines) and is left out, so quadraui's own
 * default stands.
 */
const THEME_FIELD_SOURCES: Record<string, string> = {
  accent_bg: "--primary-solid-bg",
  accent_fg: "--primary-text",
  annotation_fg: "--editor-annotation-fg",
  background: "--background",
  badge_blocked: "--danger-solid-bg",
  badge_passed: "--success-solid-bg",
  badge_running: "--info-solid-bg",
  badge_warning: "--warning-solid-bg",
  board_col_header_bg: "--panel-bg",
  board_selected_card_bg: "--bg-active",
  border_fg: "--border",
  bracket_match_bg: "--editor-matchingbracket-bg",
  card_hint_bg: "--badge-flat-bg",
  card_hint_fg: "--badge-flat-fg",
  colorcolumn_bg: "--bg-hover",
  command_line_bg: "--panel-bg",
  command_line_fg: "--panel-fg",
  completion_bg: "--menu-bg",
  completion_border: "--border",
  completion_fg: "--menu-fg",
  completion_selected_bg: "--menu-bg-hover",
  cursor: "--editor-cursor-bg",
  cursorline_bg: "--editor-activeline-bg",
  dap_stopped_bg: "--danger-bg-a",
  diagnostic_error: "--danger-text",
  diagnostic_hint: "--text-muted",
  diagnostic_info: "--info-text",
  diagnostic_warning: "--warning-text",
  diff_added_bg: "--editor-diff-inserted-bg",
  diff_changed_bg: "--info-bg-a",
  diff_padding_bg: "--editor-diff-collapsed-bg",
  diff_removed_bg: "--editor-diff-deleted-bg",
  editor_active_background: "--editor-activeline-bg",
  error_fg: "--danger-text",
  foreground: "--text",
  ghost_text_fg: "--text-muted",
  git_added: "--success-text",
  git_deleted: "--danger-text",
  git_modified: "--warning-text",
  header_bg: "--bg-subtle",
  header_fg: "--text-contrast",
  // quadraui fills a context menu's and a tooltip's body with `hover_bg`,
  // so it takes Beekeeper's opaque menu colour; `--panel-bg-hover` is
  // translucent and let the rows under a menu show through it.
  hover_bg: "--menu-bg",
  hover_border: "--border-hover",
  hover_fg: "--btn-fg-hover",
  inactive_fg: "--text-muted",
  inactive_selected_bg: "--bg-hover",
  indent_guide_active_fg: "--editor-indent-marker-active-bg",
  indent_guide_fg: "--editor-indent-marker-bg",
  // `--input-bg` is literally `transparent` in Beekeeper (inputs show
  // whatever's behind them) -- no use to a backend that must paint
  // something. The query editor is the one input-shaped surface every
  // theme actually paints, so its background stands in.
  input_bg: "--editor-bg",
  lightbulb: "--warning-text",
  line_number_active_fg: "--editor-linenumber-active-fg",
  line_number_fg: "--editor-linenumber-fg",
  link_fg: "--link-fg",
  match_fg: "--text-contrast",
  muted_fg: "--text-muted",
  query_fg: "--text-contrast",
  scrollbar_thumb: "--scrollbar-thumb",
  scrollbar_track: "--scrollbar-track",
  selected_bg: "--bg-active",
  selection: "--selection-bg",
  selection_bg: "--selection-bg",
  separator: "--border-subtle",
  spell_error: "--danger-text",
  surface_bg: "--panel-bg",
  surface_fg: "--panel-fg",
  tab_active_bg: "--tab-active-bg",
  tab_active_fg: "--tab-active-fg",
  tab_bar_bg: "--tabs-header-bg",
  tab_inactive_fg: "--tab-fg",
  // Beekeeper has no "preview tab" (italic-until-clicked) concept of its
  // own -- these fall back to the plain active/inactive tab text colours.
  tab_preview_active_fg: "--tab-active-fg",
  tab_preview_inactive_fg: "--tab-fg",
  title_fg: "--titlebar-fg",
  warning_fg: "--warning-text",
  yank_highlight_bg: "--editor-matchingselection-bg",
};

/** quadraui `Theme` fields whose own scalar alpha sibling is decoded from the colour field's alpha channel rather than given a CSS source of its own. */
const ALPHA_SIBLINGS: Record<string, string> = {
  selection: "selection_alpha",
  yank_highlight_bg: "yank_highlight_alpha",
};

/**
 * Colours this fork paints itself, outside any quadraui `Theme` field:
 * Beekeeper's table view background for a row added, a row marked for
 * deletion and a cell edited. Resolved and composited over the background the same way as
 * the `Theme` fields.
 */
const APP_COLOR_SOURCES: Record<string, string> = {
  table_row_added_bg: "--table-row-added-bg",
  table_row_deleted_bg: "--table-row-deleted-bg",
  table_cell_edited_bg: "--table-cell-edited-bg",
};

export interface GeneratedThemeEntry {
  id: string;
  label: string;
  /** `"#rrggbbaa"` for every colour field; a plain 0..1 fraction for the `_alpha` fields. */
  theme: Record<string, string | number>;
  /** `APP_COLOR_SOURCES` field -> `"#rrggbbaa"`. */
  app: Record<string, string>;
}

function buildTheme(cssId: string, appearance: Appearance): { theme: Record<string, string | number>; app: Record<string, string> } {
  const cssPath = path.join(THEMES_DIR, cssId, "style.css");
  const css = fs.readFileSync(cssPath, "utf8");

  const themeVars: VarMap = new Map();
  collectDecls(css, appearance, themeVars);

  const fallbackVars: VarMap = new Map();
  collectFallbackDecls(appearance, fallbackVars);

  const semanticsVars: VarMap = new Map();
  collectDecls(SEMANTICS_CSS, appearance, semanticsVars);

  const componentVars: VarMap = new Map();
  collectDecls(COMPONENT_CSS_TEXT, appearance, componentVars);

  const generated = buildGeneratedScale(themeVars, appearance);

  // Lowest to highest precedence, mirroring `tokens/index.scss`'s real
  // cascade layers (`fallback`/`semantics` share the unordered "theme"
  // layer; `component` is a later, higher-precedence layer) plus the
  // theme's own unlayered stylesheet (the generated scale and the theme's
  // own declarations alike -- `ThemeCompiler.build` injects the generated
  // scale into that same unlayered sheet), which always wins over either
  // layer regardless of selector specificity. This is why `generated`
  // comes last apart from `themeVars`: semantics.scss's own `$families`
  // table aliases its "primary" family from the *gray* scale (a `--primary-9`
  // of its own, unrelated to `--base-accent`), and the real app always
  // prefers the unlayered, `--base-accent`-derived `--primary-9` this
  // script's `generated` scale carries.
  const merged: VarMap = new Map([...fallbackVars, ...semanticsVars, ...componentVars, ...generated, ...themeVars]);

  const theme: Record<string, string | number> = {};
  const background = compositeOver(resolveVar(merged, THEME_FIELD_SOURCES.background, new Set()), "#000000ff");
  for (const [field, varName] of Object.entries(THEME_FIELD_SOURCES)) {
    const hex8 = resolveVar(merged, varName, new Set());
    const alphaField = ALPHA_SIBLINGS[field];
    if (alphaField) {
      // The colour field itself stays fully opaque (`ff`) -- its alpha
      // lives in `alphaField` alone, not double-applied -- but every
      // colour field in this output is still an 8-digit hex string either
      // way, which `tests/themes.test.ts` relies on.
      const [opaque, alpha] = splitAlpha(hex8);
      theme[field] = `${opaque}ff`;
      theme[alphaField] = Number(alpha.toFixed(4));
    } else {
      theme[field] = compositeOver(hex8, background);
    }
  }
  const app: Record<string, string> = {};
  for (const [field, varName] of Object.entries(APP_COLOR_SOURCES)) {
    app[field] = compositeOver(resolveVar(merged, varName, new Set()), background);
  }
  return { theme, app };
}

function titleCaseAppearance(appearance: Appearance): string {
  return appearance === "light" ? "Light" : "Dark";
}

export function generate(): GeneratedThemeEntry[] {
  const entries: GeneratedThemeEntry[] = [];
  for (const { cssId, baseLabel } of THEME_SOURCES) {
    for (const appearance of ["dark", "light"] as const) {
      entries.push({
        id: `${cssId}-${appearance}`,
        label: `${baseLabel} ${titleCaseAppearance(appearance)}`,
        ...buildTheme(cssId, appearance),
      });
    }
  }
  return entries;
}

export const DEFAULT_THEME_ID = "default-dark";

/** Renders `ui/themes.generated.ts`'s exact text -- shared by the CLI entry point below and `tests/themes.test.ts`'s staleness check, so both always compare the same bytes. */
export function renderModule(entries: GeneratedThemeEntry[]): string {
  const body = entries
    .map((entry) => {
      const fields = Object.entries(entry.theme)
        .map(([k, v]) => `      ${k}: ${typeof v === "number" ? v : JSON.stringify(v)},`)
        .join("\n");
      const app = Object.entries(entry.app)
        .map(([k, v]) => `      ${k}: ${JSON.stringify(v)},`)
        .join("\n");
      return `  {\n    id: ${JSON.stringify(entry.id)},\n    label: ${JSON.stringify(entry.label)},\n    theme: {\n${fields}\n    },\n    app: {\n${app}\n    },\n  },`;
    })
    .join("\n");

  const lines = [
    "// GENERATED FILE -- do not edit by hand.",
    "//",
    "// Run `npm run generate:themes` from `src-quadraui/` after changing any of:",
    "//   - apps/studio/public/themes/*/style.css",
    "//   - apps/studio/src/assets/styles/tokens/{common,semantics}.scss",
    "//   - apps/studio/src/assets/styles/tokens/component.css",
    "// `tests/themes.test.ts` fails if this file is stale. See",
    "// `tools/generate-themes.ts` for the generator and the field mapping.",
    "",
    "export interface ThemeEntry {",
    "  id: string;",
    "  label: string;",
    "  /** quadraui `Theme` field -> `\"#rrggbbaa\"` hex colour, or a plain 0..1 fraction for the `_alpha` fields. */",
    "  theme: Record<string, string | number>;",
    "  /** Colours this fork paints itself, outside any quadraui `Theme` field (`APP_COLOR_SOURCES`). */",
    "  app: AppColors;",
    "}",
    "",
    "export interface AppColors {",
    ...Object.keys(APP_COLOR_SOURCES).map((k) => `  ${k}: string;`),
    "}",
    "",
    `export const DEFAULT_THEME_ID = ${JSON.stringify(DEFAULT_THEME_ID)};`,
    "",
    "export const THEMES: ThemeEntry[] = [",
    body,
    "];",
    "",
  ];
  return lines.join("\n");
}

if (require.main === module) {
  const entries = generate();
  fs.writeFileSync(OUTPUT_FILE, renderModule(entries));
  // eslint-disable-next-line no-console
  console.log(`Wrote ${entries.length} themes to ${path.relative(process.cwd(), OUTPUT_FILE)}`);
}
