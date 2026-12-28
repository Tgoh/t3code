import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { appearanceVariables, separatesFonts, terminalFont } from "./appearanceVariables";

const settings = (patch: Partial<typeof DEFAULT_CLIENT_SETTINGS> = {}) => ({
  ...DEFAULT_CLIENT_SETTINGS,
  ...patch,
});
const changed = (
  chosen: boolean | null,
  patch: Partial<typeof DEFAULT_CLIENT_SETTINGS>,
  panelAnimation: number | null = null,
) =>
  Object.fromEntries(
    Object.entries(appearanceVariables(chosen, settings(patch), panelAnimation)).filter(
      ([, value]) => value !== null,
    ),
  );

describe("appearance settings", () => {
  it("leaves every variable to the stylesheet until a setting changes", () => {
    expect(changed(null, {})).toEqual({});
    expect(terminalFont(null, settings())).toEqual({ Family: "", Size: 12 });
  });

  it("turns the panels' slide off only for a chosen 0, not stock's stored one", () => {
    expect(changed(null, { panelAnimationDurationMs: 0 })).toEqual({});
    expect(changed(null, {}, 0)).toEqual({ "--panel-animation-duration": "0ms" });
  });

  it("keeps a terminal font set before fonts could be shared", () => {
    const held = settings({ fontSizeTerminal: 16, fontFamilyCode: "Menlo" });
    expect(separatesFonts(null, held)).toBe(true);
    expect(terminalFont(null, held)).toEqual({ Family: "", Size: 16 });
    expect(terminalFont(false, held)).toEqual({ Family: "Menlo", Size: 12 });
    expect(terminalFont(false, settings({ fontSizeCode: 15 }))).toEqual({ Family: "", Size: 15 });
  });

  it("uses the prompt's own font only while fonts are separate", () => {
    const own = { fontFamilyComposer: "Fira Code", fontSizePrompt: 18 };
    expect(changed(false, own)).toEqual({});
    expect(changed(true, own)).toEqual({
      "--font-composer": '"Fira Code", var(--font-sans)',
      "--font-size-prompt": "18px",
    });
  });

  it("scales the page with the interface size, but not a separate prompt", () => {
    expect(changed(false, { fontSizeInterface: 20 })).toEqual({ "font-size": "20px" });
    expect(changed(true, { fontSizeInterface: 20 })).toEqual({
      "font-size": "20px",
      "--font-size-prompt": "14px",
    });
  });

  it("drops the blur at full opacity, and boosts contrast only above 100%", () => {
    expect(changed(null, { glassOpacity: 100 })).toEqual({
      "--glass-opacity": "100%",
      "--glass-blur": "0px",
      "--glass-backdrop-filter": "none",
    });
    expect(changed(null, { appearanceContrast: 60 })).toEqual({
      "--appearance-contrast-base": "60%",
      "--appearance-contrast-boost": "0%",
      "--appearance-contrast-border-boost": "0%",
    });
    expect(changed(null, { appearanceContrast: 200 })).toEqual({
      "--appearance-contrast-base": "100%",
      "--appearance-contrast-boost": "100%",
      "--appearance-contrast-border-boost": "25%",
    });
  });
});
