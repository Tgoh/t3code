import {
  isLocalLoopbackHost,
  isWildcardHost,
  normalizeHostname,
} from "@t3tools/shared/hostClassification";
import { normalizePreviewUrl } from "@t3tools/shared/preview";

// Follows apps/web/src/browserHistoryStore.ts.

export interface IBrowserVisit {
  Url: string;
  At: number;
  Title?: string;
}

export interface IPage {
  Url: string;
  Title: string;
}

const VISITS_KEPT = 50;
const PROJECTS_KEPT = 20;
const MAX_URL_LENGTH = 2048;
const MAX_TITLE_LENGTH = 512;

/** The address without its credentials, or null for one that isn't a web page. */
export function visitUrl(raw: string): string | null {
  try {
    const parsed = new URL(normalizePreviewUrl(raw));
    parsed.username = parsed.password = "";
    return parsed.href.length > MAX_URL_LENGTH ? null : parsed.href;
  } catch {
    return null;
  }
}

const isLocalHost = (host: string) => isLocalLoopbackHost(host) || isWildcardHost(host);

/** The same for every address of one local server, whichever of the machine's names it uses. */
function visitKey(url: string, serverHost: string): string {
  const parsed = new URL(url);
  const host = normalizeHostname(parsed.hostname);
  if (isLocalHost(host) || host === normalizeHostname(serverHost)) parsed.hostname = "localhost";
  return parsed.href;
}

function titleKey(url: string, serverHost: string): string {
  const parsed = new URL(visitKey(url, serverHost));
  if (parsed.pathname !== "/" && parsed.pathname.endsWith("/"))
    parsed.pathname = parsed.pathname.slice(0, -1);
  return parsed.href;
}

const isLocalUrl = (url: string) => isLocalHost(normalizeHostname(new URL(url).hostname));

const shortTitle = (title: string) => title.trim().slice(0, MAX_TITLE_LENGTH);

/** Moves the address to the front, named by the open page it matches when it has no title yet. */
export function withVisit(
  visits: readonly IBrowserVisit[],
  raw: string,
  at: number,
  serverHost: string,
  pages: readonly IPage[] = [],
): IBrowserVisit[] {
  const url = visitUrl(raw);
  if (url === null) return [...visits];
  const key = visitKey(url, serverHost);
  const same = (visit: IBrowserVisit) => visitKey(visit.Url, serverHost) === key;
  const held = visits.find(same);
  const page = pages.find((open) => {
    const openUrl = visitUrl(open.Url);
    return openUrl !== null && titleKey(openUrl, serverHost) === titleKey(url, serverHost);
  });
  const title = held?.Title ?? shortTitle(page?.Title ?? "");
  // The localhost address still works when the machine's own address changes.
  const kept = held !== undefined && (isLocalUrl(held.Url) || !isLocalUrl(url)) ? held.Url : url;
  const visit = { Url: kept, At: at, ...(title === "" ? {} : { Title: title }) };
  return [visit, ...visits.filter((other) => !same(other))].slice(0, VISITS_KEPT);
}

/** Names the visit to a page that has loaded. A page the person never asked for isn't a visit. */
export function withTitle(
  visits: readonly IBrowserVisit[],
  page: IPage,
  serverHost: string,
): IBrowserVisit[] {
  const url = visitUrl(page.Url);
  const title = shortTitle(page.Title);
  if (url === null || title === "") return [...visits];
  const matches: ((visit: IBrowserVisit) => boolean)[] = [
    (visit) => visit.Url === url,
    (visit) => visitKey(visit.Url, serverHost) === visitKey(url, serverHost),
    (visit) => titleKey(visit.Url, serverHost) === titleKey(url, serverHost),
  ];
  const index = matches.reduce(
    (found, match) => (found === -1 ? visits.findIndex(match) : found),
    -1,
  );
  const held = visits[index];
  return held === undefined ? [...visits] : visits.with(index, { ...held, Title: title });
}

export const withoutVisit = (visits: readonly IBrowserVisit[], raw: string): IBrowserVisit[] => {
  const url = visitUrl(raw);
  return visits.filter((visit) => visit.Url !== url);
};

/** Drops the projects visited longest ago, past the number kept. */
export const recentProjects = (
  held: Record<string, IBrowserVisit[]>,
): Record<string, IBrowserVisit[]> =>
  Object.fromEntries(
    Object.entries(held)
      .filter(([, visits]) => visits.length > 0)
      .toSorted(([, left], [, right]) => right[0]!.At - left[0]!.At)
      .slice(0, PROJECTS_KEPT),
  );
