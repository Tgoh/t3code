import { getThemeColorsForMode } from "@t3tools/shared/themeFile";
import { GROVE_THEME, type ThemeDefinition } from "@t3tools/shared/themePalettes";
import { describe, expect, it } from "vite-plus/test";

import { setAppearanceMode } from "./Preferences";
import { connect } from "./testing/server";
import { schemeLock } from "./themeDraft";
import {
  advanceThemeDraft,
  closeThemeEditor,
  colorThemeDraft,
  createTheme,
  nameThemeDraft,
  openThemeEditor,
  restoreThemeDraft,
  saveThemeDraft,
  setThemeDraftCss,
  setThemeDraftScheme,
} from "./ThemeEditor";
import { chooseTheme, installTheme } from "./ThemeLibrary";

/** #ff0000, as the shared color code keeps it. */
const RED = "oklch(0.627955 0.257683 29.234)";

const dusk: ThemeDefinition = {
  id: "dusk",
  label: "Dusk",
  appearance: "dark",
  colors: GROVE_THEME.variants!.dark!,
};

async function editing(...saved: ThemeDefinition[]) {
  const server = await connect();
  const { runtime, device } = server;
  const env = server.envId();
  await runtime.dispatch(setAppearanceMode, env, "light");
  for (const theme of saved) await runtime.dispatch(installTheme, env, theme);
  return {
    ...server,
    runtime,
    device,
    env,
    themes: () => server.environment().Local.Themes,
    draft: () => server.environment().Local.Themes.Draft!,
    saved: (id: string) => server.environment().Local.Themes.Saved.find((theme) => theme.id === id),
  };
}

describe("the theme editor", () => {
  it("paints the draft as it's edited, and the theme in use again when closed", async () => {
    const { runtime, env, device, draft, themes } = await editing();
    await runtime.dispatch(chooseTheme, env, "grove");
    await runtime.dispatch(createTheme, env);
    expect(draft()).toMatchObject({ Editing: null, Name: "", Scheme: "light", Advanced: true });

    await runtime.dispatch(colorThemeDraft, env, "error", "#ff0000");
    expect(device.Painted).toMatchObject({ Id: "__preview" });
    expect(device.Painted?.Colors?.error).toBe(RED);
    await runtime.dispatch(setThemeDraftScheme, env, "dark");
    expect(device.Painted).toMatchObject({ Scheme: "dark" });

    await runtime.dispatch(closeThemeEditor, env);
    expect(themes().Draft).toBeNull();
    expect(device.Painted).toMatchObject({ Id: "grove", Scheme: "light" });
    expect(device.Library).toEqual([]);
  });

  it("derives every color from the two guided ones, and puts them back when an edit is undone", async () => {
    const { runtime, env, draft } = await editing();
    await runtime.dispatch(openThemeEditor, env, {});
    expect(draft().Advanced).toBe(false);
    const { Colors, Invalid, Retouched, Regenerates } = draft();
    const before = JSON.parse(JSON.stringify({ Colors, Invalid, Retouched, Regenerates }));
    await runtime.dispatch(colorThemeDraft, env, "accent", "#c2410c");
    expect(draft().Colors.light.focus).not.toBe(before.Colors.light.focus);
    await runtime.dispatch(restoreThemeDraft, env, before);
    expect(draft().Colors).toEqual(before.Colors);
  });

  it("saves a new theme and uses it, and refuses one with no name or a broken color", async () => {
    const { runtime, env, draft, themes, saved } = await editing();
    await runtime.dispatch(createTheme, env);
    await runtime.dispatch(saveThemeDraft, env);
    expect(draft().Error).toBe("Name your theme first.");

    await runtime.dispatch(nameThemeDraft, env, "Rosewood");
    expect(draft().Error).toBeNull();
    await runtime.dispatch(colorThemeDraft, env, "canvas", "#fff0");
    await runtime.dispatch(colorThemeDraft, env, "accent", "not a color");
    await runtime.dispatch(saveThemeDraft, env);
    expect(draft().Error).toContain("accent");

    await runtime.dispatch(colorThemeDraft, env, "accent", "#c2410c");
    await runtime.dispatch(saveThemeDraft, env);
    expect(themes()).toMatchObject({ Draft: null, Chosen: "rosewood" });
    expect(saved("rosewood")).toMatchObject({ label: "Rosewood", managed: true });
  });

  it("adds a palette to the theme of the same name, in the scheme it lacks", async () => {
    const { runtime, env, draft, themes, saved } = await editing(dusk);
    await runtime.dispatch(setAppearanceMode, env, "dark");
    await runtime.dispatch(openThemeEditor, env, {});
    expect(draft().Scheme).toBe("dark");
    await runtime.dispatch(nameThemeDraft, env, " dusk ");
    expect(draft().Scheme).toBe("light");
    expect(schemeLock(draft(), themes().Saved, "dark")).toContain("already has a dark palette");
    await runtime.dispatch(saveThemeDraft, env);
    expect(themes().Saved).toHaveLength(1);
    expect(getThemeColorsForMode(saved("dusk")!, "light")).not.toBeNull();
    expect(saved("dusk")!.colors).toEqual(dusk.colors);

    await runtime.dispatch(openThemeEditor, env, { Name: "Dusk" });
    await runtime.dispatch(saveThemeDraft, env);
    expect(draft().Error).toContain("already has light and dark palettes");
  });

  it("merges an edited theme into another by renaming it, and drops the old one", async () => {
    const dawn: ThemeDefinition = {
      id: "dawn",
      label: "Dawn",
      appearance: "light",
      colors: GROVE_THEME.colors,
      css: ".dawn {}",
    };
    const { runtime, env, draft, themes, saved } = await editing(dusk, dawn);
    await runtime.dispatch(openThemeEditor, env, { EditingId: "dawn" });
    expect(draft()).toMatchObject({ Name: "Dawn", Css: ".dawn {}" });
    expect(schemeLock(draft(), themes().Saved, "dark")).toContain("has no dark palette");
    await runtime.dispatch(nameThemeDraft, env, "Dusk");
    await runtime.dispatch(saveThemeDraft, env);
    expect(themes().Saved.map((theme) => theme.id)).toEqual(["dusk"]);
    expect(themes().Chosen).toBe("dusk");
    expect(saved("dusk")).toMatchObject({ css: ".dawn {}" });
    expect(getThemeColorsForMode(saved("dusk")!, "light")).toEqual(dawn.colors);
  });

  it("changes a saved theme without choosing it", async () => {
    const { runtime, env, themes, saved } = await editing(dusk);
    await runtime.dispatch(openThemeEditor, env, { EditingId: "dusk" });
    await runtime.dispatch(nameThemeDraft, env, "Midnight");
    await runtime.dispatch(setThemeDraftCss, env, "a { color: red }");
    await runtime.dispatch(saveThemeDraft, env);
    expect(themes()).toMatchObject({ Draft: null, Chosen: null });
    expect(saved("dusk")).toMatchObject({ label: "Midnight", css: "a { color: red }" });
  });

  it("derives the colors again when the advanced ones are left", async () => {
    const { runtime, env, draft } = await editing(dusk);
    await runtime.dispatch(openThemeEditor, env, { EditingId: "dusk" });
    await runtime.dispatch(colorThemeDraft, env, "error", "#ff0000");
    expect(draft().Colors.dark.error).toBe(RED);
    await runtime.dispatch(advanceThemeDraft, env, false);
    expect(draft()).toMatchObject({ Advanced: false, Regenerates: false });
    expect(draft().Colors.dark.error).not.toBe(RED);
  });

  it("keeps the editor open, and the library as it was, when nothing can be stored", async () => {
    const { runtime, env, device, draft } = await editing();
    await runtime.dispatch(openThemeEditor, env, { Name: "Rosewood" });
    device.Stores = false;
    await runtime.dispatch(saveThemeDraft, env);
    expect(draft().Error).toContain("couldn’t");
    expect(device.Library).toEqual([]);
  });
});
