import type { Marker } from "@pierre/diffs/edit";
import type { AssetResource } from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { createEffect, createSignal, Show, untrack } from "solid-js";
import { useEntity, useProvider, useResource, useSelect } from "treflex-solid";

import Environment from "./Environment";
import FileCodeView, { type IFileNotes } from "./FileCodeView";
import { isSelectAllKey, revisionedUrl } from "./filePreview";
import type { ILineRange } from "./fileSelection";
import { useMediaUrl } from "./Markdown";
import { colorScheme } from "./Preferences";
import { rowConnection } from "./Shell";
import { Spinner } from "./ui/Spinner";

// Follows apps/web/src/components/files/fileSurfaceChrome.tsx.

export const NOTICE =
  "shrink-0 border-b border-warning/20 bg-warning-surface px-3 py-1.5 text-2xs text-warning-foreground";

export const SUBHEADER =
  "flex h-10 min-h-10 shrink-0 items-center gap-2 border-b border-border/60 bg-background px-3";

export const counted = (count: number, noun: string, plural = `${noun}s`) =>
  `${count.toLocaleString()} ${count === 1 ? noun : plural}`;

// Follows selectRenderedContentOnSelectAll in fileSurfaceChrome.tsx.
/** Select all takes `container`'s contents, unless a field or a view inside it answered. */
export function selectContents(event: KeyboardEvent, container: HTMLElement) {
  // Sees fields inside a shadow root too, such as a code view's find bar.
  const origin = event.composedPath()[0];
  if (event.defaultPrevented || (origin as Element).matches("input, textarea")) return;
  if (!isSelectAllKey(event, isMacPlatform(navigator.platform))) return;
  event.preventDefault();
  container.ownerDocument.getSelection()?.selectAllChildren(container);
}

export function SurfaceLoading() {
  return (
    <div
      role="status"
      aria-label="Loading file"
      class="flex min-h-0 flex-1 items-center justify-center text-muted-foreground"
    >
      <Spinner size="lg" />
    </div>
  );
}

export function SurfaceFailure(props: {
  message: string;
  detail?: string | undefined;
  onRetry?: () => void;
  /** What `onRetry` does, when not trying again. */
  action?: string;
}) {
  return (
    <div
      role="alert"
      class="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-xs leading-relaxed"
    >
      <div class="space-y-1">
        <p class="text-destructive">{props.message}</p>
        <Show when={props.detail}>
          <p class="text-muted-foreground tabular-nums">{props.detail}</p>
        </Show>
      </div>
      <Show when={props.onRetry}>
        {(retry) => (
          <button
            type="button"
            onClick={() => retry()()}
            class="cursor-pointer rounded-md border border-input px-2.5 py-1 text-xs text-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            {props.action ?? "Try again"}
          </button>
        )}
      </Show>
    </div>
  );
}

export type IQuoteLines = (lines: ILineRange, contents: string) => void;

export function SourceView(props: {
  name: string;
  text: string;
  wrap: boolean;
  revealLine: number | null;
  revealId: number;
  revealedId: number | null;
  onRevealed: (id: number) => void;
  positionKey: string | null;
  onEdit?: ((text: string, base: string) => Promise<void>) | undefined;
  notes?: IFileNotes | undefined;
  /** Puts lines of `contents` in the message. */
  onQuote?: IQuoteLines | undefined;
  /** For a file past the first megabyte; see `FileCodeView`. */
  large?: { Complete: boolean; Highlight: boolean } | undefined;
  /** Told the drawn text's element each time it's drawn. */
  onRendered?: ((node: HTMLElement) => void) | undefined;
  /** Underlines in an editable file. */
  markers?: Marker[] | undefined;
}) {
  const environment = useProvider(Environment);
  const environmentColorScheme = useSelect(colorScheme, environment);
  return (
    <FileCodeView
      name={props.name}
      text={props.text}
      wrap={props.wrap}
      scheme={environmentColorScheme()}
      positionKey={props.positionKey}
      revealLine={props.revealLine}
      revealId={props.revealId}
      revealedId={props.revealedId}
      onRevealed={props.onRevealed}
      onEdit={props.onEdit}
      notes={props.notes}
      onQuote={props.onQuote}
      large={props.large}
      onRendered={props.onRendered}
      markers={props.markers}
    />
  );
}

/** Counts returns of the connection, for a preview that loads again if it hadn't by then. */
export function useReconnects() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const stream = useResource(() => environmentState().Replica.Shell, "Shell/Stream");
  const [reconnects, setReconnects] = createSignal(0);
  createEffect(
    () => rowConnection(stream.status()) === "connected",
    (connected) => {
      if (connected) setReconnects((count) => count + 1);
    },
    { defer: true },
  );
  return reconnects;
}

export function useSignedMedia(resource: AssetResource, revision: () => number) {
  const media = useMediaUrl(resource);
  // Follows WorkspaceImagePreview, WorkspaceVideoPreview and WorkspaceAudioPreview, which sign the
  // URL again on each workspace change.
  createEffect(
    revision,
    () => {
      void media.reload();
    },
    { defer: true },
  );
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const stream = useResource(() => environmentState().Replica.Shell, "Shell/Stream");
  createEffect(
    () => rowConnection(stream.status()) === "connected",
    (connected) => {
      if (connected && untrack(() => media.state.Failed)) void media.retry();
    },
    { defer: true },
  );
  const latest = () =>
    media.state.Url === null
      ? null
      : revisionedUrl(media.state.Url, media.state.FileRevision, revision());
  const revisionKey = () =>
    media.state.FileRevision ?? (revision() === 0 ? null : String(revision()));
  return { media, latest, revisionKey };
}
