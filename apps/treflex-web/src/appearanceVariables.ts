import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";

import type { IWireClientSettings } from "./Infrastructure/settings";
import { fontStack, type ITerminalFont } from "./terminalFont";

type ITerminalFontSettings = Pick<
  IWireClientSettings,
  "fontFamilyCode" | "fontSizeCode" | "fontFamilyTerminal" | "fontSizeTerminal"
>;

type IAppearanceSettings = ITerminalFontSettings &
  Pick<
    IWireClientSettings,
    | "appearanceContrast"
    | "glassOpacity"
    | "fontFamilySans"
    | "fontSizeInterface"
    | "fontFamilyComposer"
    | "fontSizePrompt"
  >;

/**
 * Whether the prompt, code and terminal each have a font of their own. Until someone chooses, a
 * terminal font set before there was a choice keeps them apart.
 */
export const separatesFonts = (chosen: boolean | null, settings: ITerminalFontSettings): boolean =>
  chosen ??
  (settings.fontFamilyTerminal !== DEFAULT_CLIENT_SETTINGS.fontFamilyTerminal ||
    settings.fontSizeTerminal !== DEFAULT_CLIENT_SETTINGS.fontSizeTerminal);

export function terminalFont(
  chosen: boolean | null,
  settings: ITerminalFontSettings,
): ITerminalFont {
  if (separatesFonts(chosen, settings))
    return { Family: settings.fontFamilyTerminal, Size: settings.fontSizeTerminal };
  return {
    Family: settings.fontFamilyCode,
    // The two defaults differ, so an untouched code size leaves the terminal at its own.
    Size:
      settings.fontSizeCode === DEFAULT_CLIENT_SETTINGS.fontSizeCode
        ? DEFAULT_CLIENT_SETTINGS.fontSizeTerminal
        : settings.fontSizeCode,
  };
}

/**
 * The CSS properties for the settings that differ from their defaults; null leaves a property to
 * styles.css, which draws the default. The font size goes on the root, so it scales every rem.
 */
export function appearanceVariables(
  chosen: boolean | null,
  settings: IAppearanceSettings,
  panelAnimation: number | null,
): Record<string, string | null> {
  const { appearanceContrast: contrast, glassOpacity: glass } = settings;
  const boost = Math.max(contrast - 100, 0);
  const contrasts = contrast !== DEFAULT_CLIENT_SETTINGS.appearanceContrast;
  const separate = separatesFonts(chosen, settings);
  const family = (custom: string, fallback: string) =>
    custom.trim() === "" ? null : fontStack(custom, fallback);
  const size = (value: number, standard: number) => (value === standard ? null : `${value}px`);
  return {
    "--appearance-contrast-base": contrasts ? `${Math.min(contrast, 100)}%` : null,
    "--appearance-contrast-boost": contrasts ? `${boost}%` : null,
    "--appearance-contrast-border-boost": contrasts ? `${boost / 4}%` : null,
    "--glass-opacity": glass === DEFAULT_CLIENT_SETTINGS.glassOpacity ? null : `${glass}%`,
    "--glass-blur": glass === 100 ? "0px" : null,
    "--glass-backdrop-filter": glass === 100 ? "none" : null,
    "--font-sans": family(settings.fontFamilySans, "var(--font-sans-default)"),
    "--font-mono": family(settings.fontFamilyCode, "var(--font-mono-default)"),
    "--font-composer": separate ? family(settings.fontFamilyComposer, "var(--font-sans)") : null,
    "font-size": size(settings.fontSizeInterface, DEFAULT_CLIENT_SETTINGS.fontSizeInterface),
    // Set at its default too: the stylesheet's own size follows the interface font.
    "--font-size-prompt": separate ? `${settings.fontSizePrompt}px` : null,
    "--font-size-code": size(settings.fontSizeCode, DEFAULT_CLIENT_SETTINGS.fontSizeCode),
    "--diffs-font-size": size(settings.fontSizeCode, DEFAULT_CLIENT_SETTINGS.fontSizeCode),
    "--panel-animation-duration": panelAnimation === null ? null : `${panelAnimation}ms`,
  };
}

export function applyVariables(root: HTMLElement, variables: Record<string, string | null>): void {
  for (const [name, value] of Object.entries(variables)) {
    if (value === null) root.style.removeProperty(name);
    else root.style.setProperty(name, value);
  }
}
