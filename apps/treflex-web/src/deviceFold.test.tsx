import { createRoot, createSignal, flush } from "solid-js";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { createAndroidFold } from "./deviceFold";
import type { IDeviceStreamState } from "./deviceStream";

afterEach(() => vi.unstubAllGlobals());

const answer = (posture: string, hingeAngle: number) =>
  Response.json({ ok: true, fold: { supported: true, posture, hingeAngle } });

it("moves to the fold asked for at once, and goes back when the device refuses it", async () => {
  const asked: { Method: string; Reply: (response: Response) => void }[] = [];
  vi.stubGlobal(
    "fetch",
    (_url: string, init: RequestInit) =>
      new Promise<Response>((resolve) => {
        asked.push({ Method: init.method ?? "GET", Reply: resolve });
      }),
  );
  const { fold, resize, dispose } = createRoot((stop) => {
    const [stream, setStream] = createSignal({
      Status: "streaming",
      Screen: { width: 800, height: 900 },
    } as IDeviceStreamState);
    return {
      dispose: stop,
      resize: () =>
        setStream((held) => ({ ...held, Screen: { width: 400, height: 900 } }) as typeof held),
      fold: createAndroidFold({ HostId: "local", DeviceId: "fold-1" }, stream),
    };
  });
  flush();
  asked[0]!.Reply(answer("opened", 180));
  await vi.waitFor(() => expect(fold.angle()).toBe(180));

  const change = fold.change("closed");
  flush();
  expect([fold.angle(), fold.pending()]).toEqual([0, true]);
  resize();
  flush();
  expect(asked.map(({ Method }) => Method)).toEqual(["GET", "POST"]);

  asked[1]!.Reply(Response.json({ error: "The hinge is stuck." }, { status: 500 }));
  await change;
  flush();
  expect([fold.angle(), fold.pending(), fold.error()]).toEqual([180, false, "The hinge is stuck."]);
  expect(asked.map(({ Method }) => Method)).toEqual(["GET", "POST", "GET"]);
  dispose();
});
