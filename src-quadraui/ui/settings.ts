// The Settings tab: what this shell lets the user change, and how those
// choices become a theme. Beekeeper keeps a theme as two settings, `themeId`
// (the family: default, dracula, ...) and `appearance` (auto, light or dark),
// and this fork's themes are named `<family>-<dark|light>`.
//
// The model is pure; the widgets are at the bottom and `main.ts` holds the
// state and the handlers.

import type { ThemeEntry } from "./themes.generated.ts";
import type { SettingsTab } from "./types.ts";

const { getCurrentCtx } = require("@quadraui/node");
const { Column, DropdownField, Form, Text, TextDisplay, ToggleField } = require("@quadraui/node/app");
const { cell } = require("./util.ts");

export type Appearance = "auto" | "light" | "dark";

/** Beekeeper's three, in its order. */
const APPEARANCES: { id: Appearance; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
];

function isAppearance(value: string): value is Appearance {
  return APPEARANCES.some((a) => a.id === value);
}

/** A stored `appearance` that isn't one of the three reads as `auto`. */
function toAppearance(value: string): Appearance {
  return isAppearance(value) ? value : "auto";
}

const SUFFIX = /-(dark|light)$/;

/** The theme families the themes make up, in their order: `default-dark` and `default-light` are `default`, labelled "Default". */
function themeFamilies(themes: readonly ThemeEntry[]): { id: string; label: string }[] {
  const seen = new Map<string, string>();
  for (const theme of themes) {
    const id = theme.id.replace(SUFFIX, "");
    if (!seen.has(id)) seen.set(id, theme.label.replace(/ (Dark|Light)$/, ""));
  }
  return [...seen].map(([id, label]) => ({ id, label }));
}

/** A theme's family and whether it is the dark one; `null` for an id that isn't a theme. */
function splitThemeId(themes: readonly ThemeEntry[], id: string): { family: string; dark: boolean } | null {
  if (!themes.some((t) => t.id === id)) return null;
  return { family: id.replace(SUFFIX, ""), dark: id.endsWith("-dark") };
}

/**
 * The theme a family and appearance stand for: `auto` takes the OS's
 * preference. A family no theme has (Beekeeper may name more than this fork
 * ships) falls back to `default`.
 */
function resolveThemeId(themes: readonly ThemeEntry[], family: string, appearance: Appearance, systemDark: boolean): string {
  const dark = appearance === "auto" ? systemDark : appearance === "dark";
  const wanted = `${family}-${dark ? "dark" : "light"}`;
  if (themes.some((t) => t.id === wanted)) return wanted;
  return `default-${dark ? "dark" : "light"}`;
}

export interface SettingsViewState {
  themes: readonly ThemeEntry[];
  family: string;
  appearance: Appearance;
  confirmWindowClose: boolean;
}

export interface SettingsHandlers {
  onTheme: (family: string) => Promise<void> | void;
  onAppearance: (appearance: Appearance) => Promise<void> | void;
  onConfirmWindowClose: (enabled: boolean) => Promise<void> | void;
}

function renderSettingsTabContent(tab: SettingsTab, state: SettingsViewState, handlers: SettingsHandlers) {
  const compact = getCurrentCtx()?.cellGrid() ?? true;
  const families = themeFamilies(state.themes);
  const fields = [
    DropdownField(
      "Theme",
      families.map((f) => cell(f.label)),
      Math.max(0, families.findIndex((f) => f.id === state.family)),
      { id: `${tab.id}:theme`, onChange: (idx: number) => handlers.onTheme(families[idx].id) },
    ),
    DropdownField(
      "Appearance",
      APPEARANCES.map((a) => cell(a.label)),
      APPEARANCES.findIndex((a) => a.id === state.appearance),
      { id: `${tab.id}:appearance`, onChange: (idx: number) => handlers.onAppearance(APPEARANCES[idx].id) },
    ),
    ToggleField("Confirm before closing unsaved tabs", state.confirmWindowClose, {
      id: `${tab.id}:confirm-close`,
      onChange: (enabled: boolean) => handlers.onConfirmWindowClose(enabled),
    }),
  ];
  const height = fields.length * (compact ? 32 : 52);
  return Column(
    [
      TextDisplay([{ spans: [{ text: " Settings", bold: true }] }], { id: `${tab.id}:heading`, size: compact ? 16 : 40 }),
      Form(fields, { id: `${tab.id}:form`, labelPosition: "Top", size: height }),
      Text("", { size: "EqualShare" }),
    ],
    { size: "EqualShare", padding: compact ? undefined : { x: 24, y: 12 } },
  );
}

/** The one Settings tab. */
function createSettingsTab(): SettingsTab {
  return { kind: "settings", id: "settings", title: "Settings" };
}

module.exports = { APPEARANCES, createSettingsTab, isAppearance, renderSettingsTabContent, resolveThemeId, splitThemeId, themeFamilies, toAppearance };
