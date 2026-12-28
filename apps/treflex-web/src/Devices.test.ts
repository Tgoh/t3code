import { DEFAULT_CLIENT_SETTINGS, type DeviceServiceState } from "@t3tools/contracts";
import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { closeFloat } from "./Browser";
import { groupDevices, platformSetup } from "./deviceReadiness";
import { deviceKey, stopDevices } from "./Devices";
import {
  dismissDeviceError,
  openDevice,
  openDevicePicker,
  powerOffDevice,
  renameDevice,
} from "./DeviceTabs";
import { serverFailure } from "./Infrastructure/serverError";
import { type ISurface, surfaceId } from "./RightPanel";
import { hubState, phone, sendDevices, sessionOf } from "./testing/devices";
import { configSnapshot, connect, WIRE_SETTINGS } from "./testing/server";
import { closeSurfaces, hideRightPanel, panels, toggleRightPanel } from "./ThreadSession";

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

  it("shows no tab when the list was closed while it started, though another is turned off", async () => {
    let release = () => {};
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { server, tabs, done } = await picking({ hold });
    const opening = server.runtime.dispatch(openDevice, server.sessionId(), "device", PHONE);
    await done(server.runtime.dispatch(closeSurfaces, server.sessionId(), ["device"]));
    const other = { HostId: "local", DeviceId: "phone-2" };
    await done(server.runtime.dispatch(powerOffDevice, server.sessionId(), other));
    release();
    await done(opening);
    expect([tabs(), server.session().Device]).toEqual([[], undefined]);
  });

  it("goes on opening while another is turned off, whose failure stays until it's dismissed", async () => {
    let release = () => {};
    const given = {
      refuse: false,
      hold: new Promise<void>((resolve) => {
        release = resolve;
      }),
    };
    const { server, sent, tabs, done } = await picking(given);
    const open = () => server.runtime.dispatch(openDevice, server.sessionId(), "device", PHONE);
    const powerOff = () =>
      server.runtime.dispatch(powerOffDevice, server.sessionId(), {
        HostId: "local",
        DeviceId: "phone-2",
      });
    const opening = open();
    await settled();
    await done(powerOff());
    await done(open());
    expect(sent.filter((one) => one === "open")).toHaveLength(1);
    given.refuse = true;
    await done(powerOff());
    const failed = { Error: "server said no" };
    expect(server.session().Device).toMatchObject({ Pending: { id: PHONE.id }, ...failed });
    release();
    await done(opening);
    expect(tabs()).toEqual([TAB]);
    expect(server.session().Device).toMatchObject({ Pending: null, ...failed });
    await done(server.runtime.dispatch(dismissDeviceError, server.sessionId()));
    expect(server.session().Device).toBeUndefined();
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

describe("a device an agent opens", () => {
  const RUNNING = phone("phone-1", { name: "Phone One" });
  const idle = hubState({ devices: [RUNNING], sessions: [sessionOf(RUNNING, "other")] });
  const opened = hubState({ devices: [RUNNING], sessions: [sessionOf(RUNNING)] });

  /** A thread on screen without a panel, on a server whose agents may open devices. */
  async function watching({ auto = true, sheet = false } = {}) {
    const server = await connect({
      commands: {
        storedClientSettings: () => ({
          ...DEFAULT_CLIENT_SETTINGS,
          browserAutoShowFloatingPreview: auto,
        }),
        listDevices: () => {},
        panelIsSheet: () => sheet,
        openDevice: async () => {
          await sendDevices(server, opened);
          return { hostId: "local", deviceId: RUNNING.id };
        },
      },
    });
    await server.sendConfig(
      configSnapshot([], {
        ...WIRE_SETTINGS,
        enableDeviceSupport: true,
        enableAgentDeviceAccess: true,
      }),
    );
    await server.open();
    return {
      server,
      floats: () => server.runtime.select(panels, server.session()).FloatDeviceId,
      tabs: () => server.session().Panels.Right.Surfaces.map(surfaceId),
      done: async (work: Promise<unknown>) => {
        await work;
        await settled();
      },
    };
  }

  it("floats over its thread until it closes, but not one already open or on a phone", async () => {
    for (const sheet of [false, true]) {
      const { server, floats, tabs } = await watching({ sheet });
      await sendDevices(server, idle);
      expect(floats()).toBeNull();
      await sendDevices(server, opened);
      expect([floats(), tabs()]).toEqual([sheet ? null : TAB, []]);
      await sendDevices(server, idle);
      expect(floats()).toBeNull();
    }
    const { server, floats } = await watching();
    await sendDevices(server, opened);
    expect(floats()).toBeNull();
  });

  it("gets a tab when nothing floats by itself, unless the person closed its tab", async () => {
    const { server, floats, tabs, done } = await watching({ auto: false });
    await sendDevices(server, idle);
    await sendDevices(server, opened);
    expect([floats(), tabs()]).toEqual([null, [TAB]]);
    await done(server.runtime.dispatch(closeSurfaces, server.sessionId(), [TAB]));
    await sendDevices(server, idle);
    await sendDevices(server, opened);
    expect(tabs()).toEqual([]);
  });

  it("isn't mistaken for one the person opens in the panel, which floats once that hides", async () => {
    const { server, floats, done } = await watching();
    await sendDevices(server, idle);
    await done(server.runtime.dispatch(openDevicePicker, server.sessionId()));
    await done(server.runtime.dispatch(openDevice, server.sessionId(), "device", RUNNING));
    expect(server.session().Browser.Float).toBeNull();
    await done(server.runtime.dispatch(hideRightPanel, server.sessionId()));
    expect(floats()).toBe(TAB);
    await done(server.runtime.dispatch(toggleRightPanel, server.sessionId()));
    expect(server.session().Browser.Float).toBeNull();
  });
});

it("follows a floating device until it's closed, though agents can't open any", async () => {
  const { server, follows, done } = await picking({
    state: hubState({ devices: [PHONE], sessions: [sessionOf(PHONE)] }),
  });
  await done(server.runtime.dispatch(openDevice, server.sessionId(), "device", PHONE));
  await done(server.runtime.dispatch(hideRightPanel, server.sessionId()));
  expect(follows()).toBe(true);
  await done(server.runtime.dispatch(closeFloat, server.session().Browser.$Id));
  expect(follows()).toBe(false);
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
