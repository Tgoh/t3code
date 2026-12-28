import { render } from "@solidjs/web";
import {
  AuthAdministrativeClientScopes,
  type AuthEnvironmentScope,
  AuthFilesystemReadScope,
  AuthSettingsWriteScope,
} from "@t3tools/contracts";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { expect, it, onTestFinished } from "vite-plus/test";

import Dictation from "./Dictation";
import Environment from "./Environment";
import type { IVoiceModel } from "./Infrastructure/dictation";
import { serverFailure } from "./Infrastructure/serverError";
import { SpeechModelBrowser } from "./SpeechModelBrowser";
import { configSnapshot, connect, WIRE_SETTINGS } from "./testing/server";
import { loadModels } from "./VoiceModels";

Element.prototype.getAnimations = () => [];
window.matchMedia ??= (() => ({ matches: false })) as never;

const PATH = "D:\\models\\linked.gguf";

const model = (id: string, held: Partial<IVoiceModel>): IVoiceModel => ({
  id,
  name: id,
  description: "",
  size: 100e6,
  languages: ["en"],
  accuracy: 1,
  speed: 1,
  recommended: false,
  supportsStreaming: false,
  supportsLanguageDetection: false,
  supportsTranslation: false,
  active: false,
  state: "downloadable",
  ...held,
});

const scores = (errorPercent: number, seconds: number) => ({
  accuracy: { en: { grade: "A", errorPercent } },
  secondsPer30s: { accelerated: seconds, cpu: null },
});

const CATALOG = [
  model("Large", { benchmark: scores(2, 9), size: 900e6 }),
  model("Quick", { benchmark: scores(8, 1), size: 300e6 }),
  model("French", { languages: ["fr"], size: 50e6 }),
  model("Linked", { state: "installed", linkedFrom: PATH }),
  model("Own", { state: "installed", active: true, size: 200e6 }),
];

async function browser(
  given: { scopes?: AuthEnvironmentScope[]; link?: () => IVoiceModel[] } = {},
) {
  const sent: unknown[][] = [];
  const server = await connect({
    commands: {
      environmentInfo: () =>
        ({
          Authenticated: true,
          BootstrapMethods: ["one-time-token"],
          EnvironmentId: "env-1",
          Label: "Test",
          FileAttachmentLimit: null,
          UploadRoute: null,
          Hostname: "localhost",
          Session: {
            authenticated: true,
            permissions: given.scopes ?? [...AuthAdministrativeClientScopes],
          },
        }) as never,
      voiceStatus: () => {
        throw serverFailure("No status.");
      },
      voiceModels: () => CATALOG,
      voiceModelCommand: ({ Command, ModelId }: { Command: string; ModelId: string }) => {
        sent.push([Command, ModelId]);
        return { Models: CATALOG.filter((held) => held.id !== ModelId), Cancelled: false };
      },
      voiceModelLink: ({ Path }: { Path: string }) => {
        sent.push(["link", Path]);
        return given.link?.() ?? CATALOG;
      },
    } as never,
  });
  await server.open();
  await server.sendConfig(configSnapshot([], WIRE_SETTINGS) as never);
  const voice = server.environment().Local.Dictation;
  await server.runtime.dispatch(loadModels, voice);
  const status = { supported: true, benchmarkTier: "accelerated", supportsModelLinking: true };
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <Dictation value={voice}>
            <SpeechModelBrowser status={status as never} />
          </Dictation>
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  const rest = async () => {
    flush();
    await settled();
    flush();
  };
  await rest();
  const labelled = <T extends HTMLElement>(text: string) =>
    document.querySelector<T>(`[aria-label^="${text}"]`);
  return {
    host,
    sent,
    labelled,
    names: () =>
      [...labelled("Transcription models")!.querySelectorAll("span.font-medium.leading-5")].map(
        (held) => held.textContent,
      ),
    press: async (target: HTMLElement) => {
      target.click();
      await rest();
    },
    enter: async (field: string, text: string) => {
      const input = labelled<HTMLInputElement>(field)!;
      input.value = text;
      input.dispatchEvent(new InputEvent("input", { bubbles: true }));
      await rest();
    },
  };
}

const item = (text: string) =>
  [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find(
    (held) => held.textContent.trim() === text,
  )!;

it("compares, filters and searches the models for the person's language", async () => {
  const at = await browser();
  expect(at.names().slice(0, 2)).toEqual(["Own", "Linked"]);
  expect(at.names()).not.toContain("French");
  expect(at.host.textContent).toContain("English: A (2% error)");
  expect(at.host.textContent).toContain("Speed: 9 s / 30 s");

  await at.press(at.labelled("Sort and filter models")!);
  await at.press(item("Most accurate in English"));
  expect(at.names().slice(0, 2)).toEqual(["Large", "Quick"]);
  await at.press(at.labelled("Sort and filter models")!);
  await at.press(item("Fastest"));
  expect(at.names().slice(0, 2)).toEqual(["Quick", "Large"]);

  await at.press(at.labelled("Filter by language: English")!);
  await at.press(item("All languages"));
  expect(at.names()).toHaveLength(5);
  await at.enter("Search transcription models", "french");
  expect(at.names()).toEqual(["French"]);
  await at.enter("Search transcription models", "nothing");
  expect(at.host.textContent).toContain("No models match.");
});

it("says a linked file stays on disk, and a downloaded one is deleted", async () => {
  const at = await browser();
  expect(at.host.textContent).toContain(`Using your file at ${PATH}`);
  expect(at.labelled("Delete Own")).not.toBeNull();
  await at.press(at.labelled("Stop using your Linked file; the file stays on disk")!);
  expect(at.sent).toEqual([["remove", "Linked"]]);
  expect(at.names()).not.toContain("Linked");
});

it("uses a file already on the server, and keeps a path that held no model", async () => {
  let refuse = true;
  const at = await browser({
    link: () => {
      if (refuse) throw serverFailure("No file at that path matches.");
      return CATALOG;
    },
  });
  const field = "Path to a model file or folder";
  const path = at.labelled<HTMLInputElement>(field)!;
  const button = path.closest("form")!.querySelector("button")!;
  expect(button.disabled).toBe(true);
  await at.enter(field, PATH);
  await at.press(button);
  expect(path.value).toBe(PATH);
  refuse = false;
  await at.press(button);
  expect(at.sent).toEqual([
    ["link", PATH],
    ["link", PATH],
  ]);
  expect(path.value).toBe("");
});

it("changes nothing without the scope to, and takes no path from someone who can't read files", async () => {
  const at = await browser({
    scopes: [...AuthAdministrativeClientScopes].filter(
      (scope) => scope !== AuthSettingsWriteScope && scope !== AuthFilesystemReadScope,
    ),
  });
  expect(at.labelled("Path to a model file or folder")).toBeNull();
  const buttons = [...at.labelled("Transcription models")!.querySelectorAll("button")];
  expect(buttons.length).toBeGreaterThan(0);
  expect(buttons.every((held) => held.disabled)).toBe(true);
});
