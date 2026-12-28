import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { expect, it, onTestFinished } from "vite-plus/test";

import Environment from "./Environment";
import { SnoozePresetsRow } from "./SnoozePresetsRow";
import { configSnapshot, connect, WIRE_SETTINGS } from "./testing/server";

it("takes up snooze options changed on another client while the row is open", async () => {
  const server = await connect();
  const send = async (minutes: number) => {
    const snoozePresets = [{ kind: "after", minutes }];
    await server.sendConfig(configSnapshot([], { ...WIRE_SETTINGS, snoozePresets }) as never);
    await settled();
    flush();
  };
  await send(60);
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <SnoozePresetsRow />
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  flush();
  const amounts = () => [...host.querySelectorAll("input")].map((input) => input.value);
  expect(amounts()).toEqual(["1"]);
  await send(180);
  expect(amounts()).toEqual(["3"]);
});
