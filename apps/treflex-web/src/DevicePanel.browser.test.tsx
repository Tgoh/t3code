import { render } from "@solidjs/web";
import type { DeviceServiceState } from "@t3tools/contracts";
import { flush, Show } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider, useEntity, useProvider } from "treflex-solid";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "./index.css";
import DevicePanel from "./DevicePanel";
import { openDevice, openDevicePicker } from "./DeviceTabs";
import Environment from "./Environment";
import { type ISurface, shownSurface } from "./RightPanel";
import { hubState, phone, sendDevices, sessionOf } from "./testing/devices";
import { connect } from "./testing/server";
import ThreadSession from "./ThreadSession";

const REFUSED_URL = "nobody://home";
const PHONE = phone("phone-1", { name: "Phone One" });
const DETAIL = {
  Data: {
    hostId: "local",
    deviceId: "phone-1",
    settings: { appearance: "light", textSize: "default" },
    foregroundApp: null,
    readAt: "",
  },
  Error: null,
};

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function Shown() {
  const sessionState = useEntity(useProvider(ThreadSession));
  const surface = (): Extract<ISurface, { Kind: "device" }> | null => {
    const held: ISurface | null = shownSurface(sessionState().Panels.Right);
    return held?.Kind === "device" ? held : null;
  };
  return <Show when={surface()}>{(held) => <DevicePanel surface={held()} />}</Show>;
}

async function mount(state: DeviceServiceState) {
  await page.viewport(800, 900);
  const sent: { Name: string; Input: unknown }[] = [];
  const keep =
    <T,>(name: string, answer: T) =>
    (effect: { Input: unknown }) => {
      sent.push({ Name: name, Input: effect.Input });
      return answer;
    };
  const server = await connect({
    commands: {
      openDevice: keep("open", { hostId: "local", deviceId: "phone-1" }),
      shutDownDevice: keep("shutDown", undefined),
      configureDevices: keep("configure", undefined),
      listDevices: () => {},
      deviceDetail: () => DETAIL,
      deviceAction: (effect: { Input: unknown }) => {
        sent.push({ Name: "action", Input: effect.Input });
        if ((effect.Input as { url?: string }).url === REFUSED_URL)
          return { Data: null, Error: "No app opens that." };
        return {
          ...DETAIL,
          Data: { ...DETAIL.Data, settings: { appearance: "dark", textSize: "default" } },
        };
      },
      environmentInfo: () => ({
        Authenticated: true,
        BootstrapMethods: [],
        EnvironmentId: "env",
        Label: "Test",
        FileAttachmentLimit: null,
        UploadRoute: null,
        Hostname: "localhost",
        Session: { authenticated: true, permissions: ["settings:write"] },
      }),
    },
  });
  await server.open();
  await server.runtime.dispatch(openDevicePicker, server.sessionId());
  await settled();
  await sendDevices(server, state);
  const host = document.body.appendChild(document.createElement("div"));
  host.style.cssText = "display:flex;width:400px;height:800px";
  cleanups.push(
    render(
      () => (
        <TreflexProvider value={server.runtime}>
          <Environment value={server.environment()}>
            <ThreadSession value={server.session()}>
              <Shown />
            </ThreadSession>
          </Environment>
        </TreflexProvider>
      ),
      host,
    ),
  );
  flush();
  return { server, sent, host };
}

interface IFakeSocket {
  onmessage?: (event: { data: ArrayBuffer }) => void;
}

/** A hub whose iOS screen comes as an image, with the input socket the real client opens. */
function fakeHub() {
  const said: { Tag: number; Body: unknown }[] = [];
  const sockets: IFakeSocket[] = [];
  vi.stubGlobal("VideoDecoder", undefined);
  Reflect.deleteProperty(globalThis, "VideoDecoder");
  vi.stubGlobal("RTCPeerConnection", undefined);
  vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(() => {});
  vi.stubGlobal("fetch", () => Promise.resolve(new Response("prime")));
  vi.stubGlobal(
    "WebSocket",
    class {
      static OPEN = 1;
      readyState = 1;
      onmessage?: (event: { data: ArrayBuffer }) => void;
      constructor(readonly url: string) {
        sockets.push(this);
      }
      send(message: string | Uint8Array) {
        if (typeof message === "string") return;
        said.push({
          Tag: message[0]!,
          Body: JSON.parse(new TextDecoder().decode(message.subarray(1))),
        });
      }
      close() {}
    },
  );
  return {
    said,
    sockets,
    admit: async () => {
      await expect.poll(() => sockets.length).toBe(1);
      const screen = new TextEncoder().encode(
        JSON.stringify({ width: 400, height: 800, orientation: "portrait" }),
      );
      sockets[0]!.onmessage?.({ data: Uint8Array.of(0x83).buffer });
      sockets[0]!.onmessage?.({ data: Uint8Array.of(0x82, ...screen).buffer });
    },
  };
}

describe("picking a device", () => {
  it("offers to open or stop a running one and to start a stopped one", async () => {
    const stopped = phone("phone-2", { name: "Phone Two", booted: false });
    const { sent } = await mount(hubState({ devices: [stopped, PHONE] }));
    await expect.element(page.getByText("iOS Simulators")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Start Phone Two" })).toBeVisible();
    expect(page.getByRole("button", { name: "Stop Phone Two" }).query()).toBeNull();
    await page.getByRole("button", { name: "Stop Phone One" }).click();
    await page.getByRole("button", { name: "Open Phone One" }).click();
    await expect.poll(() => sent.map(({ Name }) => Name)).toEqual(["shutDown", "open"]);
  });

  it("hides a warning that's dismissed until it says something else", async () => {
    const warned = (detail: string) =>
      hubState({
        devices: [PHONE],
        hostStatuses: { local: { status: "ready", detail, incompletePlatforms: ["android"] } },
      } as never);
    const { server } = await mount(warned("adb timed out"));
    const text = page.getByText("Android list on This machine may be incomplete.");
    await expect.element(text).toBeVisible();
    await page.getByRole("button", { name: "Dismiss device warning for This machine" }).click();
    await expect.poll(() => text.query()).toBeNull();
    await sendDevices(server, warned("adb crashed"));
    await expect.element(text).toBeVisible();
    await sendDevices(server, warned("adb timed out"));
    await expect.element(text).toBeVisible();
  });

  it("walks through setup first, whose Cancel takes the tab away", async () => {
    const { server, sent } = await mount(hubState({ onboardingCompleted: false }));
    await page.getByRole("button", { name: "Continue" }).click();
    await expect.element(page.getByText("Check simulator support")).toBeVisible();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Done" }).click();
    await expect
      .poll(() => sent)
      .toEqual([{ Name: "configure", Input: { onboardingCompleted: true } }]);
    await page.getByRole("button", { name: "Back" }).click();
    await page.getByRole("button", { name: "Back" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect.poll(() => server.session().Panels.Right.Surfaces).toEqual([]);
    expect(server.session().Panels.Right.Open).toBe(true);
  });
});

describe("a device on screen", () => {
  async function live() {
    const hub = fakeHub();
    const mounted = await mount(hubState({ devices: [PHONE], sessions: [sessionOf(PHONE)] }));
    const { server } = mounted;
    await server.runtime.dispatch(openDevice, server.sessionId(), "device", PHONE);
    await settled();
    flush();
    await hub.admit();
    await expect.element(page.getByRole("button", { name: "Home" })).toBeEnabled();
    const screen = page.getByRole("application", { name: "iOS Simulator screen" });
    await expect.element(screen).toBeInTheDocument();
    return { ...mounted, ...hub, screen };
  }

  it("takes one finger at a time, and ends a lost one where it last was", async () => {
    const { said, screen } = await live();
    const picture = screen.element().querySelector("canvas")!.parentElement!.parentElement!;
    picture.setPointerCapture = () => {};
    picture.getBoundingClientRect = () => new DOMRect(0, 0, 400, 800);
    const send = (type: string, pointerId: number, x: number) =>
      picture.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId,
          pointerType: "touch",
          clientX: 400 * x,
          clientY: 400,
        }),
      );
    send("pointerdown", 7, 0.25);
    send("pointerdown", 8, 0.75);
    send("pointermove", 8, 0.8);
    send("pointermove", 7, 0.5);
    send("lostpointercapture", 7, 0);
    send("pointerup", 7, 0);
    expect(said.filter(({ Tag }) => Tag === 0x03).map(({ Body }) => Body)).toEqual([
      { type: "begin", x: 0.25, y: 0.5 },
      { type: "move", x: 0.5, y: 0.5 },
      { type: "end", x: 0.5, y: 0.5 },
    ]);
  });

  it("takes keys while it has focus, but not a paste's own", async () => {
    const { said, screen } = await live();
    (screen.element() as HTMLElement).focus();
    await userEvent.keyboard("a");
    await userEvent.keyboard("{Control>}v{/Control}");
    const down = said.filter(({ Tag, Body }) => Tag === 0x06 && (Body as any).type === "down");
    expect(down.map(({ Body }) => (Body as { usage: number }).usage)).toEqual([0x04, 0xe0]);
  });

  it("changes its appearance and shows the one it then has", async () => {
    const { sent } = await live();
    await page.getByRole("button", { name: "Switch device to dark mode" }).click();
    await expect
      .element(page.getByRole("button", { name: "Switch device to light mode" }))
      .toBeEnabled();
    expect(sent.at(-1)?.Input).toMatchObject({ type: "setAppearance", value: "dark" });
  });

  it("keeps a link typed in its tools until it has opened it", async () => {
    await live();
    await page.getByRole("button", { name: "Device tools" }).click();
    const link = page.getByPlaceholder("https://… or myapp://");
    await link.fill(REFUSED_URL);
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("No app opens that.")).toBeVisible();
    await expect.element(link).toHaveValue(REFUSED_URL);
    await link.fill("notes://home");
    await userEvent.keyboard("{Enter}");
    await expect.element(link).toHaveValue("");
    expect(page.getByText("No app opens that.").query()).toBeNull();
  });

  it("asks its own host for the screen, and lets go of it with the tab", async () => {
    const { server, host, sockets } = await live();
    expect((sockets[0] as unknown as { url: string }).url).toContain("hostId=local");
    await page.getByRole("button", { name: "More device actions" }).click();
    await page.getByRole("menuitem", { name: "Close device panel" }).click();
    await expect.poll(() => server.session().Panels.Right.Surfaces).toEqual([]);
    expect(host.querySelector("canvas")).toBeNull();
  });
});
