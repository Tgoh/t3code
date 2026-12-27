// Follows apps/web/src/components/settings/ConnectionsSettings.logic.ts, whose names these keep
// where they match, formatExpiresInLabel and formatElapsedDurationLabel in
// apps/web/src/timestampFormat.ts, and t3ConnectMcpUrl in apps/web/src/cloud/t3ConnectState.ts.
import {
  type AuthClientMetadata,
  type AuthGrantScope,
  AuthTerminalOperateScope,
  AuthTerminalReadScope,
  type EnvironmentCloudLinkStateResult,
  type ServerAuthPolicy,
} from "@t3tools/contracts";
import { isLocalLoopbackHost, isWildcardHost } from "@t3tools/shared/hostClassification";
import { setPairingTokenOnUrl } from "@t3tools/shared/remote";
import { parseUrl } from "@t3tools/shared/url";

import type { IAccess, IClientSession, IPairingLink } from "./Infrastructure/access";

/** The subject of a session that signed in through T3 Connect. */
export const CLOUD_CONNECT_SUBJECT = "cloud-connect";

/** Keeps terminal:read with terminal:operate, so a script run can't leave shells nobody sees. */
export function togglePairingScope(
  current: readonly AuthGrantScope[],
  scope: AuthGrantScope,
  checked: boolean,
): readonly AuthGrantScope[] {
  const without = current.filter((held) => held !== scope);
  if (!checked) {
    return scope === AuthTerminalReadScope
      ? without.filter((held) => held !== AuthTerminalOperateScope)
      : without;
  }
  const next = [...without, scope];
  return scope === AuthTerminalOperateScope && !next.includes(AuthTerminalReadScope)
    ? [...next, AuthTerminalReadScope]
    : next;
}

export const sortPairingLinks = (links: readonly IPairingLink[]): IPairingLink[] =>
  links.toSorted((left, right) => Date.parse(right.CreatedAt) - Date.parse(left.CreatedAt));

export const sortClients = (clients: readonly IClientSession[]): IClientSession[] =>
  clients.toSorted(
    (left, right) =>
      Number(right.Current) - Number(left.Current) ||
      Number(right.Connected) - Number(left.Connected) ||
      Date.parse(right.IssuedAt) - Date.parse(left.IssuedAt),
  );

const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

export const scopeCount = (count: number) => counted(count, "scope");

export function summarizeAccess(access: IAccess): string {
  const clients = counted(access.Clients.length, "client");
  return access.Links.length === 0
    ? clients
    : `${clients} · ${counted(access.Links.length, "pairing link")}`;
}

const DEVICE_TYPES: Record<AuthClientMetadata["deviceType"], string | null> = {
  desktop: "Desktop",
  mobile: "Mobile",
  tablet: "Tablet",
  bot: "Bot",
  unknown: null,
};

const present = (value: string | null | undefined): value is string => value != null;

export const clientDetails = ({ Client }: IClientSession): string =>
  [DEVICE_TYPES[Client.deviceType], Client.os, Client.browser, Client.ipAddress]
    .filter(present)
    .join(" · ");

export const clientName = ({ Client, Subject }: IClientSession): string =>
  Client.label ?? ([Client.os, Client.browser].filter(present).join(" · ") || Subject);

/** A short name for a T3 Connect device: its label, or what it runs on. */
export const connectDeviceName = (client: AuthClientMetadata | null): string =>
  client?.label ?? client?.os ?? client?.browser ?? "this device";

/** How a T3 Connect device describes itself. It can say anything, so the code is what to trust. */
export function describeConnectDevice(client: AuthClientMetadata | null): string {
  const parts = [client?.label, client?.os, client?.browser, client?.ipAddress].filter(present);
  return parts.length > 0 ? [...new Set(parts)].join(" · ") : "Unknown device";
}

export const isServerNetworkAccessible = (
  policy: ServerAuthPolicy | null,
  directEndpoints: number,
): boolean =>
  policy === "remote-reachable" || (policy === "loopback-browser" && directEndpoints > 0);

/** The link another device opens to pair, or null where this page's address means that device. */
export function pairingUrl(credential: string, href: string): string | null {
  const url = new URL("/pair", href);
  if (isLocalLoopbackHost(url.hostname) || isWildcardHost(url.hostname)) return null;
  // Every `.localhost` name resolves to loopback (RFC 6761), so it names the scanning device.
  if (/(?:^|\.)localhost\.?$/u.test(url.hostname)) return null;
  // WHATWG URL serializes IPv4-mapped IPv6 loopback (127.0.0.0/8) and wildcard (0.0.0.0) in hex.
  if (/^\[::ffff:(?:7f[\da-f]{2}:|0:0\]$)/u.test(url.hostname)) return null;
  return setPairingTokenOnUrl(url, credential).toString();
}

export const isTunnelActive = (link: EnvironmentCloudLinkStateResult): boolean =>
  link.linkRevoked !== true && (link.managedTunnelActive ?? link.linked);

// The URL ends up in commands people paste into a shell, so only plain DNS names pass.
const TUNNEL_HOSTNAME = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

export function tunnelMcpUrl(link: EnvironmentCloudLinkStateResult | null): string | null {
  const url = parseUrl(`https://${link?.tunnelHostname ?? ""}`);
  return url !== null && TUNNEL_HOSTNAME.test(url.hostname) ? `${url.origin}/mcp` : null;
}

/** Agents only sign in over https or loopback, so a plain-http LAN address has no MCP URL. */
export function localMcpUrl(href: string): string | null {
  const url = new URL("/mcp", href);
  return url.protocol === "https:" || isLocalLoopbackHost(url.hostname) ? url.toString() : null;
}

const unit = (count: number, name: string) => `${count}${name}`;

export function elapsedDuration(iso: string, now: number): string {
  const seconds = Math.floor((now - Date.parse(iso)) / 1000);
  if (seconds < 5) return "just now";
  if (seconds < 60) return unit(seconds, "s");
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return unit(minutes, "m");
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? unit(hours, "h") : unit(Math.floor(hours / 24), "d");
}

export function expiresIn(iso: string, now: number): string {
  const total = Math.floor((Date.parse(iso) - now) / 1000);
  if (total < 0) return "Expired";
  if (total < 5) return "Expires in a moment";
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const parts = [
    days > 0 ? unit(days, "d") : null,
    hours > 0 ? unit(hours, "h") : null,
    minutes > 0 ? unit(minutes, "m") : null,
    seconds > 0 ? unit(seconds, "s") : null,
  ];
  return `Expires in ${parts.filter(present).join(" ")}`;
}
