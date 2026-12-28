// Follows the recording of apps/web/src/components/settings/MicrophoneTest.tsx.
import { MICROPHONE_PERMISSION_ERROR } from "@t3tools/client-runtime/voice-input";

import { requestMicrophone } from "./microphones";
import workletUrl from "./speech/pcmWorklet.ts?worker&url";

export const TEST_SECONDS = 10;

export interface IMicrophoneTestHooks {
  /** The browser gave access, so the microphones' names can be read. */
  onAccess: () => void;
  onRecording: () => void;
  onLevel: (level: number) => void;
  /** `url` is an object URL, which the caller revokes. */
  onRecorded: (url: string, seconds: number) => void;
  onFailed: (message: string) => void;
}

export interface IMicrophoneTest {
  /** Ends the recording early, which still plays back. */
  stop: () => void;
  /** Lets the microphone go and drops what was recorded. */
  cancel: () => void;
}

const FAILED = "Could not record microphone audio. Try again.";

function openFailure(cause: unknown): string {
  const name = (cause as { name?: unknown } | null)?.name;
  if (name === "NotAllowedError") return MICROPHONE_PERMISSION_ERROR;
  if (name === "NotFoundError") return "No microphone found.";
  return cause instanceof Error ? cause.message : "Could not access the microphone.";
}

/** Records a few seconds for this page alone to play back: nothing is sent anywhere. */
export function testMicrophone(id: string, hooks: IMicrophoneTestHooks): IMicrophoneTest {
  const controller = new AbortController();
  const { signal } = controller;
  const releases: (() => void)[] = [];
  let recorder: MediaRecorder | undefined;
  const release = () => {
    controller.abort();
    for (const run of releases.splice(0)) run();
  };
  const fail = (message: string) => {
    if (signal.aborted) return;
    release();
    hooks.onFailed(message);
  };
  const stop = () => {
    if (recorder !== undefined && recorder.state !== "inactive") recorder.stop();
  };

  const record = async () => {
    const stream = await requestMicrophone(id, signal);
    releases.push(() => stream.getTracks().forEach((track) => track.stop()));
    hooks.onAccess();
    const held = new MediaRecorder(stream);
    recorder = held;
    const chunks: Blob[] = [];
    let startedAt: number | null = null;
    let disconnected = false;
    held.addEventListener("dataavailable", ({ data }) => {
      if (data.size > 0) chunks.push(data);
    });
    held.addEventListener("stop", () => {
      if (signal.aborted) return;
      const blob = new Blob(chunks, { type: held.mimeType });
      if (blob.size === 0 || startedAt === null) {
        fail(disconnected ? "The microphone disconnected." : "No audio was recorded. Try again.");
        return;
      }
      release();
      hooks.onRecorded(URL.createObjectURL(blob), (performance.now() - startedAt) / 1_000);
    });
    held.addEventListener("error", () => fail(FAILED));
    for (const track of stream.getAudioTracks())
      track.addEventListener("ended", () => {
        disconnected = true;
        if (held.state === "inactive") fail("The microphone disconnected.");
        else stop();
      });
    const context = new AudioContext();
    releases.push(() => void context.close().catch(() => undefined));
    await context.audioWorklet.addModule(workletUrl);
    signal.throwIfAborted();
    const meter = new AudioWorkletNode(context, "t3-pcm-capture", {
      channelCount: 1,
      processorOptions: { meterOnly: true },
    });
    releases.push(() => {
      meter.disconnect();
      meter.port.close();
    });
    meter.port.onmessage = ({ data }: MessageEvent<number | "stopped">) => {
      if (!signal.aborted && typeof data === "number") hooks.onLevel(data);
    };
    meter.onprocessorerror = () => fail(FAILED);
    context.createMediaStreamSource(stream).connect(meter);
    meter.connect(context.destination);
    await context.resume();
    signal.throwIfAborted();
    startedAt = performance.now();
    held.start();
    meter.port.postMessage("start", []);
    const timer = setTimeout(stop, TEST_SECONDS * 1_000);
    releases.push(() => clearTimeout(timer));
    hooks.onRecording();
  };
  record().catch((cause: unknown) => fail(openFailure(cause)));

  return {
    stop,
    cancel: () => {
      release();
      stop();
    },
  };
}
