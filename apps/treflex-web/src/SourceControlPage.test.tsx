import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { fireResource, settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import type { ITrackerCredential, IWireTracker } from "./Infrastructure/sourceControlSettings";
import type { IWireShellItem } from "./Infrastructure/wire";
import { openView } from "./Settings";
import type { IDiscoveredHost, IDiscovery } from "./sourceControlDiscovery";
import {
  bindTracker,
  cancelSignIn,
  connectTracker,
  scanSourceControl,
  signInToHost,
} from "./SourceControlPage";
import { SourceControlSettings } from "./SourceControlSettings";
import { connect, type IEffectStubs } from "./testing/server";

const SECRET = "made-up-value";
const PROJECT = { id: "project-1", title: "One", workspaceRoot: "/repo" };
const PAGE = { Kind: "settings", Page: "source-control" } as const;

const login = (account: string, active = false) => ({
  host: "github.com",
  account,
  active,
  authenticated: true,
});

const github = (more: Partial<IDiscoveredHost> = {}): IDiscoveredHost => ({
  Kind: "github",
  Label: "GitHub",
  Executable: "gh",
  Available: true,
  Version: "gh version 2",
  InstallHint: "Install gh.",
  Auth: {
    Status: "authenticated",
    Account: "octo-me",
    Detail: null,
    Logins: [login("octo-me", true), login("octo-work")],
  },
  AppSignIn: true,
  ...more,
});

const found = (...Hosts: IDiscoveredHost[]): IDiscovery => ({ VersionControl: [], Hosts });

const linear = {
  tracker: "linear",
  displayName: "Linear",
  scopeNoun: "team",
  connected: true,
  account: "Me",
  workspace: null,
  detail: null,
  credential: { label: "Personal API key", helpUrl: null },
  scopes: [
    { key: "ENG", name: "Engineering" },
    { key: "OPS", name: "Operations" },
  ],
} as unknown as IWireTracker;

Element.prototype.getAnimations = () => [];
Element.prototype.scrollIntoView = () => {};
beforeEach(() => {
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

async function opened(commands: IEffectStubs = {}) {
  const server = await connect({
    commands: {
      scanSourceControl: () => found(github()),
      listTrackers: () => ({ trackers: [linear], bindings: {} }),
      cancelSignIn: () => {},
      ...commands,
    },
  });
  await server.sendShell({
    kind: "snapshot",
    snapshot: { snapshotSequence: 1, projects: [PROJECT], threads: [] },
  } as unknown as IWireShellItem);
  await server.runtime.dispatch(openView, server.envId(), PAGE);
  await settled();
  const page = () => server.environment().Local.SourceControlPage!;
  return { server, page, id: page().$Id };
}

type IOpened = Awaited<ReturnType<typeof opened>>;

function shown({ server, page }: IOpened) {
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <SourceControlSettings state={page()} />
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
  const labelled = (label: string) =>
    document.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;
  const button = (text: string) =>
    [...document.querySelectorAll("button")].find((entry) => entry.textContent.trim() === text)!;
  const press = async (element: HTMLElement) => {
    element.click();
    flush();
    await settled();
    flush();
  };
  return { host, labelled, button, press };
}

describe("the Source control page", () => {
  it("scans as it opens, keeps what it found through a failed rescan, and goes with the page", async () => {
    let fails = false;
    const app = await opened({
      scanSourceControl: () => {
        if (fails) throw serverFailure("Lost the server.");
        return found(github());
      },
    });
    expect(app.page().Discovery?.Hosts).toHaveLength(1);
    fails = true;
    await app.server.runtime.dispatch(scanSourceControl, app.id);
    expect(app.page().Discovery?.Hosts).toHaveLength(1);
    expect(app.page().DiscoveryError).toBe("Lost the server.");
    await app.server.runtime.dispatch(openView, app.server.envId(), null);
    expect(app.server.environment().Local.SourceControlPage).toBeNull();
  });

  it("scans again on coming back to the window, but not within ten seconds", async () => {
    let scans = 0;
    const app = await opened({
      scanSourceControl: () => {
        scans += 1;
        return found(github());
      },
    });
    const comeBack = async () => {
      await fireResource(app.server.runtime, app.page(), "SourceControl/Return", {});
      await settled();
    };
    await comeBack();
    expect(scans).toBe(1);
    app.server.device.Now += 10_000;
    await comeBack();
    expect(scans).toBe(2);
  });
});

describe("issue trackers", () => {
  it("keep a credential out of the state and the records, and hand back a refusal", async () => {
    const sent: ITrackerCredential[] = [];
    let refusal: string | null = "Linear rejected the API key.";
    const app = await opened({
      connectTracker: (effect) => {
        sent.push(effect.Credential);
        return refusal;
      },
    });
    const records: unknown[] = [];
    app.server.runtime.on("record", (record) => records.push(record));
    const credential = {
      Tracker: "linear",
      AccountId: null,
      AddAccount: false,
      Token: SECRET,
      Fields: {},
    };
    const connecting = () => app.server.runtime.dispatch(connectTracker, app.id, credential);
    expect(await connecting()).toBe("Linear rejected the API key.");
    refusal = null;
    expect(await connecting()).toBeNull();
    expect(sent.map((entry) => entry.Token)).toEqual([SECRET, SECRET]);
    expect(records.length).toBeGreaterThan(0);
    expect(JSON.stringify([app.server.runtime.state, records])).not.toContain(SECRET);
  });

  it("link a project to several scopes and unlink it, and put a refused link in a toast", async () => {
    const bindings: Record<string, never> = {};
    const sent: unknown[] = [];
    let fails = false;
    const app = await opened({
      listTrackers: () => ({ trackers: [linear], bindings: structuredClone(bindings) }),
      bindTracker: ({ Input }) => {
        if (fails) throw serverFailure("Not allowed.");
        sent.push(Input);
        if (Input.binding === null) delete bindings[Input.projectId];
        else bindings[Input.projectId] = Input.binding as never;
      },
    });
    const bind = async (scopes: string[]) => {
      await app.server.runtime.dispatch(bindTracker, app.id, linear, "project-1", scopes);
      await settled();
    };
    await bind(["ENG", "OPS"]);
    const both = { tracker: "linear", scope: "ENG", additionalScopes: ["OPS"] };
    expect(app.page().Trackers?.bindings).toEqual({ "project-1": both });
    await bind([]);
    expect(app.page().Trackers?.bindings).toEqual({});
    expect(sent).toEqual([
      { projectId: "project-1", binding: both },
      { projectId: "project-1", binding: null },
    ]);
    fails = true;
    await bind(["ENG"]);
    expect(app.page().Trackers?.bindings).toEqual({});
    expect(app.server.takeToasts()).toMatchObject([{ Title: "Project not linked" }]);
  });
});

describe("signing in through the host's app", () => {
  const prompt = {
    UserCode: "ABCD-1234",
    VerificationUri: "https://github.com/login/device",
    ExpiresAt: 0,
  };

  it("shows the code until it's approved, then scans", async () => {
    let approve!: () => void;
    let scans = 0;
    const app = await opened({
      scanSourceControl: () => {
        scans += 1;
        return found(github());
      },
      startSignIn: () => prompt,
      waitForSignIn: () => new Promise<void>((resolve) => (approve = resolve)),
    });
    const { host, labelled, button, press } = shown(app);
    await press(labelled("Toggle GitHub details"));
    button("Sign in with GitHub").click();
    await vi.waitFor(() => expect(app.page().SignIn?.Prompt).toEqual(prompt));
    flush();
    expect(host.textContent).toContain("Waiting for approval · code expires at");
    expect(button("Cancel")).toBeDefined();
    approve();
    await settled();
    flush();
    expect(app.page().SignIn).toBeNull();
    expect(scans).toBe(2);
  });

  it("offers another try after a failure, and a cancelled one leaves nothing behind", async () => {
    let refuse: ((error: unknown) => void) | undefined;
    const app = await opened({
      startSignIn: () => prompt,
      waitForSignIn: () => new Promise<void>((_, reject) => (refuse = reject)),
    });
    const { host, labelled, button, press } = shown(app);
    await press(labelled("Toggle GitHub details"));
    const signingIn = app.server.runtime.dispatch(signInToHost, app.id, "github", "github.com");
    await vi.waitFor(() => expect(refuse).toBeDefined());
    refuse!(serverFailure("The code expired."));
    await signingIn;
    flush();
    expect(host.querySelector("[role=alert]")?.textContent).toBe("The code expired.");
    expect(button("Try again")).toBeDefined();

    refuse = undefined;
    const again = app.server.runtime.dispatch(signInToHost, app.id, "github", "github.com");
    await vi.waitFor(() => expect(refuse).toBeDefined());
    await app.server.runtime.dispatch(cancelSignIn, app.id);
    refuse!(serverFailure("Cancelled."));
    await again;
    expect(app.page().SignIn).toBeNull();
  });
});

it("hides each login until asked, and saves the account picked for a host", async () => {
  const patches: unknown[] = [];
  const app = await opened({
    updateServerSettings: (effect) => {
      patches.push(effect.Patch);
      return {};
    },
  });
  const { host, labelled, press } = shown(app);
  await press(labelled("Toggle GitHub details"));
  expect(host.textContent).not.toContain("octo-me");
  await press(labelled("Reveal GitHub accounts"));
  expect(host.textContent).toContain("Active gh account (octo-me)");
  await press(labelled("Use GitHub on github.com"));
  expect(patches).toEqual([
    { sourceControlHosts: { github: { hosts: { "github.com": { enabled: false } } } } },
  ]);
});
