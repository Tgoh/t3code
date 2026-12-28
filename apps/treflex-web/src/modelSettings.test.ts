import { describe, expect, it } from "vite-plus/test";

import type { IWireServerConfig } from "./Infrastructure/settings";
import {
  defaultModelChoice,
  fallbackModelChoice,
  guideModelChoice,
  guideModelSeed,
  textModelChoice,
  writerModelChoice,
} from "./modelSettings";
import { configSnapshot, WIRE_SETTINGS, wireProvider } from "./testing/server";

const CODEX = wireProvider("codex", [
  { slug: "gpt-6", name: "GPT-6", isDefault: true },
  { slug: "gpt-6-luna", name: "GPT-6 Luna", isDefault: false },
  { slug: "gpt-6-draw", name: "GPT-6 Draw", isDefault: false, supportsTextGeneration: false },
]);
const CLAUDE = wireProvider("claudeAgent", [
  { slug: "claude-opus-5-6", name: "Claude Opus 5.6", isDefault: true },
  { slug: "claude-haiku-5-5", name: "Claude Haiku 5.5", isDefault: false },
]);
const HAIKU = { instanceId: "claudeAgent", model: "claude-haiku-5-5" };
const LOCAL = {
  kind: "openaiCompatible",
  label: "Local",
  baseUrl: "http://localhost:11434/v1",
  apiKey: "",
  enabled: true,
};

const config = (settings: Record<string, unknown> = {}, providers: unknown[] = [CODEX, CLAUDE]) =>
  configSnapshot(providers, {
    ...WIRE_SETTINGS,
    providerInstances: {},
    textGenerationModelSelection: { instanceId: "codex", model: "gpt-6-luna" },
    ...settings,
  }).config as unknown as IWireServerConfig;

describe("model settings", () => {
  it("show the automatic default until one is saved", () => {
    expect(defaultModelChoice(config()).Selection).toEqual({ instanceId: "codex", model: "gpt-6" });
    expect(defaultModelChoice(config({ defaultModelSelection: HAIKU })).Selection).toEqual(HAIKU);
    expect(defaultModelChoice(config({}, [])).Selection).toBeNull();
  });

  it("keep a saved default whose provider can't run, and say why", () => {
    const off = { claudeAgent: { driver: "claudeAgent", enabled: false } };
    const saved = { defaultModelSelection: HAIKU };
    const turnedOff = defaultModelChoice(config({ ...saved, providerInstances: off }));
    expect(turnedOff.Selection).toEqual(HAIKU);
    expect(turnedOff.Note).toMatch(/ is turned off\.$/);
    expect(turnedOff.Providers.map((held) => held.InstanceId)).toEqual(["codex"]);
    expect(turnedOff.Unusable?.Models.map((model) => model.Name)).toContain("Claude Haiku 5.5");
    const down = { ...CLAUDE, availability: "unavailable" };
    expect(defaultModelChoice(config(saved, [CODEX, down])).Note).toMatch(/ is unavailable\.$/);
    expect(defaultModelChoice(config(saved, [CODEX])).Note).toBe(
      "This provider is not available on this environment.",
    );
  });

  it("start the fallback picker on the default model", () => {
    expect(fallbackModelChoice(config()).Selection).toEqual({
      instanceId: "codex",
      model: "gpt-6",
    });
    expect(fallbackModelChoice(config({ fallbackModelSelection: HAIKU })).Selection).toEqual(HAIKU);
  });

  it("write text with another provider's cheap model when the saved one can't run", () => {
    const choice = textModelChoice(config({}, [CLAUDE]), {});
    expect(choice.Selection).toEqual(HAIKU);
    expect(textModelChoice(config({}, []), {}).Selection).toBeNull();
  });

  it("leave out models and providers that can't write text", () => {
    const mute = { ...CLAUDE, supportsTextGeneration: false };
    const { Providers } = textModelChoice(config({}, [CODEX, mute]), {});
    expect(Providers.map((held) => held.InstanceId)).toEqual(["codex"]);
    expect(Providers[0]!.Models.map((model) => model.Slug)).toEqual(["gpt-6", "gpt-6-luna"]);
  });

  it("offer a text generator to the writer but never to the review guide", () => {
    const selection = { instanceId: "local", model: "llama" };
    const held = config({
      textGenerators: { local: LOCAL },
      reviewGuideModelSelection: selection,
      sourceControlWriterModelSelection: selection,
    });
    expect(writerModelChoice(held, {}).Selection).toEqual(selection);
    const guide = guideModelChoice(held);
    expect(guide.Providers.map((provider) => provider.InstanceId)).toEqual([
      "codex",
      "claudeAgent",
    ]);
    expect(guide.Selection).toEqual({ instanceId: "codex", model: "gpt-6-luna" });
    expect(guideModelSeed(held)).toEqual(guide.Selection);
  });

  it("start a separate review guide model on the writer's, if that agent can read a checkout", () => {
    const writer = { sourceControlWriterModelSelection: HAIKU };
    expect(guideModelSeed(config(writer))).toEqual(HAIKU);
    const unable = { ...CLAUDE, investigatesCheckout: false };
    expect(guideModelSeed(config(writer, [CODEX, unable]))).toEqual({
      instanceId: "codex",
      model: "gpt-6-luna",
    });
  });
});
