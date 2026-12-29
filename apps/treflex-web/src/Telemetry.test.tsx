import {
  AuthAdministrativeClientScopes,
  AuthOrchestrationReadScope,
  type ServerTelemetryStatus,
  type TelemetryTier,
} from "@t3tools/contracts";
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireServerConfig } from "./Infrastructure/settings";
import { offersTier, telemetryOf } from "./Telemetry";
import { TelemetrySettings } from "./TelemetrySettings";
import { configSnapshot, connect, replayProvider, WIRE_SETTINGS } from "./testing/server";

beforeEach(() => {
  Element.prototype.getAnimations = () => [];
  Element.prototype.scrollIntoView = () => {};
  HTMLDialogElement.prototype.show = HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
  };
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

const at = (tier: TelemetryTier, more: Partial<ServerTelemetryStatus> = {}) => ({
  effectiveTier: tier,
  configuredTier: tier,
  ...more,
});

const settingsAt = (telemetryTier: TelemetryTier) => ({ ...WIRE_SETTINGS, telemetryTier });

async function opened(tier: TelemetryTier, answer?: () => ServerTelemetryStatus) {
  const writes: unknown[] = [];
  const server = await connect({
    commands: {
      setTelemetryTier: (effect) => {
        writes.push([effect.Tier, effect.Raise]);
        return answer?.() ?? at(effect.Tier);
      },
    },
  });
  const snapshot = configSnapshot([replayProvider()], settingsAt(tier) as never);
  await server.sendConfig({
    ...snapshot,
    config: {
      ...snapshot.config,
      environment: { capabilities: { telemetryTiers: true } },
      observability: { telemetry: at(tier) },
    },
  });
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <TelemetrySettings />
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  const press = async (element: Element | undefined | null) => {
    (element as HTMLElement).click();
    flush();
    await settled();
    flush();
  };
  flush();
  const named = (selector: string, name: string) =>
    [...document.querySelectorAll(selector)].find((held) => held.textContent.trim() === name);
  const trigger = () => host.querySelector("[aria-label='Telemetry level']")!;
  return {
    server,
    writes,
    trigger,
    pick: async (name: string) => {
      await press(trigger());
      await press(named("[role=option]", name));
    },
    dialog: () => document.querySelector("[role=alertdialog]"),
    confirm: (name: string) => press(named("[role=alertdialog] button", name)),
  };
}

describe("the server's telemetry level", () => {
  it("asks before turning off, and shows the level the server publishes", async () => {
    const page = await opened("minimal");
    await page.pick("Off");
    expect(page.writes).toEqual([]);
    await page.confirm("Turn off");
    expect(page.writes).toEqual([["off", false]]);
    expect(page.trigger().textContent).toContain("Minimal");
    await page.server.sendConfig({
      version: 1,
      type: "settingsUpdated",
      payload: { settings: settingsAt("off"), telemetry: at("off") },
    });
    flush();
    expect(page.trigger().textContent).toContain("Off");
  });

  it("asks before sending anything from a server that's off, and not from Minimal to Full", async () => {
    const off = await opened("off");
    await off.pick("Full");
    expect(off.dialog()!.textContent).toContain("Use Full telemetry?");
    await off.confirm("Cancel");
    expect(off.writes).toEqual([]);
    const minimal = await opened("minimal");
    await minimal.pick("Full");
    expect(minimal.writes).toEqual([["full", true]]);
  });

  it("says so when the server refuses or keeps its level", async () => {
    const refused = await opened("minimal", () => {
      throw serverFailure("Telemetry is locked to off by DO_NOT_TRACK.");
    });
    await refused.pick("Full");
    expect(refused.server.takeToasts()).toMatchObject([
      {
        Title: "Telemetry not changed",
        Description: "Telemetry is locked to off by DO_NOT_TRACK.",
      },
    ]);
    const kept = await opened("minimal", () => at("minimal"));
    await kept.pick("Full");
    expect(kept.server.takeToasts()).toMatchObject([{ Description: "The server kept Minimal." }]);
  });

  it("can't be changed while locked, read-only or from an older server", () => {
    const config = (telemetry?: ServerTelemetryStatus) =>
      ({
        environment: { capabilities: { telemetryTiers: true } },
        observability: { telemetry },
      }) as unknown as IWireServerConfig;
    const session = (permissions: readonly string[]) =>
      ({ authenticated: true, permissions }) as never;
    const owner = session(AuthAdministrativeClientScopes);
    const locked = at("minimal", {
      effectiveTier: "off",
      lockedBy: "environment",
      lockDetail: "DO_NOT_TRACK",
    });
    expect(telemetryOf(config(locked), owner)).toMatchObject({
      Tier: "off",
      Note: "Locked by DO_NOT_TRACK",
      Editable: false,
    });
    expect(telemetryOf(config(at("full")), session([AuthOrchestrationReadScope]))).toMatchObject({
      Tier: "full",
      Note: "Read-only",
      Editable: false,
    });
    expect(telemetryOf(config(), owner)).toMatchObject({ Tier: null, Note: "Older version" });
    const paused = telemetryOf(config(at("minimal", { paused: true })), owner);
    expect([offersTier(paused, "full"), offersTier(paused, "off")]).toEqual([false, true]);
  });
});
