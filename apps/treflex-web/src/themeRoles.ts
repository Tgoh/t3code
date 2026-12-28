// Follows THEME_EDITOR_ROLE_GROUPS in apps/web/src/components/settings/ThemeEditorPanel.tsx and
// THEME_ROLE_LABELS in ThemeColorPicker.tsx.
import { foldSearchText } from "@t3tools/shared/path";
import type { ThemeColorRole } from "@t3tools/shared/themePalettes";

/** One color the editor offers, and the roles that follow it. */
export interface IColorFamily {
  Label: string;
  Role: ThemeColorRole;
  Roles: readonly ThemeColorRole[];
}

interface IColorGroup {
  Title: string;
  Families: readonly IColorFamily[];
}

const family = (
  label: string,
  role: ThemeColorRole,
  roles: readonly ThemeColorRole[] = [role],
): IColorFamily => ({ Label: label, Role: role, Roles: roles });

const GROUPS: readonly IColorGroup[] = [
  {
    Title: "Foundation",
    Families: [
      family("Background", "canvas", ["canvas", "chrome", "toolbar"]),
      family("Surface", "surface"),
      family("Raised surface", "surfaceRaised"),
      family("Overlay", "surfaceOverlay"),
      family("Text", "text", ["text", "toolbarForeground", "toolbarControlForeground"]),
      family("Muted text", "mutedForeground", [
        "textMuted",
        "mutedForeground",
        "placeholder",
        "secondaryLabel",
        "iconMuted",
        "sidebarMutedForeground",
      ]),
      family("Border", "border", ["border", "toolbarBorder", "sidebarBorder"]),
      family("Input", "input"),
    ],
  },
  {
    Title: "Brand & content",
    Families: [
      family("Subtle surface", "secondary", [
        "secondary",
        "secondaryForeground",
        "muted",
        "toolbarControl",
      ]),
      family("Highlight surface", "accentSurface", [
        "accentSurface",
        "accentSurfaceForeground",
        "toolbarControlHover",
      ]),
      family("Accent", "accent", [
        "accent",
        "accentForeground",
        "focus",
        "update",
        "updateForeground",
        "updateSurface",
        "terminalCursor",
      ]),
      family("Action", "messageAction", [
        "messageAction",
        "messageActionForeground",
        "messageActionHover",
      ]),
      family("Message surface", "messageSurface", ["messageSurface", "messageForeground"]),
      family("Code surface", "codeBackground", ["codeBackground", "codeForeground"]),
    ],
  },
  {
    Title: "Search",
    Families: [
      family("Search matches", "searchMatchBackground", [
        "searchMatchBackground",
        "searchMatchForeground",
      ]),
      family("Current match", "searchMatchActiveBackground", [
        "searchMatchActiveBackground",
        "searchMatchActiveForeground",
      ]),
    ],
  },
  {
    Title: "Context",
    Families: [
      family("Sidebar background", "sidebar", ["sidebar", "sidebarForeground"]),
      family("Sidebar controls", "sidebarControlSurface"),
      family("Sidebar selection", "sidebarRowSelected", [
        "sidebarRowHover",
        "sidebarRowActive",
        "sidebarRowSelected",
      ]),
      family("Terminal background", "terminalBackground", [
        "terminalBackground",
        "terminalForeground",
        "terminalSelection",
        "terminalScrollbar",
        "terminalScrollbarHover",
      ]),
    ],
  },
  {
    Title: "Status",
    Families: [
      family("Error", "error", ["error", "errorForeground", "errorSurface"]),
      family("Warning", "warning", ["warning", "warningForeground", "warningSurface"]),
    ],
  },
];

const FAMILY_OF = new Map(
  GROUPS.flatMap((group) => group.Families).flatMap((held) =>
    held.Roles.map((role) => [role, held] as const),
  ),
);

const ROLE_LABELS: Partial<Record<ThemeColorRole, string>> = {
  canvas: "Background",
  toolbar: "Toolbar background",
  toolbarForeground: "Toolbar text",
  toolbarBorder: "Toolbar border",
  toolbarControl: "Toolbar control",
  toolbarControlForeground: "Toolbar control text",
  toolbarControlHover: "Toolbar control hover",
  accent: "Accent color",
  errorForeground: "Error text",
  errorSurface: "Error background",
  warningForeground: "Warning text",
  warningSurface: "Warning background",
  updateForeground: "Update text",
  updateSurface: "Update background",
};

export function roleLabel(role: ThemeColorRole): string {
  return (
    ROLE_LABELS[role] ??
    role.replace(/([A-Z])/g, " $1").replace(/^./, (character) => character.toUpperCase())
  );
}

/** The editor's color a role belongs to; a few roles have none. */
export const familyOf = (role: ThemeColorRole): IColorFamily | null => FAMILY_OF.get(role) ?? null;

export const familyLabel = (role: ThemeColorRole): string =>
  familyOf(role)?.Label ?? roleLabel(role);

/** The colors whose name, or that of a role following them, holds the search. */
export function searchColors(search: string): IColorGroup[] {
  const query = foldSearchText(search.trim());
  return GROUPS.map((group) => ({
    ...group,
    Families: group.Families.filter((held) =>
      foldSearchText([held.Label, ...held.Roles.map(roleLabel)].join(" ")).includes(query),
    ),
  })).filter((group) => group.Families.length > 0);
}
