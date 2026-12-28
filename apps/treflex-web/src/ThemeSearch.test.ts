import type { OpenVsxThemeExtension } from "@t3tools/shared/openVsxThemes";
import { createTestRuntime, implementation, settled } from "treflex";
import { expect, it } from "vite-plus/test";

import { delayEffect } from "./Infrastructure/delay";
import { downloadThemesEffect, searchThemesEffect } from "./Infrastructure/openVsx";
import { serverFailure } from "./Infrastructure/serverError";
import { downloadThemes, type IThemeSearch, NO_THEME_SEARCH, searchThemes } from "./ThemeSearch";

const extension = { id: "nord.theme" } as OpenVsxThemeExtension;
const query = (text: string) => ({ Text: text, Sort: "relevance" as const });

function open() {
  const waits: (() => void)[] = [];
  const sent: string[] = [];
  const downloads: ((error: Error) => void)[] = [];
  const registry = { Down: false };
  const runtime = createTestRuntime<IThemeSearch>(
    { $Id: "Search", ...NO_THEME_SEARCH },
    {
      implementations: [
        implementation(delayEffect, () => new Promise<void>((resolve) => waits.push(resolve))),
        implementation(searchThemesEffect, (effect: { Query: string }) => {
          sent.push(effect.Query);
          if (registry.Down) throw serverFailure("Open VSX is down.");
          return [extension];
        }),
        implementation(
          downloadThemesEffect,
          () => new Promise<[]>((_resolve, reject) => downloads.push(reject)),
        ),
      ],
    },
  );
  const wake = async () => {
    await settled();
    for (const resolve of waits.splice(0)) resolve();
    await settled();
  };
  return { runtime, sent, downloads, registry, wake };
}

it("searches once typing stops, at once on Enter, and drops the results with the text", async () => {
  const { runtime, sent, wake } = open();
  void runtime.dispatch(searchThemes, runtime.state, query("no"), false);
  void runtime.dispatch(searchThemes, runtime.state, query("nord "), false);
  await wake();
  expect(sent).toEqual(["nord"]);
  expect(runtime.state.Results).toEqual([extension]);

  void runtime.dispatch(searchThemes, runtime.state, query("nord"), false);
  await wake();
  expect(sent).toHaveLength(1);
  await runtime.dispatch(searchThemes, runtime.state, query("nord"), true);
  expect(sent).toHaveLength(2);

  await runtime.dispatch(searchThemes, runtime.state, query(""), false);
  expect(runtime.state).toMatchObject({ Results: null, Shown: null });
});

it("shows why a search failed, and tries the same text again", async () => {
  const { runtime, sent, registry, wake } = open();
  registry.Down = true;
  await runtime.dispatch(searchThemes, runtime.state, query("nord"), true);
  expect(runtime.state).toMatchObject({ Results: null, Error: "Open VSX is down." });
  registry.Down = false;
  void runtime.dispatch(searchThemes, runtime.state, query("nord"), false);
  await wake();
  expect(sent).toHaveLength(2);
  expect(runtime.state).toMatchObject({ Results: [extension], Error: null });
});

it("downloads one extension at a time, and answers null with the reason it failed", async () => {
  const { runtime, downloads, sent } = open();
  const first = runtime.dispatch(downloadThemes, runtime.state, extension);
  await settled();
  expect(runtime.state.Installing).toBe("nord.theme");
  await runtime.dispatch(downloadThemes, runtime.state, extension);
  await runtime.dispatch(searchThemes, runtime.state, query("other"), true);
  expect(downloads).toHaveLength(1);
  expect(sent).toEqual([]);
  downloads[0]!(serverFailure("Too big."));
  expect(await first).toBeNull();
  expect(runtime.state).toMatchObject({ Installing: null, Error: "Too big." });
});
