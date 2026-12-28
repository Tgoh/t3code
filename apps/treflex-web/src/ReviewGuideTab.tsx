// Follows PullRequestGuideTab.tsx, and GuideTour.tsx, GuideRail.tsx, GuideStop.tsx, GuideNotes.tsx,
// GuideExcerpt.tsx and GuideFileDiff.tsx, in apps/web/src/components/pullRequest. PullRequestPanel
// loads this module with its first guide, so Pierre's viewer stays out of the main bundle.
import {
  cloneFileDiffMetadata,
  type DiffLineAnnotation,
  type FileDiffContentsLoader,
  type FileDiffMetadata,
  type SelectedLineRange,
} from "@pierre/diffs";
import {
  letterStopNotes,
  reviewGuideState,
  stepTourPosition,
  stopSubline,
} from "@t3tools/client-runtime/review-guide-tour";
import {
  AuthOrchestrationOperateScope,
  type PullRequestReviewGuide,
  type PullRequestReviewGuideAttention,
  type PullRequestReviewGuideExcerpt,
  type PullRequestReviewGuideNote,
  type PullRequestReviewGuideStop,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { textDirection } from "@t3tools/shared/textDirection";
import type { JSX } from "@solidjs/web";
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  untrack,
} from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import { diffLineStat, fileDiffPath, renderablePatch } from "./diffRendering";
import type { IDiffMark } from "./DiffViewer";
import Environment from "./Environment";
import { GuideDiff } from "./GuideDiff";
import { excerptLoader, excerptSlice, type IExcerptSlice } from "./guideExcerpt";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Eye,
  File,
  MessageCircleQuestion,
  MessageSquare,
  ScrollText,
  TriangleAlert,
} from "./icons";
import { randomId } from "./Infrastructure/randomId";
import { isEditable } from "./keybindings";
import { useNavigation } from "./navigation";
import type { ICodeTheme } from "./codeThemes";
import { codeTheme } from "./Preferences";
import { pullRequestKey } from "./PullRequest";
import { PullRequestMarkdown } from "./PullRequestBody";
import { openFileInCode } from "./PullRequestCode";
import { drawnPoint, lineAnchor, positionPoint, viewerSide } from "./pullRequestDiff";
import { useExpandFile } from "./pullRequestExpansion";
import { guideStopTask, linesTask } from "./pullRequestHandoffs";
import { changeRequestTerms, PullRequestDiffStat } from "./pullRequestLook";
import { usePage } from "./PullRequestParts";
import { LineCommentDraft, PendingCard } from "./PullRequestReviewCards";
import { QUESTION_ADDED } from "./PullRequestTasks";
import { addToReview, openComposer } from "./PullRequestWriting";
import {
  finishTour,
  goToStop,
  guideProgress,
  type IReviewGuide,
  isWriting,
  loadGuideDiff,
  setGuideDraft,
  writeGuideDraft,
} from "./ReviewGuide";
import { writeGuide } from "./ReviewGuides";
import { latinLetterKey } from "./stockWorkflows";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "./ui/Alert";
import { Badge } from "./ui/Badge";
import { Button, buttonVariants } from "./ui/Button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/Collapsible";
import { Kbd } from "./ui/Kbd";
import { Spinner } from "./ui/Spinner";
import { toastManager } from "./ui/toastStore";

const HEADING = "text-xs font-medium text-muted-foreground";
const PLACE = "rounded-lg border border-border/60 px-3 py-2 text-xs text-muted-foreground";

const ATTENTION: Record<PullRequestReviewGuideAttention["kind"], string> = {
  tradeoff: "A tradeoff to weigh",
  contract: "A contract to check",
  product: "A product call",
  risk: "A risk to judge",
  accessibility: "An accessibility call",
};

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

function Prose(props: { text: string }) {
  const { host } = usePage();
  // An agent wraps its lines, whatever the host does with line breaks.
  return (
    <div class="[&_code]:text-foreground [&_.chat-markdown]:text-inherit! [&_.host-markdown]:space-y-0!">
      <PullRequestMarkdown text={props.text} host={{ ...host, Breaks: false }} />
    </div>
  );
}

interface IGuideMark extends IDiffMark {
  Markers: { marker: string; title: string }[];
  Pending: string[];
  Writing: boolean;
}

type IGuideFiles = ReadonlyMap<string, FileDiffMetadata>;

interface ITour {
  guide: Accessor<IReviewGuide>;
  files: Accessor<IGuideFiles>;
  loading: Accessor<boolean>;
  scheme: Accessor<ICodeTheme>;
}

/** Gathers what's drawn below each line, keeping one mark a line. */
function lineMarks() {
  const held = new Map<string, DiffLineAnnotation<IGuideMark>>();
  return {
    at: (side: "additions" | "deletions", lineNumber: number): IGuideMark => {
      const Key = `${side}:${lineNumber}`;
      const known = held.get(Key);
      if (known !== undefined) return known.metadata;
      const metadata = { Key, Markers: [], Pending: [], Writing: false };
      held.set(Key, { side, lineNumber, metadata });
      return metadata;
    },
    all: () => [...held.values()],
  };
}

const NoteMarker = (props: { marker: string }) => (
  <span
    aria-hidden="true"
    class="inline-flex size-4.5 shrink-0 items-center justify-center rounded-full bg-info/16 text-3xs font-medium text-info-foreground tabular-nums"
  >
    {props.marker}
  </span>
);

/** A file's diff, or a part of it, whose lines can be asked or commented about. */
function CommentableDiff(props: {
  tour: ITour;
  /** Names it among every place in the guide a comment can be begun. */
  place: string;
  path: string;
  /** The whole file, which says where a comment can go. */
  file: FileDiffMetadata;
  shown: FileDiffMetadata;
  slice: IExcerptSlice | null;
  notes: { side: "additions" | "deletions"; lines: IStopLines } | null;
  loadFile: FileDiffContentsLoader | null;
  header: (() => JSX.Element) | null;
}) {
  const { panel, detail, allowed, work } = usePage();
  const dispatch = useDispatch();
  const guide = () => props.tour.guide();
  const draft = () => guide().Drafts[props.place] ?? null;
  const reviews = () =>
    allowed() && detail().capabilities.review.inlineComment && detail().viewerPermissions.comment;
  const marks = createMemo(() => {
    const held = lineMarks();
    if (props.notes !== null)
      for (const { line, markers } of props.notes.lines)
        held.at(props.notes.side, line).Markers.push(...markers);
    for (const comment of panel().Written.Lines) {
      if (comment.path !== props.path) continue;
      const point = drawnPoint(props.file, positionPoint(comment.position), false);
      const side = viewerSide(point.Side);
      if (props.slice?.Drawn[side].has(point.Line) !== false)
        held.at(side, point.Line).Pending.push(comment.id);
    }
    const writing = draft();
    if (writing !== null) {
      const point = drawnPoint(props.file, positionPoint(writing.Position), false);
      held.at(viewerSide(point.Side), point.Line).Writing = true;
    }
    return held.all();
  });
  /** Set as a comment is begun here, so its card takes the focus once. */
  let begun = false;
  const takesFocus = () => {
    const held = begun;
    begun = false;
    return held;
  };
  const begin = (range: SelectedLineRange, dragged: boolean) => {
    if (draft() !== null) return;
    const anchor = lineAnchor(
      props.file,
      range,
      detail().capabilities.review.rangeComment === true,
    );
    if (anchor === null) {
      if (dragged)
        toastManager.add({
          type: "info",
          title: "Comments must be anchored to a line within the diff.",
        });
      return;
    }
    begun = true;
    void dispatch(setGuideDraft, guide().$Id, props.place, {
      ...anchor,
      Range: { ...range },
      Text: "",
    });
  };
  const drop = () => void dispatch(setGuideDraft, guide().$Id, props.place, null);
  const askAgent = () => {
    const held = draft();
    if (held === null) return;
    const lines = { Path: props.path, Range: { ...held.Range }, Text: held.Text };
    const task = linesTask(detail(), props.file, lines, "guide");
    drop();
    if (task !== null) work.ask(task, QUESTION_ADDED, true);
  };
  const review = () => {
    const held = draft();
    if (held === null) return;
    const { Position, StartPosition, Text } = held;
    const oldPath = props.file.prevName;
    void dispatch(addToReview, panel().$Id, randomId(), {
      Path: props.path,
      ...(oldPath === undefined || oldPath === props.path ? {} : { OldPath: oldPath }),
      Position: { ...Position },
      ...(StartPosition === undefined ? {} : { StartPosition: { ...StartPosition } }),
      Text,
    });
    drop();
  };
  const range = createMemo(() => {
    const held = draft();
    return held === null ? null : { ...held.Range };
  });
  return (
    <GuideDiff<IGuideMark>
      file={props.shown}
      scheme={props.tour.scheme()}
      marks={marks()}
      selected={range()}
      pickable={draft() === null}
      onPick={begin}
      loadFile={props.loadFile}
      header={untrack(() => props.header)}
      mark={(mark) => (
        <div class="font-sans text-foreground">
          <Show when={mark().Markers.length > 0}>
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1 text-xs">
              <For each={mark().Markers}>
                {(entry) => (
                  <span class="inline-flex items-center gap-1.5">
                    <NoteMarker marker={entry.marker} />
                    <span class="text-foreground">{entry.title}</span>
                  </span>
                )}
              </For>
            </div>
          </Show>
          <For
            each={panel().Written.Lines.filter((held) => mark().Pending.includes(held.id))}
            keyed={(held) => held.id}
          >
            {(comment) => <PendingCard comment={comment()} />}
          </For>
          <Show when={mark().Writing ? draft() : null}>
            {(held) => (
              <LineCommentDraft
                place={`${props.path}:${positionPoint(held().Position).Line}`}
                text={held().Text}
                focused={untrack(takesFocus)}
                agentLabel="Ask agent"
                agentPlaceholder="Ask the agent about these lines…"
                onChange={(text) => void dispatch(writeGuideDraft, guide().$Id, props.place, text)}
                onCancel={drop}
                onAgent={askAgent}
                onReview={reviews() ? review : null}
              />
            )}
          </Show>
        </div>
      )}
    />
  );
}

type IStopLines = ReturnType<typeof letterStopNotes>["byExcerpt"][number];

function Excerpt(props: {
  tour: ITour;
  excerpt: PullRequestReviewGuideExcerpt;
  lines: IStopLines;
}) {
  const { panel } = usePage();
  const dispatch = useDispatch();
  const expand = useExpandFile();
  const excerpt = untrack(() => props.excerpt);
  const { path, side, start, end } = excerpt;
  const file = createMemo(() => props.tour.files().get(path) ?? null);
  const held = createMemo(() => {
    const whole = file();
    const slice = whole === null ? null : excerptSlice(whole, excerpt);
    return whole === null || slice === null ? null : { File: whole, Slice: slice };
  });
  const open = () => void dispatch(openFileInCode, panel().$Id, path);
  return (
    <figure class="flex min-w-0 flex-col gap-1.5">
      <Show when={excerpt.caption.trim() !== ""}>
        <figcaption class="text-xs text-muted-foreground">{excerpt.caption}</figcaption>
      </Show>
      <Show
        when={held()}
        keyed
        fallback={
          <Show when={!props.tour.loading()} fallback={<p class={PLACE}>{`Loading ${path}...`}</p>}>
            <div class={`flex items-center justify-between gap-3 ${PLACE}`}>
              <span class="min-w-0 truncate">
                <span class="font-mono text-foreground">{path}</span>
                {` lines ${start}-${end} are not in the loaded diff.`}
              </span>
              <Button size="xs" variant="outline" onClick={open}>
                Open in Code
              </Button>
            </div>
          </Show>
        }
      >
        {({ File: whole, Slice: slice }) => (
          <div class="min-w-0 overflow-hidden rounded-lg border border-border/60">
            <CommentableDiff
              tour={props.tour}
              place={`${path}:${side}:${start}-${end}`}
              path={path}
              file={whole}
              shown={slice.FileDiff}
              slice={slice}
              notes={{ side: side === "new" ? "additions" : "deletions", lines: props.lines }}
              loadFile={excerptLoader(excerpt, whole, slice.Rows, (fileDiff) =>
                expand(fileDiff, null),
              )}
              header={() => (
                <span class="flex items-center gap-2 text-xs text-muted-foreground">
                  <span class="tabular-nums">
                    {`${side === "old" ? "removed code, " : ""}showing ${slice.Rows.length} of ${plural(slice.Total, "diff line")}`}
                  </span>
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={`Open ${path} in Code`}
                    onClick={open}
                  >
                    <ArrowUpRight aria-hidden="true" />
                  </Button>
                </span>
              )}
            />
          </div>
        )}
      </Show>
    </figure>
  );
}

function WholeFile(props: { tour: ITour; path: string; file: FileDiffMetadata }) {
  const expand = useExpandFile();
  // Showing its unchanged lines rewrites the diff it's given, which the excerpts read as a patch.
  const shown = createMemo(() => cloneFileDiffMetadata(props.file));
  return (
    <div class="border-t border-border/60">
      <CommentableDiff
        tour={props.tour}
        place={`file:${props.path}`}
        path={props.path}
        file={props.file}
        shown={shown()}
        slice={null}
        notes={null}
        loadFile={() => expand(props.file, null)}
        header={null}
      />
    </div>
  );
}

const PathParts = (props: { path: string }) => (
  <span dir="ltr" class="whitespace-pre-wrap">
    <For each={props.path.match(/[^\\/]*[\\/]+|[^\\/]+/gu) ?? []}>
      {(part) => <span class="inline-block max-w-full align-top">{part}</span>}
    </For>
  </span>
);

function FileRow(props: { tour: ITour; file: PullRequestReviewGuideStop["files"][number] }) {
  const [open, setOpen] = createSignal(false);
  const { path, note } = untrack(() => props.file);
  const diff = createMemo(() => props.tour.files().get(path) ?? null);
  const stat = () => {
    const held = diff();
    return held === null ? null : diffLineStat([held]);
  };
  return (
    <li class="border-border/60 not-first:border-t">
      <Collapsible open={open()} onOpenChange={setOpen}>
        <CollapsibleTrigger class="group flex w-full min-w-0 items-center gap-2 px-3 py-2 text-left text-xs outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-panel-open:flex-wrap">
          <ChevronRight
            aria-hidden="true"
            class="size-3.5 shrink-0 text-muted-foreground group-data-panel-open:rotate-90"
          />
          <File aria-hidden="true" class="size-3.5 shrink-0 text-muted-foreground" />
          <span class="min-w-0 truncate font-mono text-foreground group-data-panel-open:sr-only">
            {path}
          </span>
          <span
            aria-hidden="true"
            class="hidden min-w-0 flex-1 font-mono text-foreground group-data-panel-open:block"
          >
            <PathParts path={path} />
          </span>
          <Show when={note?.trim() ? note : null}>
            {(text) => (
              <span
                dir={textDirection(text())}
                class="ml-auto min-w-0 truncate text-muted-foreground group-data-panel-open:order-last group-data-panel-open:basis-full group-data-panel-open:pl-11 group-data-panel-open:wrap-anywhere group-data-panel-open:whitespace-normal @max-[30rem]/guide:not-group-data-panel-open:hidden"
              >
                {text()}
              </span>
            )}
          </Show>
          <Show when={stat()}>
            {(counts) => (
              <span class="shrink-0">
                <PullRequestDiffStat
                  additions={counts().additions}
                  deletions={counts().deletions}
                />
              </span>
            )}
          </Show>
        </CollapsibleTrigger>
        <CollapsiblePanel animate={false}>
          <Show
            when={diff()}
            fallback={
              <p class="px-3 py-2 text-xs text-muted-foreground">
                {props.tour.loading()
                  ? "Loading the diff..."
                  : "This file is not in the loaded diff."}
              </p>
            }
          >
            {(file) => <WholeFile tour={props.tour} path={path} file={file()} />}
          </Show>
        </CollapsiblePanel>
      </Collapsible>
    </li>
  );
}

function Notes(props: {
  notes: { marker: string; note: PullRequestReviewGuideNote }[];
  class?: string;
}) {
  return (
    <section class={`flex min-w-0 flex-col gap-2 ${props.class ?? ""}`}>
      <h4 class="flex items-baseline justify-between gap-2 text-xs font-medium text-foreground">
        Notes on this stop
        <span class="font-normal text-muted-foreground tabular-nums">
          {plural(props.notes.length, "note")}
        </span>
      </h4>
      <ol class="flex flex-col gap-3">
        <For each={props.notes}>
          {({ marker, note }) => (
            <li class="flex min-w-0 gap-2">
              <NoteMarker marker={marker} />
              <div class="flex min-w-0 flex-col gap-0.5">
                <p class="flex flex-wrap items-baseline gap-x-2 text-xs">
                  <span class="font-medium text-foreground">{note.title}</span>
                  <span class="truncate font-mono text-2xs text-muted-foreground">
                    {`${note.path.split("/").at(-1)}:${note.line}`}
                  </span>
                </p>
                <Show when={note.body.trim() !== ""}>
                  <div class="text-xs text-muted-foreground">
                    <Prose text={note.body} />
                  </div>
                </Show>
              </div>
            </li>
          )}
        </For>
      </ol>
    </section>
  );
}

function Rail(props: {
  stops: readonly PullRequestReviewGuideStop[];
  position: number;
  seen: readonly number[];
  onSelect: (position: number) => void;
}) {
  return (
    <nav aria-label="Review tour" class="flex min-h-0 flex-col gap-4">
      <p class="text-xs text-muted-foreground tabular-nums @max-[56rem]/guide:hidden">
        {`${props.seen.length} of ${props.stops.length} read`}
      </p>
      <ol class="flex flex-col gap-0.5">
        <For each={props.stops}>
          {(stop, index) => (
            <li>
              <button
                type="button"
                aria-current={props.position === index() ? "step" : undefined}
                onClick={() => props.onSelect(index())}
                class={`flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${
                  props.position === index()
                    ? "bg-accent text-accent-foreground forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-solid forced-colors:focus-visible:outline-4 forced-colors:focus-visible:-outline-offset-4"
                    : "hover:bg-accent/50"
                }`}
              >
                <span
                  class={`flex size-5 shrink-0 items-center justify-center rounded-full border text-2xs tabular-nums ${
                    props.seen.includes(index())
                      ? "border-success/40 text-success-foreground"
                      : "border-border text-muted-foreground"
                  }`}
                >
                  <Show when={props.seen.includes(index())} fallback={index() + 1}>
                    <Check
                      role="img"
                      aria-hidden="false"
                      aria-label={`Stop ${index() + 1}, read`}
                      class="size-3"
                    />
                  </Show>
                </span>
                <span class="flex min-w-0 flex-col gap-0.5">
                  <span class="text-sm text-foreground">{stop.title}</span>
                  <span class="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <Show when={stop.attention !== null}>
                      <Badge size="sm" variant="warning">
                        Look closely
                      </Badge>
                    </Show>
                    <span>{stopSubline(stop)}</span>
                  </span>
                </span>
              </button>
            </li>
          )}
        </For>
      </ol>
    </nav>
  );
}

function Stop(props: {
  tour: ITour;
  stop: PullRequestReviewGuideStop;
  index: number;
  count: number;
  nextTitle: string | null;
  rail: JSX.Element;
  railOpen: boolean;
  onRailOpenChange: (open: boolean) => void;
  onStep: (delta: 1 | -1) => void;
  onFinish: (() => void) | null;
}) {
  const { detail, work } = usePage();
  const { stop, index } = untrack(() => ({ stop: props.stop, index: props.index }));
  const { lettered, byExcerpt } = letterStopNotes(stop);
  const excerpted = new Set(stop.excerpts.map((excerpt) => excerpt.path));
  const others = stop.files.filter((file) => !excerpted.has(file.path));
  const ask = (question: string) =>
    work.ask(
      guideStopTask(detail(), stop, index, question),
      question === ""
        ? `The ${changeRequestTerms(detail().url).singular} is in the composer. Type your question, then send.`
        : QUESTION_ADDED,
      true,
    );
  const place = () => `Stop ${index + 1} of ${props.count}`;
  return (
    <div
      class={`grid gap-8 ${lettered.length > 0 ? "@min-[90rem]/guide:grid-cols-[minmax(0,1fr)_20rem]" : ""}`}
    >
      <article class="flex min-w-0 flex-col gap-5">
        <Collapsible open={props.railOpen} onOpenChange={props.onRailOpenChange}>
          <header class="flex items-center justify-between gap-2">
            <p class="text-xs text-muted-foreground tabular-nums @max-[56rem]/guide:hidden">
              {place()}
            </p>
            <CollapsibleTrigger
              class={buttonVariants({
                size: "xs",
                variant: "ghost-muted",
                class: "@min-[56rem]/guide:hidden",
              })}
            >
              <span class="tabular-nums">{place()}</span>
              <ChevronDown aria-hidden="true" class={props.railOpen ? "rotate-180" : ""} />
            </CollapsibleTrigger>
            <div class="flex items-center gap-1">
              <Button
                size="icon-xs"
                variant="outline"
                aria-label="Previous stop"
                disabled={index === 0}
                onClick={() => props.onStep(-1)}
              >
                <ChevronUp aria-hidden="true" />
              </Button>
              <Button
                size="icon-xs"
                variant="outline"
                aria-label="Next stop"
                disabled={index === props.count - 1}
                onClick={() => props.onStep(1)}
              >
                <ChevronDown aria-hidden="true" />
              </Button>
              <span
                aria-hidden="true"
                class="ml-1 flex items-center gap-0.5 @max-[30rem]/guide:hidden"
              >
                <Kbd>J</Kbd>
                <Kbd>K</Kbd>
              </span>
            </div>
          </header>
          <CollapsiblePanel class="@min-[56rem]/guide:hidden">
            <div class="pt-3">{props.rail}</div>
          </CollapsiblePanel>
        </Collapsible>

        <div class="flex max-w-[60rem] flex-col gap-2">
          <h2 class="text-lg font-semibold text-foreground">{stop.title}</h2>
          <Show when={stop.summary.trim() !== ""}>
            <div class="text-sm text-muted-foreground">
              <Prose text={stop.summary} />
            </div>
          </Show>
        </div>

        <Show when={stop.attention}>
          {(attention) => (
            <Alert controlAlignment="first-line">
              <Eye />
              <AlertTitle>{ATTENTION[attention().kind]}</AlertTitle>
              <AlertDescription>
                <Prose text={attention().note} />
              </AlertDescription>
            </Alert>
          )}
        </Show>

        <Show when={stop.excerpts.length > 0}>
          <div class="flex min-w-0 flex-col gap-4">
            <For each={stop.excerpts}>
              {(excerpt, at) => (
                <Excerpt tour={props.tour} excerpt={excerpt} lines={byExcerpt[at()] ?? []} />
              )}
            </For>
          </div>
        </Show>
        <Show when={lettered.length > 0}>
          <Notes notes={lettered} class="@min-[90rem]/guide:hidden" />
        </Show>

        <Show when={others.length > 0}>
          <section class="flex flex-col gap-1.5">
            <h3 class={HEADING}>
              {stop.excerpts.length > 0 ? "Also in this stop" : "Files in this stop"}
            </h3>
            <ul class="flex flex-col overflow-hidden rounded-lg border border-border/60">
              <For each={others}>{(file) => <FileRow tour={props.tour} file={file} />}</For>
            </ul>
          </section>
        </Show>

        <section class="flex flex-col gap-1.5">
          <Show when={stop.questions.length > 0}>
            <h3 class={HEADING}>Questions to consider</h3>
          </Show>
          <div class="flex flex-col items-start gap-1.5">
            <For each={stop.questions}>
              {(question) => (
                <button
                  type="button"
                  onClick={() => ask(question)}
                  class="flex min-w-0 items-start gap-2 rounded-lg border border-border/60 px-3 py-1.5 text-left text-sm text-foreground outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <MessageCircleQuestion
                    aria-hidden="true"
                    class="size-3.5 h-lh shrink-0 text-muted-foreground"
                  />
                  <span class="sr-only">Ask an agent: </span>
                  <span>{question}</span>
                </button>
              )}
            </For>
            <Button size="sm" variant="ghost-muted" onClick={() => ask("")}>
              <MessageCircleQuestion aria-hidden="true" />
              Ask about this stop
            </Button>
          </div>
        </section>

        <footer class="flex flex-wrap items-center justify-end gap-3 border-t border-border/60 pt-4">
          <Show
            when={props.nextTitle}
            fallback={
              <Show when={props.onFinish !== null}>
                <Button onClick={() => props.onFinish?.()}>
                  <MessageSquare aria-hidden="true" />
                  Finish review
                </Button>
              </Show>
            }
          >
            {(title) => (
              <Button size="multiline" class="max-w-full" onClick={() => props.onStep(1)}>
                <span class="min-w-0 break-words">{`Next: ${title()}`}</span>
                <ArrowRight aria-hidden="true" />
              </Button>
            )}
          </Show>
        </footer>
      </article>
      <Show when={lettered.length > 0}>
        <aside class="hidden @min-[90rem]/guide:sticky @min-[90rem]/guide:top-4 @min-[90rem]/guide:block @min-[90rem]/guide:self-start">
          <Notes notes={lettered} />
        </aside>
      </Show>
    </div>
  );
}

/** Reads the pages of the diff into files, parsing each page once. */
function useGuideFiles(guide: Accessor<IReviewGuide>): Accessor<IGuideFiles> {
  const parsed = new Map<string, readonly FileDiffMetadata[]>();
  return createMemo(() => {
    const files = new Map<string, FileDiffMetadata>();
    for (const { Patch } of guide().Diff.Slices) {
      let held = parsed.get(Patch);
      if (held === undefined) {
        const read = renderablePatch(Patch, "pull-request-guide");
        held = read?.Kind === "files" ? read.Files : [];
        parsed.set(Patch, held);
      }
      for (const file of held) files.set(fileDiffPath(file), file);
    }
    return files;
  });
}

const MODIFIERS = ["metaKey", "ctrlKey", "altKey", "shiftKey"] as const;

function Tour(props: { guide: IReviewGuide; tour: PullRequestReviewGuide; front: boolean }) {
  const { panel, detail, allowed } = usePage();
  const dispatch = useDispatch();
  const navigation = useNavigation();
  const guide = () => props.guide;
  const environment = useProvider(Environment);
  const loading = useInFlight(loadGuideDiff, guide);
  const tour: ITour = {
    guide,
    files: useGuideFiles(guide),
    loading,
    scheme: useSelect(codeTheme, environment),
  };
  const [railOpen, setRailOpen] = createSignal(false);
  const stops = () => props.tour.stops;
  const position = createMemo(() => guideProgress(guide()).Position);
  const seen = () => guideProgress(guide()).Seen;
  const stop = createMemo(() => {
    const index = position();
    const held = stops()[index];
    return held === undefined ? null : { Index: index, Stop: held };
  });
  let scroller: HTMLDivElement | undefined;
  let rail: HTMLElement | undefined;
  const goTo = (next: number) => {
    const focused = document.activeElement;
    // The stop left goes away, and the focus in it would be lost with it.
    if (scroller?.contains(focused) === true && rail?.contains(focused) !== true)
      scroller.focus({ preventScroll: true });
    setRailOpen(false);
    void dispatch(goToStop, guide().$Id, next);
    if (scroller !== undefined) scroller.scrollTop = 0;
  };
  const step = (delta: 1 | -1) => goTo(stepTourPosition(position(), delta, stops().length));
  const onLetter = (event: KeyboardEvent) => {
    if (event.isComposing || MODIFIERS.some((name) => event[name])) return false;
    const letter = latinLetterKey(event).toLowerCase();
    if (letter !== "j" && letter !== "k") return false;
    const target = event.composedPath()[0] ?? event.target;
    if (isEditable(target)) return false;
    // A side chat beside the guide keeps its keys, but a workflow's linked layer is a side pane too.
    const pane = target instanceof Element ? target.closest("[data-side-pane]") : null;
    if (pane !== null && !pane.contains(scroller ?? null)) return false;
    step(letter === "j" ? 1 : -1);
    return true;
  };
  createEffect(
    () => props.front,
    (front) => (front ? navigation.takeLetters(onLetter) : undefined),
  );
  const canFinish = () => {
    const { capabilities, viewerPermissions } = detail();
    return (
      allowed() &&
      capabilities.review.verdicts.some((verdict) => viewerPermissions.verdicts.includes(verdict))
    );
  };
  const finish = () => {
    void dispatch(finishTour, guide().$Id);
    void dispatch(openComposer, panel().$Id, "review");
  };
  const stopRail = () => (
    <Rail stops={stops()} position={position()} seen={seen()} onSelect={goTo} />
  );
  return (
    <div
      ref={(element) => {
        scroller = element;
      }}
      tabindex={-1}
      aria-keyshortcuts="J K"
      class="@container/guide scrollbar-gutter-both h-full overflow-y-auto outline-none"
    >
      <div class="mx-auto grid max-w-[100rem] gap-6 px-4 py-4 @min-[56rem]/guide:grid-cols-[16rem_minmax(0,1fr)] @min-[90rem]/guide:gap-8 @min-[90rem]/guide:px-6">
        <aside
          ref={(element) => {
            rail = element;
          }}
          class="sticky top-4 self-start @max-[56rem]/guide:hidden"
        >
          {stopRail()}
        </aside>
        <main class="flex min-w-0 flex-col gap-4">
          <Banner />
          <Show when={guide().Diff.Error}>
            {(error) => (
              <p class="text-xs text-muted-foreground">
                {`The diff could not be loaded, so excerpts are missing: ${error()}`}
              </p>
            )}
          </Show>
          <Show
            when={stop()}
            keyed
            fallback={
              <p class="text-sm text-muted-foreground">This change has no files to tour.</p>
            }
          >
            {(held) => (
              <Stop
                tour={tour}
                stop={held.Stop}
                index={held.Index}
                count={stops().length}
                nextTitle={stops()[held.Index + 1]?.title ?? null}
                rail={stopRail()}
                railOpen={railOpen()}
                onRailOpenChange={setRailOpen}
                onStep={step}
                onFinish={canFinish() ? finish : null}
              />
            )}
          </Show>
        </main>
      </div>
    </div>
  );
}

const FailureDetails = (props: { detail: string }) => (
  <details class="w-full max-w-lg text-xs text-muted-foreground">
    <summary class="cursor-pointer rounded-sm -outline-offset-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
      Technical details
    </summary>
    <pre class="scrollbar-gutter-both mt-2 max-h-40 overflow-auto rounded-lg border border-border bg-muted/40 p-3 text-left font-mono text-xs wrap-break-word whitespace-pre-wrap">
      {props.detail}
    </pre>
  </details>
);

const sameGuide = (a: PullRequestReviewGuide | null, b: PullRequestReviewGuide | null) =>
  a?.headSha === b?.headSha && a?.generatedAt === b?.generatedAt;

/** The guide of the pull request shown, and how the writing of it stands. */
function useGuide() {
  const { panel } = usePage();
  const environmentState = useEntity(useProvider(Environment));
  const guide = () => environmentState().Local.Guides[pullRequestKey(panel().Reference)] ?? null;
  return {
    guide,
    writing: () => {
      const held = guide();
      return held !== null && isWriting(held);
    },
    standing: () => reviewGuideState(guide()?.Data ?? null),
    canWrite: () => sessionGrantsScope(environmentState().Session, AuthOrchestrationOperateScope),
  };
}

function WriteButton(props: { label: string; size: "sm" | "xs" }) {
  const { panel, detail } = usePage();
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const { writing, canWrite } = useGuide();
  return (
    <Show when={canWrite()}>
      <Button
        size={props.size}
        variant="outline"
        disabled={writing()}
        onClick={() =>
          void dispatch(writeGuide, environment, { ...panel().Reference }, detail().title)
        }
      >
        <Show when={writing()} fallback={<ScrollText aria-hidden="true" class="size-3.5" />}>
          <Spinner />
        </Show>
        {writing() ? "Reading the change..." : props.label}
      </Button>
    </Show>
  );
}

function Banner() {
  const { writing, standing, canWrite } = useGuide();
  return (
    <Show when={writing() || standing().stale || standing().failure !== null}>
      <Alert variant={writing() ? "info" : "warning"}>
        <Show when={writing()} fallback={<TriangleAlert />}>
          <Spinner />
        </Show>
        <AlertDescription>
          <Show
            when={!writing() && standing().failure}
            fallback={
              writing()
                ? "Rewriting this guide. You will be told when the new one is ready."
                : "Written before the latest push."
            }
          >
            {(failure) => (
              <>
                Could not rewrite this guide. Check the review guide model in Settings → Source
                control.
                <FailureDetails detail={failure()} />
              </>
            )}
          </Show>
        </AlertDescription>
        <Show when={!writing() && canWrite()}>
          <AlertAction>
            <WriteButton label="Rewrite" size="xs" />
          </AlertAction>
        </Show>
      </Alert>
    </Show>
  );
}

export default function ReviewGuideTab(props: { front: boolean }) {
  const { guide, writing, standing } = useGuide();
  // A plain copy, which is only another one when the guide is.
  const tour = createMemo(
    () => {
      const held = standing().guide;
      return held === null ? null : (JSON.parse(JSON.stringify(held)) as PullRequestReviewGuide);
    },
    { equals: sameGuide },
  );
  const title = () => {
    if (writing()) return "Writing a review guide";
    return standing().failure === null ? "No review guide yet" : "Could not write a review guide";
  };
  const about = () => {
    if (!writing() && standing().failure !== null)
      return "Check the review guide model in Settings → Source control & issues.";
    return (
      guide()?.Error ??
      (writing()
        ? "An agent is reading the change. A large one takes a few minutes. You can leave; you will be told when it is ready."
        : "A guide is a tour of the change: stops through the code in reading order, with the calls only a maintainer can make.")
    );
  };
  const unread = () => {
    const held = guide();
    return held === null || (held.Data === null && held.Error === undefined && !held.Starting);
  };
  return (
    <Show
      when={tour() !== null && guide()}
      fallback={
        <Show
          when={!unread()}
          fallback={
            <div tabindex={-1} class="flex min-h-48 items-center justify-center outline-none">
              <Spinner size="md" />
            </div>
          }
        >
          <div
            tabindex={-1}
            class="scrollbar-gutter-both flex h-full flex-col items-center justify-center-safe gap-2 overflow-y-auto px-4 py-10 text-center outline-none"
          >
            <p class="text-sm font-medium text-foreground">{title()}</p>
            <p class="max-w-md text-xs text-muted-foreground">{about()}</p>
            <WriteButton
              label={standing().failure === null ? "Write guide" : "Try again"}
              size="sm"
            />
            <Show when={!writing() && standing().failure}>
              {(failure) => <FailureDetails detail={failure()} />}
            </Show>
          </div>
        </Show>
      }
    >
      {(held) => <Tour guide={held()} tour={tour()!} front={props.front} />}
    </Show>
  );
}
