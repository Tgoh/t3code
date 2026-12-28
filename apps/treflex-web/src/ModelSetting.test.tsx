import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import type { IModelSettingKey } from "./modelSettings";
import { ModelSetting } from "./ModelSetting";
import { rowReset, SETTINGS_SECTIONS } from "./settingsPages";
import {
  configSnapshot,
  connect,
  storedPreferences,
  WIRE_SETTINGS,
  wireProvider,
} from "./testing/server";

beforeEach(() => {
  Element.prototype.getAnimations = () => [];
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

const CLAUDE = wireProvider("claudeAgent", [
  { slug: "claude-opus-5-6", name: "Claude Opus 5.6", isDefault: true },
  { slug: "claude-haiku-5-5", name: "Claude Haiku 5.5", isDefault: false },
]);
const OPUS = { instanceId: "claudeAgent", model: "claude-opus-5-6" };
const HAIKU = { instanceId: "claudeAgent", model: "claude-haiku-5-5" };
const LOCAL = {
  kind: "openaiCompatible",
  label: "Local",
  baseUrl: "http://localhost:11434/v1",
  apiKey: "",
  enabled: true,
};

async function opened(
  settingKey: IModelSettingKey,
  title: string,
  settings: Record<string, unknown> = {},
  refusal?: string,
) {
  const patches: unknown[] = [];
  const server = await connect({
    commands: {
      updateServerSettings: (effect) => {
        if (refusal !== undefined) throw serverFailure(refusal);
        patches.push(effect.Patch);
        return {} as never;
      },
      generatorModels: () => [{ id: "llama", name: "Llama" }],
    },
  });
  const send = async (next: Record<string, unknown>) => {
    await server.sendConfig(
      configSnapshot([CLAUDE], {
        ...WIRE_SETTINGS,
        providerInstances: {},
        textGenerationModelSelection: HAIKU,
        ...next,
      }) as never,
    );
    await settled();
    flush();
  };
  await send(settings);
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ModelSetting settingKey={settingKey} title={title} />
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  const finish = async () => {
    flush();
    await settled();
    flush();
  };
  await finish();
  const press = async (element: HTMLElement | null | undefined) => {
    element!.click();
    await finish();
  };
  const trigger = () => host.querySelector<HTMLElement>(`[aria-label^="${title}: "]`);
  return {
    server,
    patches,
    send,
    press,
    trigger,
    toggle: () => host.querySelector<HTMLElement>("[role=switch]"),
    pick: async (name: string) => {
      await press(trigger());
      const options = [...document.querySelectorAll<HTMLElement>("[role=option]")];
      await press(options.find((option) => option.textContent.includes(name)));
    },
  };
}

describe("a model setting", () => {
  it("saves the fallback it shows as None, even when that's the default model", async () => {
    const page = await opened("fallbackModelSelection", "Fallback model");
    expect(page.trigger()!.textContent.trim()).toBe("None");
    await page.pick("Opus 5.6");
    expect(page.patches).toEqual([{ fallbackModelSelection: OPUS }]);
    await page.send({ fallbackModelSelection: OPUS });
    expect(page.trigger()!.textContent).toContain("Opus 5.6");
  });

  it("offers a text generator's own models for the text generation model", async () => {
    const page = await opened("textGenerationModelSelection", "Text generation model", {
      textGenerators: { local: LOCAL },
    });
    await page.pick("Llama");
    expect(page.patches).toEqual([
      { textGenerationModelSelection: { instanceId: "local", model: "llama" } },
    ]);
  });

  it("turns a separate writer model on from the text generation model, and off to none", async () => {
    const page = await opened("sourceControlWriterModelSelection", "Source control writer model");
    expect(page.trigger()).toBeNull();
    await page.press(page.toggle());
    await page.send({ sourceControlWriterModelSelection: HAIKU });
    expect(page.trigger()!.textContent).toContain("Haiku 5.5");
    await page.press(page.toggle());
    expect(page.patches).toEqual([
      { sourceControlWriterModelSelection: HAIKU },
      { sourceControlWriterModelSelection: null },
    ]);
  });

  it("drops the text generation model's Reset once the saved model is back to the default", async () => {
    const page = await opened("textGenerationModelSelection", "Text generation model");
    const row = SETTINGS_SECTIONS.threads
      .flatMap((section) => section.Rows)
      .find((entry) => entry.Id === "textGenerationModelSelection")!;
    const reset = () =>
      rowReset(row, {
        Server: page.server.environment().Replica.Config!.settings,
        Client: {} as never,
        Capabilities: null,
        Stage: "dev",
        ThemeShowsArt: true,
        Preferences: storedPreferences,
      });
    expect(reset()).not.toBeNull();
    await page.send({
      textGenerationModelSelection: DEFAULT_SERVER_SETTINGS.textGenerationModelSelection,
    });
    expect(reset()).toBeNull();
  });

  it("reports a refused save and goes on showing the saved model", async () => {
    const page = await opened("defaultModelSelection", "Model", {}, "The disk is full.");
    await page.pick("Haiku 5.5");
    expect(page.server.takeToasts()).toMatchObject([
      { Title: "Setting not saved", Description: "The disk is full." },
    ]);
    expect(page.trigger()!.textContent).toContain("Opus 5.6");
  });
});
