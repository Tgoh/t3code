// Follows resolveRemoteOpenState in apps/web/src/remoteOpen.ts for a browser on its primary
// environment, with no desktop bridge and no SSH profile, and LOOPBACK_HOSTNAMES and
// isLoopbackHostname in apps/web/src/environments/primary/target.ts.

import type { EditorId, RemoteOpenTarget } from "@t3tools/contracts";

import { browserClientOs, type BrowserIdentity } from "./stockFiles";

/**
 * `local-exec` runs editors and file managers on the server's machine, which is this client's
 * only when it reaches the server at a loopback address. `remote-links` opens an editor on this
 * client's own machine, which reaches the server's files over SSH.
 */
export type IRemoteOpenMode = "local-exec" | "remote-links" | "remote-unavailable";

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "::1", "localhost"]);

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTNAMES.has(
    hostname
      .trim()
      .toLowerCase()
      .replace(/^\[(.*)\]$/, "$1"),
  );
}

export function remoteOpenMode(
  hostname: string,
  remoteOpenTargets: ReadonlyArray<RemoteOpenTarget> | undefined,
): IRemoteOpenMode {
  if (isLoopbackHostname(hostname)) return "local-exec";
  return remoteOpenTargets !== undefined && remoteOpenTargets.length > 0
    ? "remote-links"
    : "remote-unavailable";
}

// Follows remoteFallbackEditors in apps/web/src/remoteOpen.ts.
/** The editors a link can open on this client's machine: none on a phone or tablet. */
export function remoteEditors(identity: BrowserIdentity = navigator): EditorId[] {
  const os = browserClientOs(identity);
  return os === "iOS" || os === "Android" ? [] : ["vscode"];
}

/** Follows `unavailableReason` in apps/web/src/components/chat/OpenInPicker.tsx. */
export function editorUnavailableReason(
  mode: IRemoteOpenMode,
  label: string,
  editors: ReadonlyArray<EditorId>,
): string | null {
  const machine = label.length > 0 ? label : "this machine";
  if (mode === "remote-unavailable") return `No SSH route to ${machine}`;
  if (mode === "remote-links" && editors.length === 0) {
    return `Open from a computer to edit on ${machine}`;
  }
  return null;
}

/** The menu's line on what a link needs, until one was opened. */
export const remoteOpenHint = (label: string) =>
  `Opens over SSH. Needs your key on ${label.length > 0 ? label : "this machine"}`;
