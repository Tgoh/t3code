import { describe, expect, it } from "vite-plus/test";

import { settingsPageOf, settingsSearchRows } from "./settingsPages";
import { searchSettings, settingsSearchItems, TERMS } from "./settingsSearch";

const items = settingsSearchItems();
const idsOf = (query: string) => searchSettings(items, query).map((item) => item.Id);

describe("settings search", () => {
  it("finds rows on built pages only, and nothing for an empty or unknown query", () => {
    expect(idsOf("  ")).toEqual([]);
    expect(idsOf("xyzzy")).toEqual([]);
    for (const item of items) expect(settingsPageOf(item.Page)?.Built, item.Id).toBe(true);
  });

  it("gives every synonym a row", () => {
    const rows = new Set(settingsSearchRows().map(({ RowId }) => RowId));
    expect(Object.keys(TERMS).filter((id) => !rows.has(id))).toEqual([]);
  });

  it("finds a row by stock's other words for it", () => {
    expect(idsOf("dark mode")[0]).toBe("colorScheme");
    expect(idsOf("caffeinate")).toEqual(["keepAwakeWhileAgentsWork"]);
    expect(idsOf("  LaTeX ")).toEqual(["mathRenderingEnabled"]);
  });

  it("puts the closest titles first", () => {
    expect(idsOf("themes")[0]).toBe("theme");
    expect(idsOf("tool calls")[0]).toBe("toolCallVisibility");
    const settings = searchSettings(items, "sidebar").filter((item) => !item.Secondary);
    const titled = settings.map((item) => item.Title.toLowerCase().includes("sidebar"));
    expect(new Set(titled)).toEqual(new Set([true, false]));
    expect(titled.lastIndexOf(true)).toBeLessThan(titled.indexOf(false));
  });

  it("finds one keybinding by its command, name or keys, after the settings", () => {
    expect(idsOf("chat.find")).toEqual(["keybinding-chat.find"]);
    expect(idsOf("mod+f")).toContain("keybinding-chat.find");
    const terminal = searchSettings(items, "terminal");
    const first = terminal.findIndex((item) => item.Secondary);
    expect(first).toBeGreaterThan(0);
    expect(terminal.slice(first).every((item) => item.Secondary)).toBe(true);
  });
});
