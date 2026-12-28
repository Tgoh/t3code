import { render } from "@solidjs/web";
import { AuthAdministrativeClientScopes, type CloudSpeechProvider } from "@t3tools/contracts";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import CloudVoiceDialog from "./CloudVoiceDialog";
import Environment from "./Environment";
import type { ICloudKeys } from "./Infrastructure/cloudVoice";
import { configSnapshot, connect, WIRE_SETTINGS } from "./testing/server";

Element.prototype.getAnimations = () => [];
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};
window.matchMedia ??= (() => ({ matches: false })) as never;
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const KEY = "sk-stand-in-key";

async function dialog(given: {
  provider: CloudSpeechProvider;
  keys: ICloudKeys;
  refuse?: boolean;
  signIn?: string;
  /** Why the server refuses the code pasted from OpenRouter, or null to take it. */
  code?: { refusal: string | null; sent: string[] };
}) {
  const saved: unknown[] = [];
  const records: string[] = [];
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
          Session: { authenticated: true, permissions: [...AuthAdministrativeClientScopes] },
        }) as never,
      cloudVoiceKeys: () => given.keys,
      saveCloudVoiceKey: ({ Provider, Key }: { Provider: string; Key: unknown }) => {
        saved.push([Provider, Key]);
        return given.refuse ? "Voice request failed with HTTP 500." : null;
      },
      startOpenRouterSignIn: () => ({
        Data: { State: "state-1", PasteCode: given.code !== undefined },
        Error: null,
      }),
      finishOpenRouterSignIn: ({ Code }: { Code: string }) => {
        given.code!.sent.push(Code);
        return given.code!.refusal;
      },
      openRouterSignInStatus: () => given.signIn ?? "pending",
    } as never,
  });
  server.runtime.on("record", (record) => records.push(JSON.stringify(record)));
  await server.open();
  await server.sendConfig(configSnapshot([], WIRE_SETTINGS) as never);
  const onClose = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <CloudVoiceDialog provider={given.provider} active={false} onClose={onClose} />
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
  const button = (text: string) =>
    [...document.querySelectorAll("button")].find((held) => held.textContent.trim() === text);
  return {
    saved,
    records,
    onClose,
    rest,
    button,
    destination: () => server.device.Preferences.VoiceDestination,
    press: async (text: string) => {
      button(text)!.click();
      await rest();
    },
    enter: async (key: string) => {
      const input = document.querySelector<HTMLInputElement>('input[aria-label$="API key"]')!;
      input.value = key;
      input.dispatchEvent(new InputEvent("input", { bubbles: true }));
      await rest();
    },
  };
}

it("dictates to a cloud service only once its key is saved, and keeps the key out of the log", async () => {
  const at = await dialog({ provider: "openai", keys: { openai: false } });
  expect(document.body.textContent).toContain("Use OpenAI for dictation?");
  expect(document.body.textContent).toContain("to OpenAI.");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("OpenAI API key");
  expect(at.button("Save and enable")!.disabled).toBe(true);
  await at.enter("https://example.com/key");
  expect(at.button("Save and enable")!.disabled).toBe(true);
  await at.enter(KEY);
  expect(at.destination()).toBe("server");

  await at.press("Save and enable");
  expect(at.saved).toEqual([["openai", KEY]]);
  expect(at.destination()).toMatchObject({ Provider: "openai", Model: null });
  expect(at.onClose).toHaveBeenCalledTimes(1);
  expect(at.records.some((record) => record.includes("saveCloudVoiceKey"))).toBe(true);
  expect(at.records.some((record) => record.includes(KEY))).toBe(false);
});

it("leaves dictation where it was when cancelled, or when the key wasn't saved", async () => {
  const at = await dialog({ provider: "xai", keys: { xai: false }, refuse: true });
  await at.enter(KEY);
  await at.press("Save and enable");
  expect(document.querySelector("[role=alert]")!.textContent).toContain("Couldn’t save");
  expect(at.onClose).not.toHaveBeenCalled();
  await at.press("Cancel");
  expect(at.onClose).toHaveBeenCalledTimes(1);
  expect(at.destination()).toBe("server");
});

it("asks before using a key the server already has", async () => {
  const at = await dialog({ provider: "openai", keys: { openai: true } });
  expect(at.destination()).toBe("server");
  await at.press("Use OpenAI");
  expect(at.saved).toEqual([]);
  expect(at.destination()).toMatchObject({ Provider: "openai" });
});

it("uses OpenRouter once its sign-in finished in the other tab", async () => {
  const given = { provider: "openrouter" as const, keys: { openrouter: false }, signIn: "pending" };
  const at = await dialog(given);
  await at.press("Sign in with OpenRouter");
  window.dispatchEvent(new Event("focus"));
  await at.rest();
  expect(at.destination()).toBe("server");

  given.signIn = "signed-in";
  window.dispatchEvent(new Event("focus"));
  await at.rest();
  await at.rest();
  expect(at.destination()).toMatchObject({
    Provider: "openrouter",
    Model: "openai/whisper-large-v3-turbo",
  });
  expect(at.onClose).toHaveBeenCalledTimes(1);
});

it("takes a code pasted from OpenRouter where it can't return here, and keeps it out of the log", async () => {
  const code = { refusal: "That code didn't work." as string | null, sent: [] as string[] };
  const at = await dialog({ provider: "openrouter", keys: { openrouter: false }, code });
  await at.press("Sign in with OpenRouter");
  const input = document.activeElement as HTMLInputElement;
  expect(input.labels![0]!.textContent).toBe("Code from OpenRouter");
  input.value = " pasted-code ";
  input.dispatchEvent(new InputEvent("input", { bubbles: true }));
  await at.rest();
  await at.press("Finish");
  expect(document.querySelector("[role=alert]")!.textContent).toContain("That code didn't work.");
  expect(at.destination()).toBe("server");

  code.refusal = null;
  await at.press("Finish");
  await at.rest();
  expect(code.sent).toEqual(["pasted-code", "pasted-code"]);
  expect(at.destination()).toMatchObject({ Provider: "openrouter" });
  expect(at.records.some((record) => record.includes("pasted-code"))).toBe(false);
});

it("says when a sign-in expired, and offers another", async () => {
  const at = await dialog({
    provider: "openrouter",
    keys: { openrouter: false },
    signIn: "expired",
  });
  await at.press("Sign in with OpenRouter");
  window.dispatchEvent(new Event("focus"));
  await at.rest();
  expect(document.querySelector("[role=alert]")!.textContent).toContain("sign-in expired");
  expect(at.button("Sign in with OpenRouter")).toBeDefined();
  expect(at.destination()).toBe("server");
});
