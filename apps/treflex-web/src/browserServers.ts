import {
  CONFIGURED_LOCAL_SERVER_URLS_MAX_ITEMS,
  type DiscoveredLocalServer,
  type DiscoveredLocalServerList,
  PREVIEW_URL_MAX_LENGTH,
} from "@t3tools/contracts";
import { isLoopbackHost } from "@t3tools/shared/preview";
import { parseUrl } from "@t3tools/shared/url";

const loopbackUrl = (raw: string): URL | null => {
  const url = parseUrl(raw);
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) return null;
  return isLoopbackHost(url.hostname) ? url : null;
};

// Follows boundConfiguredLocalServerUrls in apps/web/src/portDiscoveryState.ts.
/** The local addresses among those a project's scripts name, as the server takes them. */
export function configuredServerUrls(urls: readonly string[]): string[] {
  const found = new Map<string, string>();
  for (const raw of urls) {
    if (raw === "" || raw.length > PREVIEW_URL_MAX_LENGTH || raw.trim() !== raw) continue;
    const url = loopbackUrl(raw);
    if (url === null || url.href.length > PREVIEW_URL_MAX_LENGTH) continue;
    const page = new URL(url);
    page.hash = "";
    if (!found.has(page.href)) found.set(page.href, url.href);
    if (found.size >= CONFIGURED_LOCAL_SERVER_URLS_MAX_ITEMS) break;
  }
  return [...found.values()];
}

export interface IPageServer {
  Name: string;
  Host: string;
  Port: number;
  /** The address its card opens: the one a script names, where one does. */
  Url: string;
}

const portOf = (url: URL): number =>
  url.port !== "" ? Number(url.port) : url.protocol === "http:" ? 80 : 443;

const place = (host: string, port: number): string =>
  `${isLoopbackHost(host.toLowerCase()) ? "loopback" : host.toLowerCase()}:${port}`;

// Follows mergeServers in apps/web/src/components/preview/useDiscoveredLocalServers.ts.
/** The running servers an empty tab offers, those the project's scripts name first. */
export function pageServers(
  list: DiscoveredLocalServerList | null,
  configuredUrls: readonly string[],
): IPageServer[] {
  if (list === null) return [];
  const configured = new Map<string, string>();
  for (const raw of configuredUrls) {
    const url = loopbackUrl(raw);
    if (url === null) continue;
    const key = place(url.hostname, portOf(url));
    if (!configured.has(key)) configured.set(key, url.href);
  }
  const named = (server: DiscoveredLocalServer) => configured.get(place(server.host, server.port));
  const rank = (server: DiscoveredLocalServer) => (named(server) === undefined ? 1 : 0);
  return list.servers
    .toSorted((left, right) => rank(left) - rank(right) || left.port - right.port)
    .map((server) => ({
      Name: server.processName || "Listening",
      Host: server.host,
      Port: server.port,
      Url: (list.configuredUrlProbing === true ? undefined : named(server)) ?? server.url,
    }));
}
