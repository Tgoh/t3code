import type { AssetResource } from "@t3tools/contracts";
import {
  filePreviewRestoreScrollMessage,
  type FilePreviewScroll,
  isFilePreviewScrollRestored,
  readFilePreviewScroll,
} from "@t3tools/shared/htmlRender";
import { createEffect, createSignal, For, Show, untrack } from "solid-js";
import { useEntity, useProvider, useResource } from "treflex-solid";

import Environment from "./Environment";
import { createPositionMemory, revisionedUrl } from "./filePreview";
import { SurfaceFailure, SurfaceLoading } from "./fileSurface";
import { htmlRenewAt } from "./htmlFrame";
import { useMediaUrl } from "./Markdown";
import { rowConnection } from "./Shell";
import { clockNow } from "./timestamps";
import { cleanupRef } from "./ui/cleanupRef";

// Follows WorkspaceBrowserPreview in apps/web/src/components/files/FilePreviewPanel.tsx and
// FileDocument in BrowserDocumentFrame.tsx.

interface IPage {
  Src: string;
  Url: string;
  Revision: string;
  Reconnects: number;
  RenewAt: number;
}

interface IPages {
  Shown: IPage;
  Next: IPage | null;
}

/** A page whose load never fires, such as one with a stalled image, still replaces the last one. */
const SWAP_TIMEOUT_MS = 5_000;

const savedScrolls = createPositionMemory<FilePreviewScroll>();

const reveal = (page: IPage) => (held: IPages | null) =>
  held?.Next === page ? { Shown: page, Next: null } : held;

export default function HtmlFile(props: {
  resource: AssetResource;
  title: string;
  /** The workspace changes seen since the file opened. */
  revision: number;
  positionKey: string | null;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const stream = useResource(() => environmentState().Replica.Shell, "Shell/Stream");
  const media = useMediaUrl(untrack(() => props.resource));
  // `reload` leaves the last URL in place, which after a failure would show a deleted page again.
  const reload = () => untrack(() => (media.state.Failed ? media.retry() : media.reload()));
  const [reconnects, setReconnects] = createSignal(0);
  const [pages, setPages] = createSignal<IPages | null>(null);
  const [endingUrl, setEndingUrl] = createSignal<string | null>(null);

  createEffect(
    () => props.revision,
    () => void reload(),
    { defer: true },
  );
  let lost = false;
  createEffect(
    () => rowConnection(stream.status()) === "connected",
    (connected) => {
      if (!connected) lost = untrack(pages) !== null;
      else if (lost || untrack(() => media.state.Failed)) {
        lost = false;
        void reload().then(() => setReconnects((count) => count + 1));
      }
    },
  );
  createEffect(
    () => ({
      Url: media.state.Url,
      FileRevision: media.state.FileRevision,
      ExpiresAt: media.state.ExpiresAt,
      Reconnects: reconnects(),
      Failed: media.state.Failed,
    }),
    ({ Url, FileRevision, ExpiresAt, Reconnects, Failed }) => {
      if (Failed) {
        setPages(null);
        restoreOnLoad = scroll;
        return;
      }
      if (Url === null) return;
      const now = clockNow();
      const page: IPage = {
        Src: revisionedUrl(Url, FileRevision, 0),
        Url,
        Revision: FileRevision ?? Url,
        Reconnects,
        RenewAt: htmlRenewAt(ExpiresAt ?? now, now),
      };
      setPages((held) => {
        if (held === null) return { Shown: page, Next: null };
        const latest = held.Next ?? held.Shown;
        const stays =
          latest.Revision === page.Revision &&
          latest.Reconnects === page.Reconnects &&
          (latest.Url === page.Url || untrack(endingUrl) !== latest.Url);
        return stays ? held : { Shown: held.Shown, Next: page };
      });
    },
  );
  createEffect(
    () => {
      const held = pages();
      return held === null ? null : (held.Next ?? held.Shown);
    },
    (page) => {
      if (page === null) return;
      const timer = setTimeout(() => {
        setEndingUrl(page.Url);
        void reload();
      }, page.RenewAt - clockNow());
      return () => clearTimeout(timer);
    },
  );
  createEffect(
    () => pages()?.Next ?? null,
    (next) => {
      if (next === null) return;
      const timer = setTimeout(() => setPages(reveal(next)), SWAP_TIMEOUT_MS);
      return () => clearTimeout(timer);
    },
  );

  const frames = new Map<IPage, HTMLIFrameElement>();
  let scroll = untrack(() => savedScrolls.get(props.positionKey)) ?? null;
  let restoreOnLoad = scroll;
  // Two frames let the browser paint the incoming page before it's uncovered.
  const revealPainted = (page: IPage) =>
    requestAnimationFrame(() => requestAnimationFrame(() => setPages(reveal(page))));
  const windowOf = (page: IPage | null) =>
    page === null ? undefined : frames.get(page)?.contentWindow;
  const listen = cleanupRef((_: HTMLElement) => {
    const onMessage = (event: MessageEvent) => {
      const held = untrack(pages);
      if (held === null || event.source === null) return;
      const position = readFilePreviewScroll(event.data);
      if (position !== undefined) {
        if (event.source !== windowOf(held.Shown)) return;
        scroll = position;
        restoreOnLoad = null;
        savedScrolls.set(
          untrack(() => props.positionKey),
          position,
        );
      } else if (
        held.Next !== null &&
        event.source === windowOf(held.Next) &&
        isFilePreviewScrollRestored(event.data)
      ) {
        revealPainted(held.Next);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  });
  const loaded = (page: IPage) => {
    const incoming = untrack(pages)?.Next === page;
    const restore = incoming ? scroll : restoreOnLoad;
    restoreOnLoad = null;
    if (restore !== null)
      windowOf(page)?.postMessage(filePreviewRestoreScrollMessage(restore), "*");
    else if (incoming) revealPainted(page);
  };
  // The shown frame stays last, so it paints on top and is never moved, which would reload it.
  const stacked = () => {
    const held = pages();
    if (held === null) return [];
    return held.Next === null ? [held.Shown] : [held.Next, held.Shown];
  };
  return (
    <Show
      when={pages() !== null}
      fallback={
        <Show when={media.state.Failed} fallback={<SurfaceLoading />}>
          <SurfaceFailure message="This file is unavailable." onRetry={() => void media.retry()} />
        </Show>
      }
    >
      <div ref={listen} class="relative min-h-0 flex-1">
        <For each={stacked()}>
          {(page) => (
            <iframe
              ref={cleanupRef((element: HTMLIFrameElement) => {
                frames.set(page, element);
                return () => frames.delete(page);
              })}
              src={page.Src}
              title={props.title}
              class="absolute inset-0 size-full border-0"
              style={{ "background-color": "Canvas" }}
              // Never allow-same-origin: the opaque origin keeps the page out of the app's session.
              sandbox="allow-scripts allow-forms allow-popups allow-downloads"
              inert={pages()?.Next === page}
              aria-hidden={pages()?.Next === page ? "true" : undefined}
              onLoad={() => loaded(page)}
            />
          )}
        </For>
      </div>
    </Show>
  );
}
