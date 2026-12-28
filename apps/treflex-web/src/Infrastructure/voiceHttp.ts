import { speechModelDownloadErrorDetail } from "@t3tools/client-runtime/voice-input";
import {
  CloudSpeechError,
  EnvironmentInternalError,
  EnvironmentRequestInvalidError,
  OpenRouterSignInError,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { serverFailure, serverFetch } from "./serverError";

const decodeInternalError = Schema.decodeUnknownOption(EnvironmentInternalError);
const decodeCloudError = Schema.decodeUnknownOption(
  Schema.Union([CloudSpeechError, OpenRouterSignInError]),
);

const decodeInvalidError = Schema.decodeUnknownOption(EnvironmentRequestInvalidError);

export function voiceFailureMessage(status: number, body: unknown): string {
  const cloud = Option.getOrUndefined(decodeCloudError(body));
  if (Option.getOrUndefined(decodeInvalidError(body))?.reason === "speech_model_unmatched")
    return "No file at that path matches a supported model variant that is not installed yet.";
  return (
    cloud?.message ??
    speechModelDownloadErrorDetail(Option.getOrUndefined(decodeInternalError(body))) ??
    `Voice request failed with HTTP ${status}.`
  );
}

export const voicePost = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/** Audio and keys never follow a redirect to another host. */
export async function voiceRequest(path: string, init: RequestInit): Promise<Response> {
  const response = await serverFetch(path, { ...init, redirect: "error" });
  if (!response.ok) {
    throw serverFailure(
      voiceFailureMessage(response.status, await response.json().catch(() => null)),
    );
  }
  return response;
}

export const voiceJson = async <T>(path: string, init: RequestInit): Promise<T> =>
  (await (await voiceRequest(path, init)).json()) as T;
