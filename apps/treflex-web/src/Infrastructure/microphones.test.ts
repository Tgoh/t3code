import type { MicrophoneEntry } from "@t3tools/client-runtime/voice-input";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { chooseMicrophone, requestMicrophone } from "./microphones";

afterEach(() => vi.unstubAllGlobals());

const DESK: MicrophoneEntry = { kind: "device", deviceId: "desk", label: "Desk" };
const HEADSET: MicrophoneEntry = { kind: "device", deviceId: "headset", label: "Headset" };
const DEFAULT: MicrophoneEntry = { kind: "default" };

function devices(...ids: string[]) {
  const enumerateDevices = vi.fn<() => Promise<unknown[]>>(async () => [
    { kind: "videoinput", deviceId: "camera", label: "Camera" },
    ...ids.map((deviceId) => ({ kind: "audioinput", deviceId, label: deviceId })),
  ]);
  const opened: unknown[] = [];
  const getUserMedia = async ({ audio }: { audio: unknown }) => {
    opened.push(audio);
    const wanted = audio === true ? null : (audio as { deviceId: { exact: string } }).deviceId;
    if (wanted !== null && !ids.includes(wanted.exact))
      throw Object.assign(new Error("gone"), { name: "OverconstrainedError" });
    return { getTracks: () => [] };
  };
  vi.stubGlobal("navigator", { mediaDevices: { enumerateDevices, getUserMedia } });
  return { enumerateDevices, opened };
}

describe("choosing a microphone", () => {
  it("takes the first connected one, and never looks where no order was saved", async () => {
    const { enumerateDevices } = devices("desk");
    expect(await chooseMicrophone(undefined)).toBe("");
    expect(enumerateDevices).not.toHaveBeenCalled();
    expect(await chooseMicrophone([HEADSET, DESK, DEFAULT])).toBe("desk");
    expect(await chooseMicrophone([HEADSET, DEFAULT, DESK])).toBe("");
  });

  it("opens the system's default when the chosen one has gone", async () => {
    const { opened } = devices("desk");
    const { signal } = new AbortController();
    await requestMicrophone("desk", signal);
    await requestMicrophone("headset", signal);
    expect(opened).toEqual([
      { deviceId: { exact: "desk" } },
      { deviceId: { exact: "headset" } },
      true,
    ]);
  });
});
