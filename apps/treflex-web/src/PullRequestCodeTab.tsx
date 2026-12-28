// Follows PullRequestCodeTab.tsx, PullRequestDiffUnavailableState.tsx and pullRequestDiffError.ts
// in apps/web/src/components/pullRequest. PullRequestPanel loads this module with its first diff,
// so Pierre's parser and viewer stay out of the main bundle.
import type { CodeViewDiffItem, FileDiffMetadata, SelectedLineRange } from "@pierre/diffs";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { orderByTime } from "@t3tools/client-runtime/time-order";
import type { PullRequestCommit } from "@t3tools/contracts";
import { isTestChangedFile } from "@t3tools/shared/changedFileKind";
import { isWorkspaceImagePreviewPath } from "@t3tools/shared/mediaPreview";
import { textDirection } from "@t3tools/shared/textDirection";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  lazy,
  Loading,
  Match,
  Show,
  Switch,
  untrack,
} from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import { CUT_LINE_CSS, markCutLineNotes } from "./cutLineNotes";
import { expandedFiles } from "./diffFileContents";
import { DiffLoadingState } from "./DiffPanel";
import { fileDiffPath } from "./diffRendering";
import { diffTreeFiles, sameTreeFiles } from "./diffTree";
import { DiffViewer, type IDiffJump, type IShownFile } from "./DiffViewer";
import Environment from "./Environment";
import { ExplorerPane } from "./ExplorerPane";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  ExternalLink,
  FlaskConicalOff,
  FolderTree,
  Info,
  MessageSquareOff,
  Pilcrow,
  Rows3,
  Settings2,
  TextWrap,
  TriangleAlert,
} from "./icons";
import { HostMedia } from "./Markdown";
import { colorScheme, setPreferences } from "./Preferences";
import {
  foldDiffFile,
  foldDiffFiles,
  foldScope,
  type IPullRequestCode,
  loadDiffPage,
  loadMoreFiles,
  loadWithheld,
  pickCommit,
  readDiffFile,
  retryDiff,
  revealDiffFile,
  setCodeView,
  tickFiles,
} from "./PullRequestCode";
import { conversationItems, type IThreadItem } from "./pullRequestConversation";
import {
  countViewed,
  isFolded,
  isStale,
  isViewed,
  lineAnchor,
  nextCursor,
  positionPoint,
  tickedRange,
} from "./pullRequestDiff";
import {
  createReviewFiles,
  type IRawPatch,
  type IReviewFile,
  type IReviewMark,
  placeReview,
} from "./pullRequestDiffFiles";
import { linesTask } from "./pullRequestHandoffs";
import { changeRequestTerms, Dot } from "./pullRequestLook";
import { usePage } from "./PullRequestParts";
import { InlineThreads, LineCommentDraft, PendingCard, ThreadCard } from "./PullRequestReviewCards";
import { QUESTION_ADDED } from "./PullRequestTasks";
import {
  addLineComment,
  beginLineComment,
  dropLineComment,
  writeLineComment,
} from "./PullRequestWriting";
import { randomId } from "./Infrastructure/randomId";
import { wordWrap, writeSetting } from "./Settings";
import { Button, buttonVariants, InlineButton } from "./ui/Button";
import { Checkbox } from "./ui/Checkbox";
import { cleanupRef } from "./ui/cleanupRef";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/Collapsible";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/Empty";
import {
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  openMenuFromKeys,
} from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { RefreshIcon } from "./ui/RefreshIcon";
import { toastManager } from "./ui/toastStore";
import { Toggle } from "./ui/Toggle";
import { Toggle as GroupToggle, ToggleGroup } from "./ui/ToggleGroup";

const DiffFileTree = lazy(() => import("./DiffFileTree"));

const COMMIT_PAGE = 10;
const TREE_WIDTH = 320;
const TREE_SHARE = 0.4;
const NOTE = "px-4 py-5 text-sm text-muted-foreground";
const RATE_LIMITED = /\brate limit\b|\brate[-_]limited\b|\btoo many requests\b/i;

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
const shortSha = (oid: string) => oid.slice(0, 7);

/** Where each diff was left, and the last file it was sent to, for this page's life. */
const places = new Map<string, { Top: number; Revealed: number }>();

function placeOf(name: string) {
  const held = places.get(name) ?? { Top: 0, Revealed: 0 };
  places.set(name, held);
  return held;
}

function CommitPicker(props: {
  commits: readonly PullRequestCommit[];
  picked: PullRequestCommit | null;
}) {
  const { panel } = usePage();
  const dispatch = useDispatch();
  const [trigger, setTrigger] = createSignal<HTMLButtonElement>();
  const [open, setOpen] = createSignal(false);
  const [shown, setShown] = createSignal(COMMIT_PAGE);
  const label = () => props.picked?.messageHeadline ?? "All commits";
  return (
    <>
      <Button
        ref={setTrigger}
        size="xs"
        variant="secondary"
        class="max-w-64 min-w-0 shrink-[999]"
        aria-label={`Diff scope: ${label()}`}
        aria-haspopup="menu"
        aria-expanded={open() ? "true" : "false"}
        onClick={() => setOpen(!open())}
        onKeyDown={(event) => openMenuFromKeys(event, () => setOpen(true))}
      >
        <span
          class={props.picked === null ? "truncate" : "hidden truncate @xl:inline"}
          dir={textDirection(label())}
        >
          {label()}
        </span>
        <Show when={props.picked}>
          {(commit) => <span class="truncate font-mono @xl:hidden">{shortSha(commit().oid)}</span>}
        </Show>
        <ChevronDown class="size-3.5 shrink-0 opacity-70" />
      </Button>
      <Presence when={open() && trigger()}>
        {(anchor) => (
          <MenuPopup
            anchor={anchor()}
            align="start"
            class="max-w-[min(28rem,calc(100vw-2rem))]"
            onClose={() => setOpen(false)}
          >
            <MenuRadioGroup
              value={props.picked?.oid ?? "all"}
              onValueChange={(value) =>
                void dispatch(pickCommit, panel().$Id, value === "all" ? null : value)
              }
            >
              <MenuRadioItem value="all" closeOnClick>
                All commits
              </MenuRadioItem>
              <For each={props.commits.slice(0, shown())}>
                {(commit) => (
                  <MenuRadioItem value={commit.oid} closeOnClick>
                    <span class="flex items-center gap-2">
                      <span
                        class="min-w-0 truncate"
                        dir={textDirection(commit.messageHeadline)}
                        data-tip={commit.messageHeadline}
                      >
                        {commit.messageHeadline}
                      </span>
                      <span class="ml-auto shrink-0 font-mono text-xs text-muted-foreground">
                        {shortSha(commit.oid)}
                      </span>
                    </span>
                  </MenuRadioItem>
                )}
              </For>
            </MenuRadioGroup>
            <Show when={props.commits.length > shown()}>
              <MenuItem closeOnClick={false} onClick={() => setShown((held) => held + COMMIT_PAGE)}>
                <span class="text-muted-foreground">
                  Show more ({props.commits.length - shown()} left)
                </span>
              </MenuItem>
            </Show>
          </MenuPopup>
        )}
      </Presence>
    </>
  );
}

const Warning = (props: { label: string; tip: string }) => (
  <span class="flex shrink-0 items-center" data-tip={props.tip}>
    <TriangleAlert
      role="img"
      aria-hidden="false"
      aria-label={props.label}
      class="size-3.5 text-warning-foreground"
    />
  </span>
);

/** What a diff is shown with, on the toolbar's buttons and in its menu. */
interface ILook {
  HidesWhitespace: boolean;
  Wraps: boolean;
  Split: boolean;
  setHidesWhitespace: (hides: boolean) => void;
  setWraps: (wraps: boolean) => void;
  setSplit: (layout: string | undefined) => void;
}

function LookMenu(props: { look: ILook }) {
  const [trigger, setTrigger] = createSignal<HTMLButtonElement>();
  const [open, setOpen] = createSignal(false);
  return (
    <span class="flex @lg:hidden">
      <Button
        ref={setTrigger}
        size="icon-sm"
        variant="ghost"
        aria-label="Diff options"
        data-tip="Diff options"
        aria-haspopup="menu"
        aria-expanded={open() ? "true" : "false"}
        onClick={() => setOpen(!open())}
        onKeyDown={(event) => openMenuFromKeys(event, () => setOpen(true))}
      >
        <Settings2 class="size-3.5" />
      </Button>
      <Presence when={open() && trigger()}>
        {(anchor) => (
          <MenuPopup anchor={anchor()} align="end" onClose={() => setOpen(false)}>
            <MenuCheckboxItem
              checked={props.look.HidesWhitespace}
              onCheckedChange={props.look.setHidesWhitespace}
            >
              Hide whitespace changes
            </MenuCheckboxItem>
            <MenuCheckboxItem checked={props.look.Wraps} onCheckedChange={props.look.setWraps}>
              Wrap lines
            </MenuCheckboxItem>
            <MenuSeparator />
            <MenuRadioGroup
              value={props.look.Split ? "split" : "stacked"}
              onValueChange={props.look.setSplit}
            >
              <MenuRadioItem value="stacked" closeOnClick>
                Stacked
              </MenuRadioItem>
              <MenuRadioItem value="split" closeOnClick>
                Split
              </MenuRadioItem>
            </MenuRadioGroup>
          </MenuPopup>
        )}
      </Presence>
    </span>
  );
}

function LookButtons(props: { look: ILook }) {
  const whitespace = () =>
    props.look.HidesWhitespace ? "Show whitespace changes" : "Hide whitespace changes";
  return (
    <div class="hidden items-center gap-1 @lg:flex">
      <Toggle
        variant="ghost"
        size="sm"
        pressed={props.look.HidesWhitespace}
        aria-label={whitespace()}
        data-tip={whitespace()}
        onClick={() => props.look.setHidesWhitespace(!props.look.HidesWhitespace)}
      >
        <Pilcrow class="size-3.5" />
      </Toggle>
      <ToggleGroup
        aria-label="Diff layout"
        class="shrink-0"
        variant="segmented"
        value={[props.look.Split ? "split" : "stacked"]}
        onValueChange={([layout]) => props.look.setSplit(layout)}
      >
        <GroupToggle aria-label="Stacked diff view" value="stacked">
          <Rows3 class="size-3.5" />
        </GroupToggle>
        <GroupToggle aria-label="Split diff view" value="split">
          <Columns2 class="size-3.5" />
        </GroupToggle>
      </ToggleGroup>
      <Toggle
        variant="ghost"
        size="sm"
        pressed={props.look.Wraps}
        aria-label={props.look.Wraps ? "Disable diff line wrapping" : "Enable diff line wrapping"}
        data-tip={props.look.Wraps ? "Disable line wrapping" : "Enable line wrapping"}
        onClick={() => props.look.setWraps(!props.look.Wraps)}
      >
        <TextWrap class="size-3.5" />
      </Toggle>
    </div>
  );
}

function Unavailable(props: { error: string }) {
  const { panel, detail } = usePage();
  const dispatch = useDispatch();
  const provider = () => sourceControlClients.get(detail().provider).label;
  const limited = () => RATE_LIMITED.test(props.error);
  return (
    <Empty size="compact" class="min-h-full" role="status">
      <div class="flex size-11 items-center justify-center rounded-full bg-warning-surface text-warning">
        <TriangleAlert class="size-5" />
      </div>
      <EmptyHeader>
        <EmptyTitle>
          {limited() ? `${provider()} rate limit reached` : "Couldn't load the changes"}
        </EmptyTitle>
        <EmptyDescription>
          {limited()
            ? `${provider()} is temporarily limiting requests, so this diff couldn't be loaded. Try again after the limit resets, or view the changes on ${provider()}.`
            : `The environment couldn't load this ${changeRequestTerms(detail().url).singular}'s diff. Try again, or view the changes on ${provider()}.`}
        </EmptyDescription>
      </EmptyHeader>
      <div class="flex flex-wrap justify-center gap-2">
        <Button size="sm" onClick={() => void dispatch(retryDiff, panel().$Id)}>
          <RefreshIcon size="sm" />
          Try again
        </Button>
        <a
          href={detail().url}
          target="_blank"
          rel="noopener noreferrer"
          class={buttonVariants({ size: "sm", variant: "outline" })}
        >
          <ExternalLink aria-hidden="true" class="size-3.5" />
          Open on {provider()}
        </a>
      </div>
      <details class="w-full max-w-lg text-xs text-muted-foreground">
        <summary class="mx-auto w-fit cursor-pointer rounded-sm -outline-offset-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
          Technical details
        </summary>
        <pre class="mt-3 max-h-40 overflow-auto rounded-lg border border-border bg-muted/40 p-3 text-left font-mono text-xs wrap-break-word whitespace-pre-wrap">
          {props.error}
        </pre>
      </details>
    </Empty>
  );
}

const RawPatches = (props: { patches: IRawPatch[]; class: string }) => (
  <div class={`space-y-4 px-4 py-5 ${props.class}`}>
    <For each={props.patches}>
      {(patch) => (
        <div class="space-y-2">
          <p class="text-xs text-muted-foreground">{patch.Reason}</p>
          <pre class="font-mono text-xs wrap-break-word whitespace-pre-wrap">{patch.Text}</pre>
        </div>
      )}
    </For>
  </div>
);

const Note = (props: { children: JSX.Element }) => (
  <div tabindex={-1} class="min-h-0 flex-1 overflow-auto outline-none">
    {props.children}
  </div>
);

const WITHHELD = {
  idle: { Says: "Diff too large to display.", Button: "Load diff" },
  loading: { Says: "Diff too large to display.", Button: "Loading..." },
  error: { Says: "Couldn't load this diff.", Button: "Retry" },
  empty: { Says: "No text diff for this file.", Button: null },
};

function Withheld(props: { file: NonNullable<IReviewMark["Withheld"]>; readable: boolean }) {
  const { panel } = usePage();
  const dispatch = useDispatch();
  const says = () => WITHHELD[props.file.State];
  return (
    <div class="flex items-center gap-2 bg-warning/8 px-3 py-2 text-xs text-warning-foreground">
      <TriangleAlert class="size-3.5 shrink-0 text-warning" />
      <span>{says().Says}</span>
      <Show when={props.readable && says().Button}>
        {(label) => (
          <Button
            size="micro"
            variant="warning-outline"
            disabled={props.file.State === "loading"}
            onClick={() => void dispatch(loadWithheld, panel().$Id, props.file.Path)}
          >
            {label()}
          </Button>
        )}
      </Show>
    </div>
  );
}

function ViewedToggle(props: {
  viewed: boolean;
  stale: boolean;
  onChange: (viewed: boolean, extends_: boolean) => void;
}) {
  let shift = false;
  const note = (event: PointerEvent | KeyboardEvent) => {
    shift = event.shiftKey;
  };
  return (
    <label
      class="flex h-8 w-18 shrink-0 cursor-pointer items-center gap-1.5 text-2xs text-muted-foreground select-none"
      onPointerDown={note}
      onKeyDown={note}
    >
      <Checkbox
        aria-label={props.stale ? "Changed" : "Viewed"}
        checked={props.viewed}
        onCheckedChange={(viewed) => props.onChange(viewed, shift)}
      />
      <Show when={props.stale} fallback={<span class="@max-xs:hidden">Viewed</span>}>
        <span
          class="text-warning-foreground"
          data-tip="This file has been pushed to since you marked it viewed."
        >
          Changed
        </span>
      </Show>
    </label>
  );
}

function OtherThreads(props: { items: IThreadItem[]; complete: boolean; open: boolean }) {
  const { panel } = usePage();
  const dispatch = useDispatch();
  const byPath = createMemo(() => {
    const held = new Map<string, IThreadItem[]>();
    for (const item of props.items) {
      const path = item.Thread.path ?? "";
      held.set(path, [...(held.get(path) ?? []), item]);
    }
    return [...held].map(([Path, Items]) => ({ Path, Items }));
  });
  return (
    <div class="shrink-0 border-b border-border/60">
      <Collapsible
        open={props.open}
        onOpenChange={(OthersOpen) => void dispatch(setCodeView, panel().$Id, { OthersOpen })}
      >
        <h2>
          <CollapsibleTrigger class="flex w-full items-center gap-1.5 px-4 py-2 text-left text-xs text-muted-foreground">
            <span>
              {props.complete
                ? "Conversations not on the current diff"
                : "Conversations not on the diff loaded so far"}
            </span>
            <ChevronRight
              aria-hidden="true"
              class={`size-3.5 transition-transform ${props.open ? "rotate-90" : ""}`}
            />
            <span aria-hidden="true" class="tabular-nums">
              {props.items.length}
            </span>
            <span class="sr-only">{plural(props.items.length, "conversation")}</span>
          </CollapsibleTrigger>
        </h2>
        <CollapsiblePanel>
          <div class="max-h-64 space-y-1 overflow-auto px-1 pb-1">
            <For each={byPath()} keyed={(file) => file.Path}>
              {(file) => (
                <div>
                  <p
                    dir="ltr"
                    class="truncate px-3 text-xs text-muted-foreground"
                    data-tip={file().Path}
                  >
                    {file().Path}
                  </p>
                  <div class="mt-1 space-y-2">
                    <For each={file().Items} keyed={(item) => item.Id}>
                      {(item) => (
                        <div>
                          <Show when={item().Thread.line}>
                            {(line) => (
                              <p class="px-3 text-xs text-muted-foreground">Line {line()}</p>
                            )}
                          </Show>
                          <ThreadCard
                            item={item()}
                            name={`orphan:${item().Id}`}
                            openByDefault={!item().Thread.isResolved}
                          />
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              )}
            </For>
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}

function CodeTab(props: { code: IPullRequestCode }) {
  const { panel, detail, allowed, host, work } = usePage();
  const dispatch = useDispatch();
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const scheme = useSelect(colorScheme, environment);
  const wrapSetting = useSelect(wordWrap, environment);
  const loading = useInFlight(loadDiffPage, panel);
  const [wrapChoice, setWrapChoice] = createSignal<boolean | null>(null);

  const code = () => props.code;
  const preferences = () => environmentState().Local.Preferences;
  const settings = () => environmentState().Local.ClientSettings;
  const foldedByDefault = () => settings()?.diffFilesCollapsed ?? true;
  const hidesWhitespace = () => code().HidesWhitespace ?? settings()?.diffIgnoreWhitespace ?? true;
  const look: ILook = {
    get HidesWhitespace() {
      return hidesWhitespace();
    },
    get Wraps() {
      return wrapChoice() ?? wrapSetting();
    },
    get Split() {
      return settings()?.diffLayout === "split";
    },
    setHidesWhitespace: (HidesWhitespace) =>
      void dispatch(setCodeView, panel().$Id, { HidesWhitespace }),
    setWraps: setWrapChoice,
    setSplit: (layout) => {
      if (layout === "stacked" || layout === "split")
        void dispatch(writeSetting, environment, {
          Store: "client",
          Patch: { diffLayout: layout },
        });
    },
  };

  const readFiles = createReviewFiles();
  // Plain copies: parsing reads every line, which is slow on tracked state.
  const slices = createMemo(() => code().Slices.map((slice) => ({ ...slice })));
  const withheld = createMemo(() =>
    Object.fromEntries(
      Object.entries(code().Withheld).map(([path, held]) => [path, { ...held }] as const),
    ),
  );
  const read = createMemo(() =>
    readFiles(slices(), withheld(), { HidesWhitespace: hidesWhitespace(), Scheme: scheme() }),
  );
  const complete = () => nextCursor(slices()) === null;
  const testFiles = () => read().Files.filter((file) => isTestChangedFile(file.Path)).length;
  const hidesTests = () => preferences().DiffHidesTests;
  const files = createMemo(() => {
    const revealed = code().Reveal?.Path;
    return hidesTests()
      ? read().Files.filter((file) => file.Path === revealed || !isTestChangedFile(file.Path))
      : read().Files;
  });
  const hiddenTests = () => read().Files.length - files().length;
  const hiddenLabel = () => `${plural(hiddenTests(), "test file")} hidden`;
  const showTests = () => void dispatch(setPreferences, environment, { DiffHidesTests: false });

  const store = () => detail().capabilities.viewedFiles;
  const viewedMarks = createMemo(() => ({
    States: store() === undefined ? null : code().Viewed.States && { ...code().Viewed.States },
    Pressed: { ...code().Viewed.Pressed },
  }));
  const folds = () => code().Folds[foldScope(code().Commit)];
  const folded = createMemo(
    () =>
      new Set(
        files()
          .filter(({ Path }) =>
            isFolded(folds(), Path, {
              ByDefault: foldedByDefault(),
              Viewed: isViewed(viewedMarks(), Path),
            }),
          )
          .map((file) => file.Entry.Key),
      ),
  );
  const allFolded = () => files().length > 0 && folded().size === files().length;
  const byKey = createMemo(() => new Map(files().map((file) => [file.Entry.Key, file] as const)));

  const commits = createMemo(() => {
    const held = panel().Activity?.commits ?? [];
    // GitHub lists them oldest first in topological order, which dates can disagree with.
    return detail().provider === "github"
      ? held.toReversed()
      : orderByTime(held, (commit) => commit.committedDate, true);
  });
  const picked = () => commits().find((commit) => commit.oid === code().Commit) ?? null;

  const threads = createMemo(() => {
    const { Activity } = panel();
    if (Activity === null) return { All: [], Items: new Map<string, IThreadItem>() };
    const Items = new Map(
      conversationItems(Activity).flatMap((item) =>
        item.Kind === "thread" ? [[item.Id, item] as const] : [],
      ),
    );
    return { All: Activity.reviewThreads.filter((thread) => Items.has(thread.id)), Items };
  });
  const itemsOf = (ids: readonly string[]) => ids.flatMap((id) => threads().Items.get(id) ?? []);

  const inlineComments = () =>
    allowed() && detail().capabilities.review.inlineComment && detail().viewerPermissions.comment;
  /** The comment being written, while the lines it was begun on are still here. */
  const draft = createMemo(() => {
    const { Draft } = code();
    if (Draft === null || code().Commit !== null) return null;
    const file = byKey().get(Draft.FileKey);
    if (file?.Entry.Version !== Draft.Version) return null;
    const { FileKey, Path, OldPath, Position, StartPosition, Range } = Draft;
    return { FileKey, Path, OldPath, Position, StartPosition, Range: { ...Range }, File: file };
  });
  const pickable = () =>
    code().Commit === null &&
    draft() === null &&
    !Object.values(code().Withheld).some((held) => held.Reading);

  const imageUrl = (file: IReviewFile): string | null => {
    const { hunks, type } = file.Entry.FileDiff;
    const sha = code().Commit ?? detail().headSha;
    const repositoryUrl = sourceControlClients.parseChangeRequestUrl(detail().url)?.link
      .repositoryUrl;
    if (hunks.length > 0 || type === "deleted" || !isWorkspaceImagePreviewPath(file.Path))
      return null;
    if (sha === undefined || repositoryUrl === undefined) return null;
    return (
      sourceControlClients
        .find(detail().provider)
        ?.rawFileUrl?.({ repositoryUrl, sha, path: file.Path }) ?? null
    );
  };
  const placed = createMemo(() => {
    const whole = code().Commit === null;
    return placeReview(files(), {
      Threads: whole ? threads().All : [],
      Pending: whole ? panel().Written.Lines : [],
      Draft: draft(),
      Split: look.Split,
      ImageUrl: imageUrl,
    });
  });
  const others = createMemo(() =>
    itemsOf(threads().All.flatMap(({ id }) => (placed().Threads.has(id) ? [] : [id]))),
  );

  const shownFiles = createMemo(() =>
    files().map((file): IShownFile => ({
      Entry: file.Entry,
      Collapsed: folded().has(file.Entry.Key),
      Wanted: false,
      Stat: file.Stat,
      Problem: null,
      Image: null,
    })),
  );
  const treeFiles = createMemo(() => diffTreeFiles(files().map((file) => file.Entry.FileDiff)), {
    equals: sameTreeFiles,
  });

  const toggleFile = (key: string) => {
    const file = byKey().get(key);
    if (file !== undefined) void dispatch(foldDiffFile, panel().$Id, file.Path, !folded().has(key));
  };
  const toggleAll = () =>
    void dispatch(
      foldDiffFiles,
      panel().$Id,
      !allFolded(),
      hidesTests()
        ? files()
            .map((file) => file.Path)
            .filter(isTestChangedFile)
        : null,
    );
  const tick = (path: string, viewed: boolean, reaches: boolean) => {
    const range = new Set(
      tickedRange(
        files().map((file) => file.Path),
        path,
        reaches ? code().LastTicked : null,
      ),
    );
    const ticked = files()
      .filter((file) => range.has(file.Path))
      .map((file) => {
        // A commit's diff names that commit's version of a file, not the head's.
        const revision = code().Commit === null ? file.Entry.FileDiff.newObjectId : undefined;
        return { Path: file.Path, ...(revision === undefined ? {} : { Revision: revision }) };
      });
    void dispatch(tickFiles, panel().$Id, path, ticked, viewed, foldedByDefault());
  };

  let viewer: { Deselect: () => void } | undefined;
  /** Set as a comment is begun here, so its card takes the focus once. */
  let begun = false;
  const takesFocus = () => {
    const held = begun;
    begun = false;
    return held;
  };
  const beginComment = (
    range: SelectedLineRange,
    item: CodeViewDiffItem<IReviewMark>,
    dragged: boolean,
  ) => {
    const file = byKey().get(item.id);
    if (file === undefined || !pickable()) return;
    const { FileDiff, Version } = file.Entry;
    const ranged = detail().capabilities.review.rangeComment === true;
    const anchor = lineAnchor(file.Source, range, ranged) ?? lineAnchor(FileDiff, range, ranged);
    if (anchor === null) {
      if (dragged)
        toastManager.add({
          type: "info",
          title: "Comments must be anchored to a line within the diff.",
        });
      return;
    }
    begun = true;
    const oldPath = FileDiff.prevName;
    void dispatch(beginLineComment, panel().$Id, {
      FileKey: item.id,
      Version,
      Path: file.Path,
      ...(oldPath === undefined || oldPath === file.Path ? {} : { OldPath: oldPath }),
      Range: { ...range },
      ...anchor,
    });
  };
  const cancelComment = () => {
    viewer?.Deselect();
    void dispatch(dropLineComment, panel().$Id);
  };
  const askAgent = () => {
    const held = draft();
    if (held === null) return;
    const task = linesTask(detail(), held.File.Entry.FileDiff, {
      Path: held.Path,
      Range: held.Range,
      Text: code().Draft?.Text ?? "",
    });
    cancelComment();
    if (task !== null) work.ask(task, QUESTION_ADDED);
  };

  const cutFiles = createMemo(
    () => new Set(files().flatMap((file) => (file.Cut ? [file.Entry.FileDiff] : []))),
  );
  const failExpanding = (reason: string): never => {
    toastManager.add({ type: "error", title: "Couldn't expand the diff", description: reason });
    throw new Error(reason);
  };
  const loadFile = async (fileDiff: FileDiffMetadata) => {
    if (cutFiles().has(fileDiff))
      return failExpanding("Unchanged lines are unavailable in a file with cut lines.");
    const newPath = fileDiffPath(fileDiff);
    const contents = await dispatch(readDiffFile, panel().$Id, {
      changeType: fileDiff.type,
      oldPath: fileDiff.prevName ?? newPath,
      newPath,
    });
    if (contents === undefined) throw new Error("The diff closed before its file was read.");
    if ("Error" in contents) return failExpanding(contents.Error);
    return (
      expandedFiles(fileDiff, contents) ??
      failExpanding("This file changed since the diff was loaded. Refresh the diff to expand it.")
    );
  };
  const onDrawn = (container: HTMLElement, instance: object) => {
    // One container is drawn again for other files.
    container.toggleAttribute(
      "data-cut-lines",
      "fileDiff" in instance && cutFiles().has(instance.fileDiff as FileDiffMetadata),
    );
    if (cutFiles().size > 0) markCutLineNotes(container);
  };

  const scopeName = createMemo(() => `${panel().$Id}:${foldScope(code().Commit)}`);
  const [rowWidth, setRowWidth] = createSignal(0);
  const measure = cleanupRef((row: HTMLDivElement) => {
    const observer = new ResizeObserver(() => setRowWidth(row.clientWidth));
    observer.observe(row);
    return () => observer.disconnect();
  });
  const treeWidth = () =>
    preferences().DiffTreeWidth ?? Math.min(TREE_WIDTH, rowWidth() * TREE_SHARE);

  const reported = () =>
    hidesTests() ? 0 : ((picked() === null ? detail() : picked()!).changedFiles ?? 0);
  const fileCount = () => Math.max(reported(), files().length);
  const fileSuffix = () =>
    !complete() && (reported() === 0 || reported() < fileCount()) ? "+" : "";
  const viewedCount = createMemo(() => {
    const everywhere = countViewed(viewedMarks());
    if (store() === "host" && code().Commit === null && !hidesTests() && everywhere <= fileCount())
      return `${everywhere}`;
    const here = files().filter((file) => isViewed(viewedMarks(), file.Path)).length;
    const more = (!complete() || files().length < fileCount()) && here < everywhere;
    return `${here}${more ? "+" : ""}`;
  });

  const facts = (): (() => JSX.Element)[] => [
    () => (
      <span class="flex shrink-0 items-center gap-1.5">
        <span class="tabular-nums">
          {`${fileCount()}${fileSuffix()} ${fileCount() === 1 && fileSuffix() === "" ? "file" : "files"}`}
        </span>
        <Show when={hiddenTests() > 0 && (files().length > 0 || !complete())}>
          <span class="hidden items-center gap-1.5 @2xl:flex">
            <Dot />
            <Button size="xs" variant="link" onClick={showTests}>
              {hiddenLabel()}
            </Button>
          </span>
        </Show>
      </span>
    ),
    ...(store() !== undefined && files().length > 0
      ? [
          () => (
            <span class="flex min-w-0 items-center gap-1 tabular-nums">
              <span class="shrink-0">{`${viewedCount()} / ${fileCount()}${fileSuffix()}`}</span>
              <span class="truncate">
                {store() === "environment" ? "viewed in T3 Code" : "viewed"}
              </span>
              <Show when={store() === "environment"}>
                <span
                  class="flex shrink-0 items-center"
                  data-tip="This host keeps no shared record of which files you have read, so these ticks are kept by this environment. They follow you between the apps connected to it, but the host's own web UI will not show them."
                >
                  <Info
                    role="img"
                    aria-hidden="false"
                    aria-label="These ticks are kept here, not on the host"
                    class="size-3.5 text-muted-foreground"
                  />
                </span>
              </Show>
              <Show when={code().Viewed.Error}>
                {(error) => (
                  <Warning
                    label="Your ticks could not be read"
                    tip={`The boxes below are whatever was last read, and empty if nothing has been read yet. ${error()}`}
                  />
                )}
              </Show>
              <Show when={code().Viewed.Truncated}>
                <Warning
                  label="This count covers only part of the change"
                  tip="This change has more files than the host will report ticks for in one read, so the count is short and some boxes below start empty."
                />
              </Show>
            </span>
          ),
        ]
      : []),
    ...(read().Partial
      ? [
          () => (
            <Warning
              label="Some of this diff was not shown"
              tip="The host withheld part of this diff: a binary file, or a change too large to inline."
            />
          ),
        ]
      : []),
    ...(code().Commit !== null && inlineComments()
      ? [
          () => (
            <span
              class="flex shrink-0 items-center"
              data-tip="A comment is anchored to the whole change, so switch to All commits to write one."
            >
              <MessageSquareOff
                role="img"
                aria-hidden="false"
                aria-label="Line comments are written from the whole change"
                class="size-3.5"
              />
            </span>
          ),
        ]
      : []),
  ];

  const retry = () => void dispatch(retryDiff, panel().$Id);
  const more = () => void dispatch(loadMoreFiles, panel().$Id);

  function Diff(shown: { scope: string }) {
    const place = placeOf(untrack(() => shown.scope));
    const before = place.Revealed;
    const jump = createMemo((): IDiffJump | null => {
      const { Reveal } = code();
      if (Reveal === null || Reveal.Id <= before) return null;
      const key = files().find((file) => file.Path === Reveal.Path)?.Entry.Key;
      if (key === undefined) return null;
      return {
        Key: key,
        Id: Reveal.Id,
        ...(Reveal.Range === null ? {} : { Range: { ...Reveal.Range } }),
      };
    });
    createEffect(jump, (held) => {
      if (held !== null) place.Revealed = held.Id;
    });
    return (
      <DiffViewer<IReviewMark>
        files={shownFiles()}
        split={look.Split}
        wrap={look.Wraps}
        scheme={scheme()}
        listed
        reveal={jump()}
        place={place}
        onToggle={toggleFile}
        copiedPath={(path) => path}
        loadFile={loadFile}
        marks={placed().ByFile}
        selected={draft()}
        pickable={pickable()}
        onPick={beginComment}
        css={CUT_LINE_CSS}
        onDrawn={onDrawn}
        onNearEnd={more}
        armed={!complete() && !loading() && code().Error === undefined}
        ref={(held) => {
          viewer = held;
        }}
        control={(key) => (
          <Show when={store() !== undefined && byKey().get(key)}>
            {(file) => (
              <ViewedToggle
                viewed={isViewed(viewedMarks(), file().Path)}
                stale={isStale(viewedMarks(), file().Path)}
                onChange={(viewed, reaches) => tick(file().Path, viewed, reaches)}
              />
            )}
          </Show>
        )}
        end={() => (
          <Show when={!complete()}>
            <div class="flex items-center justify-center gap-2 py-2 text-xs text-muted-foreground">
              <Show
                when={code().Error !== undefined}
                fallback={<Show when={loading()}>Loading more files...</Show>}
              >
                <span>The rest of this diff could not be loaded.</span>
                <Button size="xs" variant="outline" onClick={retry}>
                  Retry
                </Button>
              </Show>
            </div>
          </Show>
        )}
        mark={(mark) => (
          <div class="relative font-sans text-foreground has-[>:not([data-resolved-threads])]:py-1">
            <Show when={mark().Image} keyed>
              {(url) => (
                <div class="flex justify-center p-3">
                  <HostMedia url={url} kind="image" alt={url} page={host} standalone />
                </div>
              )}
            </Show>
            <Show when={mark().Withheld}>
              {(file) => (
                <Withheld file={file()} readable={slices()[0]?.WithheldReadable === true} />
              )}
            </Show>
            <InlineThreads items={itemsOf(mark().Threads)} />
            <For
              each={panel().Written.Lines.filter((held) => mark().Pending.includes(held.id))}
              keyed={(held) => held.id}
            >
              {(comment) => <PendingCard comment={comment()} />}
            </For>
            <Show when={mark().Writing ? draft() : null}>
              {(held) => (
                <LineCommentDraft
                  place={`${held().Path}:${positionPoint(held().Position).Line}`}
                  text={code().Draft?.Text ?? ""}
                  focused={untrack(takesFocus)}
                  onChange={(text) => void dispatch(writeLineComment, panel().$Id, text)}
                  onCancel={cancelComment}
                  onAgent={askAgent}
                  onReview={
                    inlineComments()
                      ? () => {
                          viewer?.Deselect();
                          void dispatch(addLineComment, panel().$Id, randomId());
                        }
                      : null
                  }
                />
              )}
            </Show>
          </div>
        )}
      />
    );
  }

  return (
    <div class="flex h-full min-h-0 flex-col">
      <div class="@container flex h-10 min-h-10 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-background px-4 text-xs text-muted-foreground">
        <div class="flex min-w-0 flex-1 items-center gap-3 overflow-x-clip">
          <Show when={commits().length > 0}>
            <CommitPicker commits={commits()} picked={picked()} />
          </Show>
          <span class="flex min-w-0 items-center gap-1.5">
            <For each={facts()} keyed={false}>
              {(fact, index) => (
                <>
                  <Show when={index > 0}>
                    <Dot />
                  </Show>
                  {fact()()}
                </>
              )}
            </For>
          </span>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <LookMenu look={look} />
          <LookButtons look={look} />
          <Show when={files().length > 0}>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={allFolded() ? "Expand all files" : "Collapse all files"}
              data-tip={allFolded() ? "Expand all files" : "Collapse all files"}
              onClick={toggleAll}
            >
              <Show when={allFolded()} fallback={<ChevronsDownUp class="size-3.5" />}>
                <ChevronsUpDown class="size-3.5" />
              </Show>
            </Button>
          </Show>
          <Show when={testFiles() > 0}>
            <Toggle
              variant="ghost"
              size="sm"
              pressed={hidesTests()}
              aria-label="Hide test files"
              data-tip={hidesTests() ? "Show test files" : "Hide test files"}
              onClick={() =>
                void dispatch(setPreferences, environment, { DiffHidesTests: !hidesTests() })
              }
            >
              <FlaskConicalOff class="size-3.5" />
            </Toggle>
          </Show>
          <Show when={files().length > 0}>
            <Toggle
              variant="ghost"
              size="sm"
              pressed={preferences().PullRequestTreeOpen}
              aria-label={preferences().PullRequestTreeOpen ? "Hide file tree" : "Show file tree"}
              data-tip={preferences().PullRequestTreeOpen ? "Hide file tree" : "Show file tree"}
              onClick={() =>
                void dispatch(setPreferences, environment, {
                  PullRequestTreeOpen: !preferences().PullRequestTreeOpen,
                })
              }
            >
              <FolderTree class="size-3.5" />
            </Toggle>
          </Show>
        </div>
      </div>
      <Switch>
        <Match when={slices().length === 0 && code().Error}>
          {(error) => (
            <Note>
              <Unavailable error={error()} />
            </Note>
          )}
        </Match>
        <Match when={slices().length === 0}>
          <Note>
            <DiffLoadingState
              label={`Loading ${changeRequestTerms(detail().url).singular} diff...`}
            />
          </Note>
        </Match>
        <Match when={files().length === 0 && complete() && read().Raw.length > 0}>
          <Note>
            <RawPatches patches={read().Raw} class="" />
          </Note>
        </Match>
        <Match when={files().length === 0 && complete() && hiddenTests() > 0}>
          <Note>
            <div class={`flex flex-wrap items-center gap-2 ${NOTE}`}>
              <p>{hiddenLabel()}</p>
              <InlineButton onClick={showTests}>Show test files</InlineButton>
            </div>
          </Note>
        </Match>
        <Match when={files().length === 0 && complete()}>
          <Note>
            <p class={NOTE}>
              {code().Commit === null
                ? `This ${changeRequestTerms(detail().url).singular} has no file changes.`
                : "This commit has no file changes."}
            </p>
          </Note>
        </Match>
        <Match when={true}>
          <Show when={others().length > 0}>
            <OtherThreads items={others()} complete={complete()} open={code().OthersOpen} />
          </Show>
          <div ref={measure} class="flex min-h-0 flex-1 overflow-hidden">
            <div class="@container relative min-h-0 min-w-0 flex-1">
              <Show when={scopeName()} keyed>
                {(scope) => <Diff scope={scope} />}
              </Show>
            </div>
            <Show when={preferences().PullRequestTreeOpen}>
              <ExplorerPane
                beside
                resizeLabel="Resize PR Code files"
                rowWidth={rowWidth()}
                width={treeWidth()}
                onWidth={(width) => dispatch(setPreferences, environment, { DiffTreeWidth: width })}
              >
                <Loading>
                  <DiffFileTree
                    label={`Pull request #${detail().number} files`}
                    files={treeFiles()}
                    scheme={scheme()}
                    selected={null}
                    onSelect={(path) => void dispatch(revealDiffFile, panel().$Id, path)}
                    footer={
                      <Show when={!complete()}>
                        <div class="shrink-0 border-t border-border/60 p-2">
                          <Button
                            size="xs"
                            variant="outline"
                            class="w-full"
                            disabled={loading()}
                            onClick={() => (code().Error === undefined ? more() : retry())}
                          >
                            {loading()
                              ? "Loading more files..."
                              : code().Error === undefined
                                ? "Load more files"
                                : "Retry"}
                          </Button>
                        </div>
                      </Show>
                    }
                  />
                </Loading>
              </ExplorerPane>
            </Show>
          </div>
          <Show when={complete() && read().Raw.length > 0}>
            <RawPatches patches={read().Raw} class="border-t border-border/60" />
          </Show>
        </Match>
      </Switch>
    </div>
  );
}

export default function PullRequestCodeTab() {
  const { panel } = usePage();
  return <Show when={panel().Code}>{(code) => <CodeTab code={code()} />}</Show>;
}
