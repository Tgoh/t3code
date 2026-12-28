import type { PreviewSessionSnapshot } from "@t3tools/contracts";
import { previewStreamDownloadUrl } from "@t3tools/client-runtime/preview/server-browser-stream";
import { faviconUrlForOrigin } from "@t3tools/shared/favicon";
import { parseUrl } from "@t3tools/shared/url";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useResource, useSelect } from "treflex-solid";

import Browser, { forgetVisit } from "./Browser";
import type { IBrowserVisit } from "./browserHistory";
import { configuredServerUrls, pageServers } from "./browserServers";
import { streamAccess } from "./browserStream";
import { Globe, History, RadioTower, X } from "./icons";
import LocalServers, { followServers } from "./LocalServers";
import { threadScripts } from "./ScriptEdits";
import { clockNow, relativeTimeAgo } from "./timestamps";
import { Button, buttonVariants } from "./ui/Button";
import { Empty, EmptyDescription, EmptyMedia, EmptyTitle } from "./ui/Empty";

const RECENTS_SHOWN = 8;

const ROW =
  "flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none";

function PageIcon(props: { url: string }) {
  const [failed, setFailed] = createSignal(false);
  const source = () => (failed() ? null : faviconUrlForOrigin(props.url, 32));
  return (
    <Show
      when={source()}
      fallback={
        <div
          aria-hidden="true"
          class="relative flex size-7 shrink-0 flex-col gap-0.5 overflow-hidden rounded-sm border border-border/60 bg-card p-1 shadow-xs/5"
        >
          <div class="flex gap-0.5">
            <span class="size-[3px] rounded-full bg-destructive/80" />
            <span class="size-[3px] rounded-full bg-warning/80" />
            <span class="size-[3px] rounded-full bg-success/80" />
          </div>
          <div class="mt-[1px] flex flex-1 flex-col gap-0.5">
            <span class="h-[2px] w-full rounded-full bg-muted-foreground/30" />
            <span class="h-[2px] w-3/5 rounded-full bg-muted-foreground/20" />
          </div>
        </div>
      }
    >
      {(url) => (
        <img
          src={url()}
          alt=""
          aria-hidden="true"
          draggable={false}
          class="size-7 shrink-0 rounded object-contain"
          onError={() => setFailed(true)}
        />
      )}
    </Show>
  );
}

function List(props: { icon: JSX.Element; title: string; children: JSX.Element }) {
  return (
    <div class="flex flex-col gap-3">
      <div class="flex items-center gap-2 text-sm text-muted-foreground">
        {props.icon}
        <h2 class="font-medium">{props.title}</h2>
      </div>
      <div class="flex flex-col divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 bg-background">
        {props.children}
      </div>
    </div>
  );
}

function RowText(props: { title: string; detail: string }) {
  return (
    <div class="flex min-w-0 flex-1 flex-col">
      <span dir="auto" class="truncate text-sm font-medium text-foreground">
        {props.title}
      </span>
      <span dir="auto" class="truncate text-xs text-muted-foreground">
        {props.detail}
      </span>
    </div>
  );
}

const visitLabel = (visit: IBrowserVisit): string => {
  const { host, pathname, search, hash } = new URL(visit.Url);
  return `${host}${pathname === "/" ? "" : pathname}${search}${hash}`;
};

function RecentRow(props: {
  visit: IBrowserVisit;
  now: number;
  onOpen: () => void;
  onRemove: () => void;
}) {
  const label = () => visitLabel(props.visit);
  const ago = () => relativeTimeAgo(new Date(props.visit.At).toISOString(), props.now);
  return (
    <div class="group relative flex w-full items-center">
      <button type="button" class={`${ROW} pr-10`} onClick={() => props.onOpen()}>
        <PageIcon url={props.visit.Url} />
        <RowText
          title={props.visit.Title ?? label()}
          detail={props.visit.Title === undefined ? ago() : `${label()} · ${ago()}`}
        />
      </button>
      <button
        type="button"
        aria-label={`Remove ${label()} from history`}
        class="absolute right-3 rounded p-1 text-muted-foreground opacity-0 group-hover:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none [@media(hover:none)]:opacity-100"
        onClick={() => props.onRemove()}
      >
        <X class="size-3.5" />
      </button>
    </div>
  );
}

// Follows PreviewEmptyState in apps/web/src/components/preview/PreviewEmptyState.tsx.
/** What a browser tab with no page offers: the project's recent addresses and running servers. */
export function BrowserStart(props: { onOpen: (url: string) => void }) {
  const browser = useProvider(Browser);
  const browserState = useEntity(browser);
  const dispatch = useDispatch();
  const scripts = useSelect(threadScripts, browser);
  const held = useProvider(LocalServers, () => ({
    EnvironmentId: browserState().EnvironmentId,
    ConfiguredUrls: configuredServerUrls(scripts().flatMap((script) => script.previewUrl ?? [])),
    Stopping: null,
  }));
  const heldState = useEntity(held);
  onSettled(() => void dispatch(followServers, held));
  const found = useResource(() => heldState(), "Details/Servers");
  const servers = createMemo(() => pageServers(found.value() ?? null, heldState().ConfiguredUrls));
  const recents = createMemo(() =>
    browserState()
      .Visits.filter((visit) => parseUrl(visit.Url) !== null)
      .slice(0, RECENTS_SHOWN),
  );
  const now = clockNow();
  return (
    <Show
      when={servers().length > 0 || recents().length > 0}
      fallback={
        <div class="flex h-full">
          <Empty>
            <EmptyMedia variant="icon">
              <Globe class="size-4.5 text-muted-foreground" />
            </EmptyMedia>
            <EmptyTitle>No preview yet</EmptyTitle>
            <EmptyDescription>
              Type a URL above, or run a dev script. Local servers this thread starts will show up
              here automatically.
            </EmptyDescription>
          </Empty>
        </div>
      }
    >
      <div class="scrollbar-gutter-both flex h-full min-h-0 overflow-y-auto px-5 pt-14 pb-8">
        <div class="mx-auto flex w-full max-w-xl flex-col gap-6">
          <Show when={recents().length > 0}>
            <List icon={<History class="size-4 shrink-0" />} title="Recently used">
              <For each={recents()}>
                {(visit) => (
                  <RecentRow
                    visit={visit}
                    now={now}
                    onOpen={() => props.onOpen(visit.Url)}
                    onRemove={() => void dispatch(forgetVisit, browser, visit.Url)}
                  />
                )}
              </For>
            </List>
          </Show>
          <Show when={servers().length > 0}>
            <List icon={<RadioTower class="size-4 shrink-0" />} title="Local servers">
              <For each={servers()}>
                {(server) => (
                  <button type="button" class={ROW} onClick={() => props.onOpen(server.Url)}>
                    <PageIcon url={server.Url} />
                    <RowText title={server.Name} detail={`${server.Host}:${server.Port}`} />
                  </button>
                )}
              </For>
            </List>
            <p class="-mt-3 px-1 text-xs text-muted-foreground">
              Select a live local server to open it in this browser tab.
            </p>
          </Show>
        </div>
      </div>
    </Show>
  );
}

const DNS = "DNS address could not be found";
const TIMED_OUT = "Connection timed out";

// Follows PREVIEW_ERROR_CODE_MESSAGES in apps/web/src/components/preview/previewConstants.ts.
const ERROR_TEXTS: Partial<Record<string, string>> = {
  ERR_NAME_NOT_RESOLVED: DNS,
  ERR_NAME_RESOLUTION_FAILED: DNS,
  ERR_CONNECTION_REFUSED: "Connection refused",
  ERR_SOCKS_CONNECTION_FAILED: "Could not reach this port on the environment",
  ERR_CONNECTION_RESET: "Connection was reset",
  ERR_CONNECTION_CLOSED: "Connection was closed",
  ERR_CONNECTION_TIMED_OUT: TIMED_OUT,
  ERR_INTERNET_DISCONNECTED: "No internet connection",
  ERR_TIMED_OUT: TIMED_OUT,
  ERR_CERT_AUTHORITY_INVALID: "Certificate authority is not trusted",
  ERR_CERT_COMMON_NAME_INVALID: "Certificate hostname mismatch",
  ERR_CERT_DATE_INVALID: "Certificate is expired or not yet valid",
  ERR_TOO_MANY_REDIRECTS: "Too many redirects",
};

export type IFailedPage = Extract<PreviewSessionSnapshot["navStatus"], { _tag: "LoadFailed" }>;

const hostOf = (url: string): string => parseUrl(url)?.host || url;

function FailedPage(props: { title: string; text: JSX.Element; children: JSX.Element }) {
  return (
    <div class="scrollbar-gutter-both absolute inset-0 z-10 flex h-full min-h-0 w-full overflow-y-auto bg-background">
      <div class="mx-auto flex w-full max-w-xl flex-1 flex-col px-8 py-12 sm:py-16">
        <svg
          viewBox="0 0 64 64"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
          aria-hidden="true"
          class="mb-6 size-12 text-muted-foreground/70"
        >
          <path d="M16 12 L48 12 L48 52 L16 52 Z" />
          <path d="M22 22 L42 22 M22 30 L36 30 M22 38 L40 38" stroke-linecap="round" />
          <path d="M52 8 L12 56" stroke-linecap="round" />
        </svg>
        <h1 class="mb-3 text-2xl leading-tight font-semibold text-foreground">{props.title}</h1>
        <p class="text-sm leading-relaxed text-muted-foreground">{props.text}</p>
        {props.children}
      </div>
    </div>
  );
}

const Strong = (props: { children: JSX.Element }) => (
  <span class="font-semibold text-foreground">{props.children}</span>
);

/** Stands in for a file the browser downloaded because it can't show it. */
function FileNotShown(props: { page: IFailedPage; tabId: string }) {
  const browserState = useEntity(useProvider(Browser));
  return (
    <Show when={props.page.download}>
      {(download) => (
        <FailedPage
          title="This file can’t be shown here"
          text={
            <>
              <Strong>{download().fileName}</Strong> from {hostOf(props.page.url)} was downloaded
              instead.
            </>
          }
        >
          <div class="mt-auto flex items-center justify-end gap-2 pt-8">
            <a
              class={buttonVariants({ variant: "outline", size: "sm" })}
              href={props.page.url}
              target="_blank"
              rel="noopener"
            >
              Open in browser
            </a>
            <a
              class={buttonVariants({ size: "sm" })}
              href={previewStreamDownloadUrl(
                {
                  access: streamAccess(),
                  threadId: browserState().ThreadId,
                  tabId: props.tabId,
                },
                download().id,
              )}
              download={download().fileName}
            >
              Download
            </a>
          </div>
        </FailedPage>
      )}
    </Show>
  );
}

// Follows PreviewUnreachable in apps/web/src/components/preview/PreviewUnreachable.tsx.
function Unreachable(props: { page: IFailedPage; onReload: () => void }) {
  const [details, setDetails] = createSignal(false);
  const description = () => props.page.description;
  return (
    <FailedPage
      title="This site can’t be reached"
      text={
        <>
          <Strong>{hostOf(props.page.url)}</Strong>:{" "}
          {ERROR_TEXTS[description()] ?? (description() || "Network error")}.
        </>
      }
    >
      <Show when={details()}>
        <div class="mt-6 rounded-lg border border-border bg-muted/40 p-4 text-sm">
          <p class="mb-2 font-medium text-foreground">Try:</p>
          <ul class="list-disc space-y-1 pl-5 text-muted-foreground">
            <li>Checking your connection</li>
            <li>Confirming the dev server is running</li>
            <li>Checking the proxy and the firewall</li>
          </ul>
        </div>
      </Show>
      <div class="mt-8 text-xs tracking-wide text-muted-foreground/70 uppercase">
        {description() || `ERR_${Math.abs(props.page.code) || "FAILED"}`}
      </div>
      <div class="mt-auto flex items-center justify-between gap-2 pt-8">
        <Button variant="outline" size="sm" onClick={() => setDetails((shown) => !shown)}>
          {details() ? "Hide details" : "Details"}
        </Button>
        <Button size="sm" onClick={() => props.onReload()}>
          Reload
        </Button>
      </div>
    </FailedPage>
  );
}

/** Stands in for a page that failed, or that turned out to be a download. */
export function NotLoaded(props: { page: IFailedPage; tabId: string; onReload: () => void }) {
  return (
    <Show
      when={props.page.download}
      fallback={<Unreachable page={props.page} onReload={props.onReload} />}
    >
      <FileNotShown page={props.page} tabId={props.tabId} />
    </Show>
  );
}
