import type { AssetResource } from "@t3tools/contracts";
import { isLocalLoopbackHost } from "@t3tools/shared/hostClassification";
import {
  createEffect,
  createMemo,
  createSignal,
  lazy,
  Loading,
  Match,
  Show,
  Switch,
  untrack,
} from "solid-js";

import { type IPlaybackSource, shownImage } from "./filePreview";
import {
  type IQuoteLines,
  SourceView,
  SurfaceFailure,
  SurfaceLoading,
  useSignedMedia,
} from "./fileSurface";
import { estimatedLines, type IDelimiter, readFullText } from "./largeText";
import {
  type ICopySource,
  type ILargeTextPosition,
  LargeTextView,
  needsWorker,
} from "./LargeTextView";

const ChunkedMarkdown = lazy(() => import("./ChunkedMarkdown"));

// Follows LargeFilePreview.tsx, and WorkspaceLargeTextPreview in FilePreviewPanel.tsx, in
// apps/web/src/components/files.

// Pierre keeps every token of a highlighted file in memory: a 320k-line log took about 280 MB.
const HIGHLIGHT_MAX_LINES = 100_000;
const RECENT_MS = 60_000;

let recent: { Key: string; Text: string; Expiry: ReturnType<typeof setTimeout> } | null = null;

function remember(key: string, text: string) {
  clearTimeout(recent?.Expiry);
  const entry = { Key: key, Text: text, Expiry: setTimeout(() => (recent = null), RECENT_MS) };
  recent = entry;
}

type IFullText = { Text: string; Done: boolean };

/** A file past the first megabyte, which `text` holds: shown at once, then in full. */
export default function LargeFile(
  props: ILargeTextPosition & {
    resource: AssetResource;
    /** The workspace changes seen since the file opened. */
    revision: number;
    name: string;
    text: string;
    /** 0 when unknown. */
    sizeBytes: number;
    delimiter: IDelimiter | null;
    /** Renders the file as Markdown whose links resolve here. */
    markdown: { Cwd: string | undefined; BaseDir: string | undefined } | null;
    wrap: boolean;
    copy: ICopySource;
    onQuote?: IQuoteLines | undefined;
  },
) {
  const resource = untrack(() => props.resource);
  const { media, latest } = useSignedMedia(resource, () => props.revision);
  const [attempt, setAttempt] = createSignal(0);
  const signed = createMemo((held?: { Attempt: number; Source: IPlaybackSource | null }) => ({
    Attempt: attempt(),
    Source: shownImage(
      held?.Attempt === attempt() ? held.Source : null,
      latest(),
      media.state.FileRevision,
    ),
  }));
  const source = () => signed().Source;
  const retry = () => {
    void media.retry().then(() => setAttempt(untrack(attempt) + 1));
  };

  const [full, setFull] = createSignal<IFullText | null>(null);
  /** The main thread couldn't take the file, or its download failed. */
  const [refused, setRefused] = createSignal(false);
  const inWorker = () => needsWorker(props.delimiter, props.sizeBytes) || refused();

  const load = async (from: IPlaybackSource, signal: AbortSignal) => {
    const key = from.Revision === null ? null : JSON.stringify([resource, from.Revision]);
    if (key !== null && recent?.Key === key) {
      setFull({ Text: recent.Text, Done: true });
      return;
    }
    const response = await fetch(from.Src, { signal, cache: "no-store" });
    if (!response.ok || response.body === null) throw new Error("The file could not be loaded.");
    const text = await readFullText(response.body, (soFar) => {
      // A changed file's last full text stays until the new one is in.
      if (!signal.aborted && soFar.length > props.text.length)
        setFull((held) => (held?.Done ? held : { Text: soFar, Done: false }));
    });
    if (signal.aborted) return;
    if (text === null) {
      setRefused(true);
      return;
    }
    setFull({ Text: text, Done: true });
    if (key !== null) remember(key, text);
  };
  createEffect(
    () => (needsWorker(props.delimiter, props.sizeBytes) ? null : source()),
    (from) => {
      if (from === null) return;
      const controller = new AbortController();
      setRefused(false);
      load(from, controller.signal).catch(() => {
        if (!controller.signal.aborted) setRefused(true);
      });
      return () => controller.abort();
    },
  );
  const readFull = () => {
    const held = full();
    return held?.Done
      ? Promise.resolve(held.Text)
      : Promise.reject(new Error("The file is still loading. Try again in a moment."));
  };
  createEffect(inWorker, (worker) => {
    if (worker) return;
    const { copy } = untrack(() => ({ copy: props.copy }));
    copy.current = readFull;
    return () => {
      if (copy.current === readFull) copy.current = null;
    };
  });
  const highlight = untrack(
    () => props.sizeBytes > 0 && estimatedLines(props.text, props.sizeBytes) <= HIGHLIGHT_MAX_LINES,
  );
  const done = () => full()?.Done === true;
  const positionKey = (view: string) =>
    props.positionKey === null ? null : `${view}:${props.positionKey}`;
  const workerKey = () => {
    const from = source();
    return from === null ? null : JSON.stringify([from.Src, attempt(), props.delimiter]);
  };
  return (
    <Switch>
      <Match when={media.state.Failed && source() === null}>
        <SurfaceFailure message="Unable to load file preview." onRetry={retry} />
      </Match>
      <Match when={inWorker()}>
        <Show when={workerKey()} keyed fallback={<SurfaceLoading />}>
          {(_key) => (
            <LargeTextView
              name={props.name}
              text={props.text}
              src={untrack(() => source()!.Src)}
              sizeBytes={props.sizeBytes}
              delimiter={untrack(() => props.delimiter)}
              wrap={props.wrap}
              local={isLocalLoopbackHost(location.hostname)}
              copy={props.copy}
              onRetry={retry}
              revealLine={props.revealLine}
              revealId={props.revealId}
              revealedId={props.revealedId}
              onRevealed={props.onRevealed}
              positionKey={props.positionKey}
            />
          )}
        </Show>
      </Match>
      <Match when={props.markdown}>
        {(files) => (
          <Loading fallback={<SurfaceLoading />}>
            <ChunkedMarkdown
              // Splitting a large file is slow, so it's done for the start and then for the whole.
              text={done() ? full()!.Text : props.text}
              loading={!done()}
              files={files()}
              positionKey={positionKey("markdown")}
            />
          </Loading>
        )}
      </Match>
      <Match when={true}>
        <SourceView
          name={props.name}
          text={full()?.Text ?? props.text}
          wrap={props.wrap}
          revealLine={props.revealLine}
          revealId={props.revealId}
          revealedId={props.revealedId}
          onRevealed={props.onRevealed}
          positionKey={props.positionKey}
          large={{ Complete: done(), Highlight: highlight }}
          onQuote={props.onQuote}
        />
      </Match>
    </Switch>
  );
}
