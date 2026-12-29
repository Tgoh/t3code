import { parseThemeFile } from "@t3tools/shared/themeFile";
import { GROVE_THEME, type ThemeDefinition } from "@t3tools/shared/themePalettes";
import { settled } from "treflex";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { readThemes, resetThemeFromUrl, writeThemeChoice } from "./Infrastructure/themeStorage";
import { setAppearanceMode } from "./Preferences";
import { configSnapshot, connect, replayProvider } from "./testing/server";
import {
  chooseTheme,
  chooseThemeHalf,
  installCollection,
  installTheme,
  removeThemes,
  updateTheme,
} from "./ThemeLibrary";
import { bootTheme, NO_THEMES, savedThemes, themeFileText, themeVariables } from "./themes";

const dusk: ThemeDefinition = {
  id: "dusk",
  label: "Dusk",
  appearance: "dark",
  colors: GROVE_THEME.variants!.dark!,
};

const inSet = (id: string): ThemeDefinition => ({
  ...dusk,
  id,
  label: id,
  collection: { id: "set", label: "Set" },
});

describe("choosing a theme", () => {
  it("paints a theme for the scheme in use, and goes back to this client's own colors", async () => {
    const server = await connect();
    await server.runtime.dispatch(setAppearanceMode, server.envId(), "light");
    expect(server.device.Painted).toMatchObject({ Id: null, Scheme: "light", Colors: null });

    expect(await server.runtime.dispatch(chooseTheme, server.envId(), "grove")).toBe(true);
    expect(server.device.Painted?.Colors?.canvas).toBe(GROVE_THEME.colors.canvas);
    await server.runtime.dispatch(setAppearanceMode, server.envId(), "dark");
    expect(server.device.Painted?.Colors?.canvas).toBe(GROVE_THEME.variants!.dark!.canvas);

    await server.runtime.dispatch(chooseTheme, server.envId(), null);
    expect(server.device.Painted).toMatchObject({ Id: null, Scheme: "dark" });
  });

  it("keeps a theme with one appearance in it, and lets one scheme use another theme", async () => {
    const server = await connect();
    const { runtime, device } = server;
    await runtime.dispatch(setAppearanceMode, server.envId(), "light");
    await runtime.dispatch(installTheme, server.envId(), dusk);
    await runtime.dispatch(chooseTheme, server.envId(), "dusk");
    expect(device.Painted).toMatchObject({ Id: "dusk", Scheme: "dark" });

    await runtime.dispatch(chooseThemeHalf, server.envId(), "light", "ocean");
    expect(device.Painted).toMatchObject({ Id: "ocean", Scheme: "light" });
    await runtime.dispatch(chooseThemeHalf, server.envId(), "light", null);
    expect(device.Themes).toMatchObject({ Chosen: null, Halves: { dark: "dusk" } });
    expect(device.Painted).toMatchObject({ Id: null, Scheme: "light" });

    await runtime.dispatch(chooseTheme, server.envId(), "iris");
    expect(device.Themes).toMatchObject({ Chosen: "iris", Halves: {} });
  });

  it("changes nothing when the browser won't store the choice", async () => {
    const server = await connect();
    server.device.Stores = false;
    expect(await server.runtime.dispatch(chooseTheme, server.envId(), "grove")).toBe(false);
    expect(server.environment().Local.Themes.Chosen).toBeNull();
    expect(server.device.Painted).toBeNull();
    expect(await server.runtime.dispatch(installTheme, server.envId(), dusk)).toContain("couldn’t");
  });
});

describe("the theme library", () => {
  it("adds, replaces and removes themes, and stops using a removed one", async () => {
    const server = await connect();
    const { runtime, device } = server;
    expect(await runtime.dispatch(installTheme, server.envId(), dusk)).toBeNull();
    expect(await runtime.dispatch(installTheme, server.envId(), dusk)).toContain("already");
    await runtime.dispatch(chooseTheme, server.envId(), "dusk");
    const colors = { ...dusk.colors, canvas: "oklch(0.2 0.1 20)" };
    expect(await runtime.dispatch(updateTheme, server.envId(), { ...dusk, colors })).toBeNull();
    expect(device.Painted?.Colors?.canvas).toBe("oklch(0.2 0.1 20)");

    expect(await runtime.dispatch(removeThemes, server.envId(), ["dusk"])).toBeNull();
    expect(device.Library).toEqual([]);
    expect(device.Themes.Chosen).toBeNull();
    expect(device.Painted?.Id).toBeNull();
  });

  it("replaces a collection where it was, and keeps entries it can't draw", async () => {
    const server = await connect();
    const { runtime, device } = server;
    const foreign = { id: "newer", shape: "unknown" };
    device.Library = [foreign, inSet("one"), inSet("two"), dusk];
    const replace = (expected: ThemeDefinition[]) =>
      runtime.dispatch(installCollection, server.envId(), "set", [inSet("three")], expected);
    expect(await replace([inSet("one")])).toContain("changed");
    expect(device.Library).toHaveLength(4);
    const held = savedThemes(device.Library).filter((theme) => theme.collection?.id === "set");
    expect(await replace(held)).toBeNull();
    expect(device.Library.map((theme) => (theme as { id: string }).id)).toEqual([
      "newer",
      "three",
      "dusk",
    ]);
    expect(server.environment().Local.Themes.Saved.map((theme) => theme.id)).toEqual([
      "three",
      "dusk",
    ]);
  });

  it("writes nothing over a library it can't read", async () => {
    const server = await connect();
    server.device.Library = null;
    expect(await server.runtime.dispatch(installTheme, server.envId(), dusk)).toContain("read");
    expect(server.device.Library).toBeNull();
  });

  it("exports a theme that imports as the same theme", () => {
    expect(parseThemeFile(JSON.parse(themeFileText(dusk)))).toEqual(dusk);
  });
});

it("offers the server's themes, keeps them for the next load, and repaints one that changed", async () => {
  const server = await connect();
  const snapshot = configSnapshot([replayProvider()]);
  const config = {
    ...snapshot.config,
    environment: { capabilities: { environmentThemes: true } },
  };
  await server.sendConfig({ ...snapshot, config } as never);
  const publish = (accent: string, image: { background?: string } = {}) =>
    server.sendConfig({
      version: 1,
      type: "environmentThemesUpdated",
      payload: {
        themes: [
          { id: "house", name: "House", appearance: "dark", canvas: "#101820", accent, ...image },
          { id: "grove", name: "Taken", appearance: "dark", canvas: "#101820", accent },
        ],
      },
    } as never);
  await publish("#ff8800");
  expect(server.device.Themes.Published.map((theme) => theme.id)).toEqual(["house"]);
  await server.runtime.dispatch(chooseTheme, server.envId(), "house");
  const before = server.device.Painted?.Colors?.accent;
  await publish("#0088ff");
  expect(server.device.Painted?.Id).toBe("house");
  expect(server.device.Painted?.Colors?.accent).not.toBe(before);

  const images = () =>
    server.runtime
      .resources()
      .filter((row) => row.key === "Device/ThemeBackground")
      .map((row) => (row.params as { Revision: string }).Revision);
  expect(images()).toEqual([]);
  await publish("#0088ff", { background: "one" });
  expect(images()).toEqual(["one"]);
  await publish("#0088ff", { background: "two" });
  expect(images()).toEqual(["two"]);
  await server.runtime.dispatch(chooseTheme, server.envId(), null);
  expect(images()).toEqual([]);
});

it("takes a theme set for the server once per set, over one chosen here", async () => {
  const server = await connect();
  const { runtime, device } = server;
  const set = async (settings: Record<string, string>) => {
    await server.sendConfig({
      version: 1,
      type: "settingsUpdated",
      payload: { settings },
    } as never);
    await settled();
  };
  await server.sendConfig(configSnapshot([replayProvider()]));
  await runtime.dispatch(installTheme, server.envId(), dusk);
  await runtime.dispatch(chooseTheme, server.envId(), "dusk");
  await set({ defaultTheme: "", defaultThemeSetAt: "" });
  expect(device.Painted?.Id).toBe("dusk");

  await set({ defaultTheme: "", defaultThemeSetAt: "2026-01-01T00:00:00.000Z" });
  expect(device.Painted?.Id).toBeNull();
  await runtime.dispatch(chooseTheme, server.envId(), "dusk");
  await set({ defaultTheme: "", defaultThemeSetAt: "2026-01-01T00:00:00.000Z" });
  expect(device.Painted?.Id).toBe("dusk");
  await set({ defaultTheme: "grove", defaultThemeSetAt: "2026-01-02T00:00:00.000Z" });
  expect(device.Painted?.Id).toBe("grove");

  await set({ defaultTheme: "later", defaultThemeSetAt: "2026-01-03T00:00:00.000Z" });
  expect(device.Painted?.Id).toBe("grove");
  await server.sendConfig({
    version: 1,
    type: "environmentThemesUpdated",
    payload: {
      themes: [
        { id: "later", name: "Later", appearance: "dark", canvas: "#101820", accent: "#ff8800" },
      ],
    },
  } as never);
  await settled();
  expect(device.Painted?.Id).toBe("later");
  expect(device.Preferences.AppearanceMode).toBe("dark");
  await set({
    defaultTheme: "later",
    defaultThemeSetAt: "2026-01-03T00:00:00.000Z",
    defaultAppearance: "light",
    defaultAppearanceSetAt: "2026-01-04T00:00:00.000Z",
  });
  expect(device.Preferences.AppearanceMode).toBe("light");
});

it("leaves the server's theme alone after a reset from the address, until one is set again", async () => {
  const server = await connect();
  const { device } = server;
  device.ThemeReset = true;
  const snapshot = configSnapshot([replayProvider()]);
  const send = async (defaultTheme: string, defaultThemeSetAt: string) => {
    const settings = { ...snapshot.config.settings, defaultTheme, defaultThemeSetAt };
    await server.sendConfig({ ...snapshot, config: { ...snapshot.config, settings } } as never);
    await settled();
  };
  await send("grove", "2026-01-01T00:00:00.000Z");
  await send("grove", "2026-01-01T00:00:00.000Z");
  expect(device.Themes.Chosen).toBeNull();
  await send("grove", "2026-01-02T00:00:00.000Z");
  expect(device.Themes.Chosen).toBe("grove");
});

describe("what's stored and painted", () => {
  const held = new Map<string, string>();
  const storage = (refuses: (key: string) => boolean = () => false) =>
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => held.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (refuses(key)) throw new Error("full");
        held.set(key, value);
      },
      removeItem: (key: string) => held.delete(key),
    });
  afterEach(() => {
    held.clear();
    vi.unstubAllGlobals();
  });

  it("reads what stock stored, its older ids included", () => {
    storage();
    held.set("t3code:theme", "t3-grove");
    held.set("t3code:theme-halves:v1", '{"dark":"t3-iris","light":7}');
    held.set("t3code:themes:v1", "not json");
    expect(readThemes()).toEqual({
      Draft: null,
      Chosen: "grove",
      Halves: { dark: "iris" },
      Saved: [],
      Published: [],
    });
    held.set("t3code:theme", "dark");
    expect(readThemes().Chosen).toBeNull();
  });

  it("puts the halves back when the theme itself can't be stored", () => {
    held.set("t3code:theme-halves:v1", '{"dark":"iris"}');
    storage((key) => key === "t3code:theme");
    expect(writeThemeChoice({ Chosen: "grove", Halves: {} })).toBe(false);
    expect(held.get("t3code:theme-halves:v1")).toBe('{"dark":"iris"}');
  });

  it("drops the theme in use, not the saved ones, for an address with theme=default", () => {
    storage();
    held.set("t3code:theme", "grove");
    held.set("t3code:theme-halves:v1", '{"dark":"dusk"}');
    held.set("t3code:themes:v1", JSON.stringify([dusk]));
    const location = { href: "http://localhost/?thread=one&theme=dusk" };
    vi.stubGlobal("location", location);
    vi.stubGlobal("history", {
      state: null,
      replaceState: (_state: unknown, _title: string, url: URL) => (location.href = url.href),
    });
    resetThemeFromUrl();
    expect(readThemes().Chosen).toBe("grove");

    location.href = "http://localhost/?thread=one&theme=default&settings=appearance";
    resetThemeFromUrl();
    expect(location.href).toBe("http://localhost/?thread=one&settings=appearance");
    expect(readThemes()).toMatchObject({ Chosen: null, Halves: {}, Saved: [{ id: "dusk" }] });
  });

  it("clears every variable it sets once no theme is in use", () => {
    const themed = themeVariables(GROVE_THEME.colors);
    const plain = themeVariables(null);
    expect(Object.keys(plain).toSorted()).toEqual(Object.keys(themed).toSorted());
    expect(Object.values(themed).every((value) => value !== null)).toBe(true);
    expect(Object.values(plain).every((value) => value === null)).toBe(true);
  });

  it("leaves the boot script nothing to paint without a theme", () => {
    expect(bootTheme(NO_THEMES)).toBeNull();
    expect(bootTheme({ ...NO_THEMES, Halves: { dark: "grove" } })).toMatchObject({
      light: { Scheme: "light", Color: "#fcfcfc" },
      dark: { Scheme: "dark" },
    });
  });
});
