// Follows browserMicrophones.ts and requestMicrophone.ts in apps/web/src/speech, without the
// desktop app's audio service restart.
import {
  type BrowserMicrophone,
  type MicrophoneEntry,
  preferredMicrophoneId,
} from "@t3tools/client-runtime/voice-input";

export type IMicrophone = BrowserMicrophone;

/** The audio inputs the browser reports. Ids and labels stay empty until it has permission. */
export async function listMicrophones(): Promise<IMicrophone[]> {
  if (navigator.mediaDevices?.enumerateDevices === undefined) return [];
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  return devices
    .filter((device) => device.kind === "audioinput")
    .map(({ deviceId, label }) => ({ deviceId, label }));
}

/** The first connected microphone of `order`, or an empty string for the system's default. */
export async function chooseMicrophone(
  order: readonly MicrophoneEntry[] | undefined,
): Promise<string> {
  return order === undefined ? "" : preferredMicrophoneId(order, await listMicrophones());
}

/** Opens a microphone by id. One that has gone falls back to the system's default. */
export async function requestMicrophone(id: string, signal: AbortSignal): Promise<MediaStream> {
  const open = (audio: MediaTrackConstraints | true) =>
    navigator.mediaDevices.getUserMedia({ audio });
  const stream = await open(id === "" ? true : { deviceId: { exact: id } }).catch(
    (error: unknown) => {
      const name = (error as { name?: unknown } | null)?.name;
      if (id === "" || (name !== "OverconstrainedError" && name !== "NotFoundError")) throw error;
      signal.throwIfAborted();
      return open(true);
    },
  );
  if (signal.aborted) {
    stream.getTracks().forEach((track) => track.stop());
    signal.throwIfAborted();
  }
  return stream;
}
