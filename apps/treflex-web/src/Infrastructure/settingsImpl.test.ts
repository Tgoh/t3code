import { ClientSettingsSchema, DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { IWireClientSettings } from "./settings";
import {
  refreshProvidersImpl,
  storeClientSettingsImpl,
  storedClientSettingsImpl,
} from "./settingsImpl";

const requested = vi.hoisted(() => [] as unknown[]);

vi.mock("./commandsImpl", () => ({
  inEnvironment: vi.fn(),
  onceRegistered: () => Promise.resolve(),
}));
vi.mock("@t3tools/client-runtime/rpc", async (original) => {
  const { Effect } = await import("effect");
  return {
    ...(await original<object>()),
    requestGuarded: (_tag: string, input: unknown) => {
      requested.push(input);
      return Effect.void;
    },
  };
});

const encodeSaved = Schema.encodeSync(Schema.toCodecJson(ClientSettingsSchema));

const KEY = "t3code:client-settings:v1";

function stubStorage(entries: Record<string, string>) {
  const held = new Map(Object.entries(entries));
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => void held.set(key, value),
    removeItem: (key: string) => void held.delete(key),
  });
  return held;
}

const read = () =>
  storedClientSettingsImpl.fn({ $Type: "storedClientSettings" }) as IWireClientSettings;

describe("client settings in localStorage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("loads a value the previous build saved, and saves it back unchanged", () => {
    const saved = JSON.stringify(
      encodeSaved({
        ...DEFAULT_CLIENT_SETTINGS,
        chatWidth: "wide",
        followUpBehavior: "steer",
      }),
    );
    const held = stubStorage({
      [KEY]: saved,
      "reflex:follow-up-queue-default:v1": "1",
      "reflex:project-sort-moved:v1": "1",
      "treflex:file-link-panel-default:v1": "1",
    });
    const loaded = read();
    expect(loaded).toMatchObject({ chatWidth: "wide", followUpBehavior: "steer" });

    storeClientSettingsImpl.fn({ $Type: "storeClientSettings", Settings: loaded });
    expect(held.get(KEY)).toBe(saved);
  });

  it("fills the keys an older value lacks with their defaults", () => {
    stubStorage({ [KEY]: '{"chatWidth":"wide"}', "reflex:follow-up-queue-default:v1": "1" });
    expect(read()).toMatchObject({ chatWidth: "wide", confirmThreadDelete: true });
  });

  it("switches file links to the side panel once, leaving a follow-up choice alone", () => {
    const saved = JSON.stringify(
      encodeSaved({
        ...DEFAULT_CLIENT_SETTINGS,
        followUpBehavior: "steer",
        fileLinkOpenTarget: "dialog",
      }),
    );
    const held = stubStorage({ [KEY]: saved, "reflex:follow-up-queue-default:v1": "1" });
    expect(read()).toMatchObject({ followUpBehavior: "steer", fileLinkOpenTarget: "panel" });
    held.set(KEY, saved);
    expect(read().fileLinkOpenTarget).toBe("dialog");
  });

  it("takes over the project sort earlier builds kept under their own key, once", () => {
    const saved = JSON.stringify(
      encodeSaved({ ...DEFAULT_CLIENT_SETTINGS, sidebarProjectSortOrder: "updated_at" }),
    );
    const held = stubStorage({
      [KEY]: saved,
      "reflex:follow-up-queue-default:v1": "1",
      "reflex-web:project-sort": '"manual"',
    });
    expect(read().sidebarProjectSortOrder).toBe("manual");
    expect(held.has("reflex-web:project-sort")).toBe(false);
    held.set(KEY, saved);
    expect(read().sidebarProjectSortOrder).toBe("updated_at");
  });

  it.each([
    ["no saved sort", {}],
    ["an unreadable saved sort", { "reflex-web:project-sort": '"sideways"' }],
  ])("keeps the manual order earlier builds showed with %s, once", (_label, legacy) => {
    const saved = JSON.stringify(
      encodeSaved({ ...DEFAULT_CLIENT_SETTINGS, sidebarProjectSortOrder: "updated_at" }),
    );
    const held = stubStorage({
      [KEY]: saved,
      "reflex:follow-up-queue-default:v1": "1",
      ...legacy,
    });
    expect(read().sidebarProjectSortOrder).toBe("manual");
    expect(held.has("reflex-web:project-sort")).toBe(false);
    held.set(KEY, saved);
    expect(read().sidebarProjectSortOrder).toBe("updated_at");
  });
});

describe("refreshing usage limits", () => {
  it("asks only for limits, read afresh when the person refreshed", async () => {
    requested.length = 0;
    await refreshProvidersImpl.fn({
      $Type: "refreshProviders",
      EnvironmentId: "e",
      Automatic: false,
    });
    await refreshProvidersImpl.fn({
      $Type: "refreshProviders",
      EnvironmentId: "f",
      Automatic: true,
    });
    expect(requested).toMatchObject([
      { limitsOnly: true, fresh: true },
      { limitsOnly: true, fresh: false },
    ]);
  });
});
