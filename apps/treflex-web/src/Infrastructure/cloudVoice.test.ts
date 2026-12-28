import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { requireCloudKey, startSignIn, transcribeInCloud } from "./cloudVoice";
import type { ICloudDestination, IVoiceDestination } from "./preferences";

const PICKED: ICloudDestination = {
  Provider: "openrouter",
  Model: "openai/whisper-large-v3-turbo",
  Grant: "grant-1",
};
const OPTIONS = {
  speechLanguage: "en",
  speechTranslateToEnglish: false,
  speechCustomWords: [],
  speechRemoveFillerWords: true,
  speechSilenceFiltering: true,
};

/** A server that answers every request with `answer`, and what this browser has stored. */
function browser(answer: () => Response, stored: IVoiceDestination) {
  const requested: { Url: string; Redirect: string | undefined }[] = [];
  vi.stubGlobal("localStorage", {
    getItem: (key: string) =>
      key === "reflex-web:voice-destination" ? JSON.stringify(stored) : null,
  });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    requested.push({ Url: url, Redirect: init?.redirect });
    return answer();
  });
  onTestFinished(() => void vi.unstubAllGlobals());
  const send = () =>
    transcribeInCloud(PICKED, new Uint8Array(8), OPTIONS, new AbortController().signal);
  return { requested, send };
}

it("sends a recording to the service and model that were picked, and never to a redirect", async () => {
  const at = browser(() => Response.json({ text: "hello" }), PICKED);
  expect(await at.send()).toBe("hello");
  expect(at.requested).toEqual([
    {
      Url: "/api/voice/cloud/openrouter/transcribe?model=openai%2Fwhisper-large-v3-turbo",
      Redirect: "error",
    },
  ]);
});

it.each<[string, IVoiceDestination]>([
  ["turned voice off", "off"],
  ["went back to the server", "server"],
  ["cleared the choice", null],
  ["picked the same service again", { ...PICKED, Grant: "grant-2" }],
])("sends nothing once another tab %s", async (_name, stored) => {
  const at = browser(() => Response.json({ text: "hello" }), stored);
  await expect(at.send()).rejects.toThrow("Your recording was not sent.");
  expect(at.requested).toEqual([]);
});

it("says what the service refused, in the words the server has for it", async () => {
  const refused = { _tag: "CloudSpeechError", provider: "openrouter", reason: "rate-limit" };
  const at = browser(() => Response.json(refused, { status: 422 }), PICKED);
  await expect(at.send()).rejects.toThrow("OpenRouter reached a usage limit.");
});

it("doesn't wait for a sign-in whose page the browser blocked", async () => {
  const signIn = { authorizationUrl: "https://openrouter.ai/auth", state: "a".repeat(43) };
  browser(() => Response.json(signIn), "server");
  vi.stubGlobal("location", { origin: "http://localhost:5733" });
  vi.stubGlobal("window", { open: () => null });
  await expect(startSignIn()).rejects.toThrow("Couldn’t start signing in with OpenRouter.");
});

it("needs a key for the service before it records", async () => {
  const at = browser(() => Response.json({ openai: true, xai: false }), PICKED);
  const { signal } = new AbortController();
  await requireCloudKey("openai", signal);
  await expect(requireCloudKey("xai", signal)).rejects.toThrow(
    "Add your xAI API key in Settings → Voice.",
  );
  await expect(requireCloudKey("openrouter", signal)).rejects.toThrow("OpenRouter API key");
  expect(at.requested.map(({ Url }) => Url)).toEqual([
    "/api/voice/cloud/keys",
    "/api/voice/cloud/keys",
    "/api/voice/cloud/keys?warm=openrouter",
  ]);
});
