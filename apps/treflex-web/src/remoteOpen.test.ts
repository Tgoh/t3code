import { AuthAdministrativeClientScopes, type RemoteOpenTarget } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { editors } from "./Environment";
import { openWithEditor } from "./Files";
import { editorUnavailableReason, remoteEditors, remoteOpenMode } from "./remoteOpen";
import { configSnapshot, connect, ENV, replayProvider } from "./testing/server";

const TAILSCALE: RemoteOpenTarget[] = [{ kind: "tailscale", host: "box.tail.ts.net" }];

describe("where editors open", () => {
  it.each([
    ["localhost", undefined, "local-exec"],
    ["127.0.0.1", TAILSCALE, "local-exec"],
    ["[::1]", undefined, "local-exec"],
    [" LocalHost ", undefined, "local-exec"],
    ["box.tail.ts.net", undefined, "remote-unavailable"],
    ["192.168.1.20", [], "remote-unavailable"],
    ["box.tail.ts.net", TAILSCALE, "remote-links"],
  ] as const)("reads %s with targets %o as %s", (hostname, targets, mode) => {
    expect(remoteOpenMode(hostname, targets)).toBe(mode);
  });

  it("says why the editor can't open from here", () => {
    expect(editorUnavailableReason("local-exec", "Desk", [])).toBeNull();
    expect(editorUnavailableReason("remote-unavailable", "Desk", ["vscode"])).toBe(
      "No SSH route to Desk",
    );
    expect(editorUnavailableReason("remote-links", "Desk", ["vscode"])).toBeNull();
    expect(editorUnavailableReason("remote-links", "", [])).toBe(
      "Open from a computer to edit on this machine",
    );
  });

  it("offers no editor on a phone or tablet, an iPad posing as a Mac included", () => {
    const identity = (userAgent: string, platform: string, maxTouchPoints: number) =>
      remoteEditors({ userAgent, platform, maxTouchPoints });
    const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";
    expect(identity("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Win32", 10)).toEqual(["vscode"]);
    expect(identity(mac, "MacIntel", 0)).toEqual(["vscode"]);
    expect(identity(mac, "MacIntel", 5)).toEqual([]);
    expect(identity("Mozilla/5.0 (Linux; Android 16; Pixel 9)", "Linux armv8l", 5)).toEqual([]);
  });

  it("opens a remote machine's files in this computer's editor through a link, never on the server", async () => {
    const links: unknown[] = [];
    const server = await connect({
      commands: {
        environmentInfo: () => ({
          Authenticated: true,
          BootstrapMethods: [],
          EnvironmentId: ENV,
          Label: "Desk",
          FileAttachmentLimit: null,
          UploadRoute: null,
          Hostname: "desk.tail.ts.net",
          Session: { authenticated: true, permissions: [...AuthAdministrativeClientScopes] },
        }),
        openEditorLink: (effect: { Url: string }) => {
          links.push(effect.Url);
        },
      },
    });
    const snapshot = configSnapshot([replayProvider()]);
    await server.sendConfig({
      ...snapshot,
      config: {
        ...snapshot.config,
        availableEditors: ["cursor", "file-manager"],
        remoteOpenTargets: [{ kind: "tailscale", host: "desk.tail.ts.net", username: "sam" }],
      },
    });
    expect(server.runtime.select(editors, server.environment()).Available).toEqual(["vscode"]);
    const open = (path: string, folder: boolean) =>
      server.runtime.dispatch(
        openWithEditor,
        server.environment(),
        path,
        "vscode",
        "Unable to open file",
        folder,
      );
    await open("C:\\code\\a b.ts", false);
    await open("/code", true);
    expect(links).toEqual([
      "vscode://vscode-remote/ssh-remote+sam%40desk.tail.ts.net/C%3A/code/a%20b.ts:1:1",
      "vscode://vscode-remote/ssh-remote+sam%40desk.tail.ts.net/code?windowId=_blank",
    ]);
  });
});
