// Follows the cloud requests in packages/client-runtime/src/voice-input/environment.ts.
import {
  CloudSpeechError,
  CloudSpeechKeys,
  CloudSpeechModels,
  type CloudSpeechProvider,
  OpenRouterSignIn,
  OpenRouterSignInStatus,
  type SecretReference,
  type SpeechTranscriptionOptions,
} from "@t3tools/contracts";
import { encodeSpeechPcmRequest } from "@t3tools/shared/speech";
import { isWebUrl } from "@t3tools/shared/url";
import * as Schema from "effect/Schema";
import { defineEffect, type Effect, implementation } from "treflex";

import { type ICloudDestination, storedVoiceDestination } from "./preferences";
import { answerOf, type IAnswer, refusalOf, serverFailure } from "./serverError";
import { voiceJson, voicePost, voiceRequest } from "./voiceHttp";

const TRANSCRIBE_TIMEOUT_MS = 130_000;

const decodeKeys = Schema.decodeUnknownSync(CloudSpeechKeys);
const decodeModels = Schema.decodeUnknownSync(CloudSpeechModels);
const decodeSignIn = Schema.decodeUnknownSync(OpenRouterSignIn);
const decodeSignInStatus = Schema.decodeUnknownSync(OpenRouterSignInStatus);

export type ICloudKeys = { [Provider in CloudSpeechProvider]?: boolean };

const readKeys = async (signal: AbortSignal | null, warm = ""): Promise<ICloudKeys> => ({
  ...decodeKeys(await voiceJson("/api/voice/cloud/keys" + warm, { signal })),
});

interface ICloudKeysEffect extends Effect {
  $Type: "cloudVoiceKeys";
}

/** Which services the server holds a key for; the keys themselves never leave it. */
export const cloudKeysEffect = defineEffect<ICloudKeysEffect, ICloudKeys>("cloudVoiceKeys");

export interface ICloudModel {
  id: string;
  name: string;
}

interface ICloudModelsEffect extends Effect {
  $Type: "cloudVoiceModels";
}

/** The models OpenRouter transcribes with, which the server reads from OpenRouter. */
export const cloudModelsEffect = defineEffect<ICloudModelsEffect, ICloudModel[]>(
  "cloudVoiceModels",
);

interface ISaveCloudKeyEffect extends Effect {
  $Type: "saveCloudVoiceKey";
  Provider: CloudSpeechProvider;
  /** Null removes it. */
  Key: string | SecretReference | null;
}

/** Answers with why the key wasn't saved, or null once it is. */
export const saveCloudKeyEffect = defineEffect<ISaveCloudKeyEffect, string | null>(
  "saveCloudVoiceKey",
  { redact: true },
);

export interface ISignIn {
  State: string;
  /** OpenRouter can't return to this server, so it shows a code to paste instead. */
  PasteCode: boolean;
}

interface IStartSignInEffect extends Effect {
  $Type: "startOpenRouterSignIn";
}

/** Opens OpenRouter's page, which makes a key for the server once the person agrees. */
export const startSignInEffect = defineEffect<IStartSignInEffect, IAnswer<ISignIn>>(
  "startOpenRouterSignIn",
  { redact: true },
);

interface IFinishSignInEffect extends Effect {
  $Type: "finishOpenRouterSignIn";
  State: string;
  Code: string;
}

/** Answers with why the code wasn't taken, or null once the server has its key. */
export const finishSignInEffect = defineEffect<IFinishSignInEffect, string | null>(
  "finishOpenRouterSignIn",
  { redact: true },
);

export type ISignInStatus = OpenRouterSignInStatus["status"];

interface ISignInStatusEffect extends Effect {
  $Type: "openRouterSignInStatus";
  State: string;
}

/** Where a sign-in stands; null when the server couldn't say. */
export const signInStatusEffect = defineEffect<ISignInStatusEffect, ISignInStatus | null>(
  "openRouterSignInStatus",
  { redact: true },
);

const SIGN_IN = "/api/voice/cloud/openrouter/sign-in";

/**
 * Whether the page opened, as `openExternal` in apps/web/src/localApi.ts does it: with `noopener`,
 * `open` answers null even when it worked, which would hide a blocked pop-up.
 */
function openPage(url: string): boolean {
  const opened = isWebUrl(url) ? window.open("", "_blank") : null;
  if (opened === null) return false;
  opened.opener = null;
  const link = opened.document.createElement("a");
  link.href = url;
  link.rel = "noreferrer";
  opened.document.body.append(link);
  link.click();
  return true;
}

export async function startSignIn(): Promise<ISignIn> {
  const callback = new URL("/api/voice/cloud/openrouter/callback", location.origin);
  const returns = callback.protocol === "https:" || callback.hostname === "localhost";
  const { authorizationUrl, state } = decodeSignIn(
    await voiceJson(SIGN_IN, voicePost({ callbackUrl: returns ? callback.toString() : null })),
  );
  if (!openPage(authorizationUrl))
    throw serverFailure("Couldn’t start signing in with OpenRouter. Try again.");
  return { State: state, PasteCode: !returns };
}

export const cloudVoiceImpls = [
  implementation(cloudKeysEffect, (_effect, action) => readKeys(action?.signal ?? null)),
  implementation(cloudModelsEffect, async (_effect, action) => {
    const signal = action?.signal ?? null;
    const { models } = decodeModels(
      await voiceJson("/api/voice/cloud/openrouter/models", { signal }),
    );
    return models.map(({ id, name }) => ({ id, name }));
  }),
  implementation(saveCloudKeyEffect, ({ Provider, Key }) =>
    refusalOf(voiceRequest(`/api/voice/cloud/${Provider}/key`, voicePost({ key: Key }))),
  ),
  implementation(startSignInEffect, () => answerOf(startSignIn())),
  implementation(finishSignInEffect, ({ State, Code }) =>
    refusalOf(voiceRequest(`${SIGN_IN}/code`, voicePost({ state: State, code: Code }))),
  ),
  implementation(signInStatusEffect, async ({ State }) => {
    const answer = await answerOf(
      voiceJson<unknown>(`${SIGN_IN}/status`, voicePost({ state: State })),
    );
    return answer.Error === null ? decodeSignInStatus(answer.Data).status : null;
  }),
];

/** Also has the server read OpenRouter's catalogue while the person talks, as stock does. */
export async function requireCloudKey(provider: CloudSpeechProvider, signal: AbortSignal) {
  const keys = await readKeys(signal, provider === "openrouter" ? "?warm=openrouter" : "");
  if (keys[provider] !== true)
    throw serverFailure(new CloudSpeechError({ provider, reason: "missing-key" }).message);
}

/** Whether this destination is still the one picked, in this tab or any other. */
function stillPicked({ Grant }: ICloudDestination): boolean {
  const now = storedVoiceDestination();
  return now !== null && typeof now === "object" && now.Grant === Grant;
}

export async function transcribeInCloud(
  destination: ICloudDestination,
  pcm: Uint8Array<ArrayBuffer>,
  options: SpeechTranscriptionOptions,
  signal: AbortSignal,
): Promise<string> {
  const { Provider, Model } = destination;
  const model = Model === null ? "" : `?${new URLSearchParams({ model: Model })}`;
  const body = encodeSpeechPcmRequest(pcm, options);
  if (!stillPicked(destination))
    throw serverFailure("The transcription destination changed. Your recording was not sent.");
  const { text } = await voiceJson<{ text: string }>(
    `/api/voice/cloud/${Provider}/transcribe${model}`,
    {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body,
      signal: AbortSignal.any([signal, AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS)]),
    },
  );
  return text;
}
