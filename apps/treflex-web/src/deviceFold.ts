// Follows apps/web/src/components/device/deviceFold.ts, with the reading and the change from
// deviceHubAtoms.ts and DeviceAndroidFoldControls.tsx beside it.
import {
  type DeviceHubAccess,
  withDeviceHubQuery,
} from "@t3tools/client-runtime/device/hub-access";
import { createEffect, createMemo, createSignal } from "solid-js";

import { hubAccess, type IDeviceStreamState } from "./deviceStream";
import { errorText } from "./errorText";

const RETRY_MS = 3_000;
const CHANGE_TIMEOUT_MS = 12_000;
const POSTURES = ["closed", "half_opened", "opened", "flipped", "tent"] as const;

export type IAndroidPosture = "closed" | "opened";

export interface IAndroidFoldState {
  Supported: boolean;
  Posture: (typeof POSTURES)[number] | null;
  HingeAngle: number | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parseFold(payload: unknown): IAndroidFoldState {
  const fold = isRecord(payload) && payload.ok === true ? payload.fold : null;
  if (isRecord(fold)) {
    const { supported, hingeAngle } = fold;
    const posture = fold.posture === null ? null : POSTURES.find((known) => known === fold.posture);
    const angled =
      hingeAngle === null || (typeof hingeAngle === "number" && Number.isFinite(hingeAngle));
    if (typeof supported === "boolean" && posture !== undefined && angled) {
      return { Supported: supported, Posture: posture, HingeAngle: hingeAngle };
    }
  }
  throw new Error("Unexpected Android fold response.");
}

async function requestFold(
  access: DeviceHubAccess,
  deviceId: string,
  signal: AbortSignal,
  posture?: IAndroidPosture,
): Promise<IAndroidFoldState> {
  const query = new URLSearchParams({ device: deviceId });
  const response = await fetch(
    withDeviceHubQuery(`${access.httpBase}/vendor/serve-emu/api/fold?${query}`, access),
    {
      cache: "no-store",
      credentials: "include",
      signal,
      ...(posture === undefined
        ? {}
        : {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ posture }),
          }),
    },
  );
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null);
    const reason = isRecord(payload) ? payload.error : null;
    throw new Error(
      typeof reason === "string" ? reason : `Fold command failed (${response.status}).`,
      { cause: response.status },
    );
  }
  return parseFold(await response.json());
}

const angleOf = (fold: IAndroidFoldState): number =>
  fold.HingeAngle ?? (fold.Posture === "closed" ? 0 : 180);

/** How an Android device is folded, read while its picture is live, and changed from the rail. */
export function createAndroidFold(
  device: { HostId: string; DeviceId: string },
  stream: () => IDeviceStreamState,
) {
  const access = hubAccess(device.HostId);
  const [fold, setFold] = createSignal<IAndroidFoldState | null>(null);
  // The hinge as the 3D view shows it, which moves before the device answers.
  const [angle, setAngle] = createSignal<number | null>(null);
  const [pending, setPending] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const settle = (next: IAndroidFoldState) => {
    setFold(next);
    setAngle(next.Supported ? angleOf(next) : null);
  };
  // Folding resizes the screen, so a new size is a reason to read again. A change being made owns
  // the posture: a read meanwhile could bring back the old one.
  const readKey = createMemo(() => {
    const { Status: status, Screen: screen } = stream();
    if (status !== "streaming" || pending() || screen === null) return null;
    return `${screen.width}x${screen.height}`;
  });
  createEffect(readKey, (key) => {
    if (key === null) return;
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      requestFold(access, device.DeviceId, controller.signal).then(
        (next) => {
          if (!controller.signal.aborted) settle(next);
        },
        (failure: unknown) => {
          if (controller.signal.aborted) return;
          if (failure instanceof Error && failure.cause === 401) return;
          retry = setTimeout(read, RETRY_MS);
        },
      );
    };
    read();
    return () => {
      controller.abort();
      clearTimeout(retry);
    };
  });
  let busy = false;
  const change = async (posture: IAndroidPosture) => {
    const before = fold();
    if (busy || before === null) return;
    busy = true;
    setPending(true);
    setError(null);
    setAngle(posture === "closed" ? 0 : 180);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), CHANGE_TIMEOUT_MS);
    try {
      settle(await requestFold(access, device.DeviceId, controller.signal, posture));
    } catch (cause) {
      setAngle(angleOf(before));
      setError(controller.signal.aborted ? "Fold command timed out." : errorText(cause));
    } finally {
      clearTimeout(timeout);
      busy = false;
      setPending(false);
    }
  };
  return { fold, angle, pending, error, change };
}

export type IAndroidFold = ReturnType<typeof createAndroidFold>;
