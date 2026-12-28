import type { DeviceServiceState } from "@t3tools/contracts";
import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { groupDevices, platformSetup } from "./deviceReadiness";
import { deviceKey, stopDevices } from "./Devices";
import { openDevice, openDevicePicker, powerOffDevice, renameDevice } from "./DeviceTabs";
import { serverFailure } from "./Infrastructure/serverError";
import { type ISurface, surfaceId } from "./RightPanel";
import { hubState, phone, sendDevices } from "./testing/devices";
import { connect } from "./testing/server";
import { closeSurfaces, hideRightPanel } from "./ThreadSession";

const PHONE = phone("phone-1", { name: "Phone One", booted: false });
const TAB = "device:local:phone-1";

/** A thread on screen with the list of devices in its panel. */
async function picking(
  given: { state?: DeviceServiceState; refuse?: boolean; hold?: Promise<void> } = {},
) {
  const sent: string[] = [];
  const answer = (name: string) => {
    sent.push(name);
    if (given.refuse === true) throw serverFailure("server said no");
  };
  const server = await connect({
    commands: {
      openDevice: async (effect: { Input: { deviceId: string } }) => {
        answer("open");
        await given.hold;
        return { hostId: "local", deviceId: effect.Input.deviceId };
      },
      powerOffDevice: () => answer("powerOff"),
      shutDownDevice: () => answer("shutDown"),
      listDevices: (effect: { Input: object }) => void sent.push(JSON.stringify(effect.Input)),
    },
  });
  await server.open();
  await server.runtime.dispatch(openDevicePicker, server.sessionId());
  await settled();
  await sendDevices(server, given.state ?? hubState({ devices: [PHONE] }));
  const right = () => server.session().Panels.Right;
  return {
    server,
    sent,
    right,
    devices: () => server.environment().Local.Devices,
    tabs: () => right().Surfaces.map(surfaceId),
    follows: () => server.runtime.resources().some((held) => held.key === "Devices/Hub"),
    done: async (work: Promise<unknown>) => {
      await work;
      await settled();
    },
  };
}

describe("the list of devices", () => {
  it("is followed only while the panel has a device tab, and looked for once each time", async () => {
    const { server, sent, follows, done } = await picking();
    expect(follows()).toBe(true);
    await sendDevices(server, hubState({ revision: 2 }));
    expect(sent).toEqual(["{}"]);
    await done(server.runtime.dispatch(hideRightPanel, server.sessionId()));
    expect(follows()).toBe(false);
    await done(server.runtime.dispatch(openDevicePicker, server.sessionId()));
    expect([follows(), sent]).toEqual([true, ["{}", "{}"]]);
  });

  it("isn't looked for on a server with devices turned off", async () => {
    const { sent } = await picking({ state: hubState({ hostStatus: "disabled" }) });
    expect(sent).toEqual([]);
  });
});

describe("a device", () => {
  it("takes the list's tab once it opens, and its own name once its tab is renamed to nothing", async () => {
    const { server, right, tabs, done } = await picking();
    await done(server.runtime.dispatch(openDevice, server.sessionId(), "device", PHONE));
    expect([tabs(), right().FrontId]).toEqual([[TAB], TAB]);
    const title = () => (right().Surfaces[0] as Extract<ISurface, { Kind: "device" }>).Title;
    await done(server.runtime.dispatch(renameDevice, server.sessionId(), TAB, " Mine "));
    expect(title()).toBe("Mine");
    await done(server.runtime.dispatch(renameDevice, server.sessionId(), TAB, " "));
    expect(title()).toBeNull();
  });

  it("shows no tab when the list was closed while it started", async () => {
    let release = () => {};
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { server, tabs, done } = await picking({ hold });
    const opening = server.runtime.dispatch(openDevice, server.sessionId(), "device", PHONE);
    await done(server.runtime.dispatch(closeSurfaces, server.sessionId(), ["device"]));
    release();
    await done(opening);
    expect([tabs(), server.session().Device]).toEqual([[], undefined]);
  });

  it("says why it couldn't open, in the list", async () => {
    const { server, tabs, done } = await picking({ refuse: true });
    await done(server.runtime.dispatch(openDevice, server.sessionId(), "device", PHONE));
    expect(tabs()).toEqual(["device"]);
    expect(server.session().Device).toMatchObject({ Pending: null, Error: "server said no" });
  });

  it("goes from the panel once it's off, however it was turned off", async () => {
    for (const how of ["tab", "list"]) {
      const { server, sent, tabs, devices, done } = await picking();
      await done(server.runtime.dispatch(openDevice, server.sessionId(), "device", PHONE));
      await done(
        how === "tab"
          ? server.runtime.dispatch(powerOffDevice, server.sessionId(), {
              HostId: "local",
              DeviceId: PHONE.id,
            })
          : server.runtime.dispatch(stopDevices, devices().$Id, [PHONE]),
      );
      expect(sent.at(-1)).toBe(how === "tab" ? "powerOff" : "shutDown");
      expect([tabs(), devices().Stopping]).toEqual([[], []]);
    }
  });

  it("closing its tab leaves it running", async () => {
    const { server, sent, tabs, done } = await picking();
    await done(server.runtime.dispatch(openDevice, server.sessionId(), "device", PHONE));
    await done(server.runtime.dispatch(closeSurfaces, server.sessionId(), [TAB]));
    expect([tabs(), sent]).toEqual([[], ["{}", "open"]]);
  });

  it("that won't turn off says so", async () => {
    const { server, devices, done } = await picking({ refuse: true });
    await done(server.runtime.dispatch(stopDevices, devices().$Id, [PHONE]));
    expect([devices().Stopping, devices().StopError]).toEqual([[], "server said no"]);
  });
});

it("lists iOS first, then running devices, then by name", () => {
  const groups = groupDevices([
    phone("pixel", { platform: "android" }),
    phone("b", { booted: false }),
    phone("c"),
    phone("a", { booted: false }),
  ]);
  expect(groups.map((group) => group.Devices.map(deviceKey))).toEqual([
    ["local\u0000c", "local\u0000a", "local\u0000b"],
    ["local\u0000pixel"],
  ]);
});

it("tells a missing toolchain from a toolchain without devices", () => {
  const none = hubState();
  expect(platformSetup(none, "android").Message).toContain("no Android device was found");
  const [host] = none.hosts;
  const bare = hubState({
    hosts: [
      { ...host!, platforms: [{ platform: "ios", available: false, reason: "Needs a Mac." }] },
    ],
  });
  expect(platformSetup(bare, "ios")).toEqual({ Ready: false, Message: "Needs a Mac." });
  expect(platformSetup(hubState({ devices: [phone("a")] }), "ios").Ready).toBe(true);
});
