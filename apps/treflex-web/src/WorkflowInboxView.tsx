import {
  type WorkflowQuestionChoice,
  workflowReferenceThreadId,
  workflowResultLines,
  type WorkflowRunTone,
} from "@t3tools/client-runtime/workflows";
import {
  AuthOrchestrationOperateScope,
  sessionGrantsScope,
  type WorkflowStep,
} from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onSettled,
  Show,
  Switch,
  untrack,
} from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import {
  ArrowLeft,
  Check,
  CircleDot,
  GitPullRequest,
  PanelsTopLeft,
  Workflow as WorkflowIcon,
} from "./icons";
import { definitionsView } from "./Infrastructure/address";
import { minute } from "./Infrastructure/clock";
import { isEditable } from "./keybindings";
import { Markdown } from "./Markdown";
import { useNavigation } from "./navigation";
import { useOverlays } from "./overlays";
import { closeRunDetail, openRunDetail, openView, showPane } from "./Settings";
import {
  latinLetterKey,
  type WorkflowInboxAsk,
  type WorkflowInboxLinks,
  workflowInboxLinks,
  type WorkflowInboxRow,
} from "./stockWorkflows";
import { Button } from "./ui/Button";
import { cleanupRef } from "./ui/cleanupRef";
import { Input } from "./ui/Input";
import { Kbd } from "./ui/Kbd";
import { ScrollArea } from "./ui/ScrollArea";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";
import { Spinner } from "./ui/Spinner";
import { Textarea } from "./ui/Textarea";
import { useSidebarSheet } from "./viewport";
import { answeredKeys, isOpenAsk, runPhase } from "./workflowInbox";
import {
  OpenRunThread,
  RelativeLabel,
  WorkflowChip,
  WorkflowExternalLinks,
  WorkflowReferenceChip,
  WorkflowRunTrack,
  WorkflowsEmpty,
} from "./WorkflowParts";
import { WorkflowRunFeed } from "./WorkflowRunFeed";
import WorkflowsPage, {
  answerQuestion,
  armChoice,
  changeFilter,
  chooseWorkflow,
  leaveNamed,
  pickRow,
  setReading,
  stepPick,
  toggleSkipped,
  workflowInbox,
  writeReason,
} from "./WorkflowsPage";
import { WorkflowThreadPane } from "./WorkflowThreadPane";

// Follows apps/web/src/components/workflows/WorkflowInbox.tsx, without the views of linked issues
// and pull requests.

const EVERY_KIND = "*";
const EVERY_WORKFLOW = "";
const SKELETON_ROWS = Array.from({ length: 14 }, (_, index) => index);

type IFocusArea =
  /** The list, or nothing focused: every list key. */
  | "list"
  /** The run's reading region: its scroll keys, and moving on. */
  | "viewer"
  /** A control in the run with no use for letters: moving on, Esc back. */
  | "viewer-control"
  /** A field or letter-taking widget in the run: its keys alone. */
  | "viewer-widget"
  /** A field or picker of the list or decision: its keys, and Esc back to the list. */
  | "field"
  /** A button, link or scroll area beside the list: moving on, Esc back to the list. */
  | "control"
  /** Elsewhere on the page, such as its header: moving on. */
  | "page"
  | "outside";

// Widgets whose own keys include letters, by type-ahead or typing.
const LETTER_WIDGETS =
  "[role=combobox],[role=listbox],[role=menu],[role=menubar],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=grid],[role=tree],[role=treegrid],[role=slider],[role=spinbutton],[role=textbox],[role=searchbox],[role=application]";

// Where the numbers arm a choice.
const KEY_AREAS: ReadonlySet<IFocusArea> = new Set<IFocusArea>([
  "list",
  "viewer",
  "control",
  "page",
]);

const TONE_TEXT: Record<WorkflowRunTone, string> = {
  input: "text-warning-foreground",
  failed: "text-destructive-foreground",
  working: "text-foreground",
  quiet: "text-muted-foreground",
  done: "text-muted-foreground",
};

const rowId = (key: string) => `workflow-inbox-${encodeURIComponent(key)}`;

/** Runs a key a page scrolls by on what scrolls inside `region`. False for other keys. */
function scrollReading(region: HTMLElement, event: KeyboardEvent): boolean {
  const scroller = [region, ...region.querySelectorAll<HTMLElement>("*")]
    .filter(
      (element) =>
        element.scrollHeight > element.clientHeight + 1 &&
        /(auto|scroll)/.test(getComputedStyle(element).overflowY),
    )
    .reduce<HTMLElement | null>(
      (largest, element) =>
        largest === null || element.clientHeight > largest.clientHeight ? element : largest,
      null,
    );
  if (scroller === null) return false;
  const page = scroller.clientHeight * 0.9;
  const by: Record<string, number> = {
    ArrowDown: 40,
    ArrowUp: -40,
    PageDown: page,
    PageUp: -page,
    " ": event.shiftKey ? -page : page,
  };
  const delta = by[event.key];
  // A thread's timeline is column-reverse, so its top is at a negative offset.
  if (event.key === "Home") scroller.scrollTop = -scroller.scrollHeight;
  else if (event.key === "End") scroller.scrollTop = scroller.scrollHeight;
  else if (delta !== undefined) scroller.scrollBy({ top: delta });
  else return false;
  return true;
}

/** A broken file is said even where nothing has run, or its workflows would just seem missing. */
export function DefinitionProblem() {
  const inbox = useSelect(workflowInbox, useProvider(WorkflowsPage));
  const openDefinitions = useOpenDefinitions();
  return (
    <Show when={inbox().Snapshot?.definition?.problem != null}>
      <div
        role="alert"
        class="flex shrink-0 items-center gap-3 border-b border-border bg-destructive/4 px-4 py-2 text-xs"
      >
        <span class="min-w-0 flex-1 text-muted-foreground">
          <span class="font-medium text-destructive-foreground">
            A workflow file has a problem.
          </span>{" "}
          The last version that did keeps running.
        </span>
        <Button size="xs" variant="outline" onClick={openDefinitions}>
          Open the file
        </Button>
      </div>
    </Show>
  );
}

/** Opens the workflow files over the run the address names. */
export function useOpenDefinitions() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  return () => {
    const view = environmentState().Local.View;
    if (view?.Kind === "workflows") void dispatch(openView, environment, definitionsView(view));
  };
}

/**
 * A dense list to scan and filter, and the picked row beside it. A row with a question open is
 * decided right there, and one without shows its run.
 */
export function WorkflowInboxView() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const page = useProvider(WorkflowsPage);
  const pageState = useEntity(page);
  const inbox = useSelect(workflowInbox, page);
  const dispatch = useDispatch();
  const navigation = useNavigation();
  const overlays = useOverlays();
  const sidebar = useSidebarSheet();

  let root!: HTMLDivElement;
  let detailSection!: HTMLElement;
  let filterBar!: HTMLDivElement;
  let filterInput!: HTMLInputElement;
  let listbox: HTMLDivElement | undefined;
  let reasonInput: HTMLTextAreaElement | undefined;
  let runScroll: HTMLDivElement | undefined;
  let paneScroll: HTMLDivElement | undefined;
  /** The button that opened the run over its question, which focus returns to. */
  let runOpenedFrom: HTMLElement | null = null;
  /** What opened the thread over the run or question, which focus returns to. */
  let paneOpenedFrom: HTMLElement | null = null;
  let readingRun = false;
  let paneShown = false;
  const [focusArea, setFocusArea] = createSignal<IFocusArea>("list");
  const [focusInPane, setFocusInPane] = createSignal(false);

  const wide = () => !sidebar.sheet();
  const queued = () => pageState().Queue;
  const selected = () => inbox().Selected;
  const ask = () => selected()?.ask ?? null;
  const askOpen = (held: WorkflowInboxAsk | null): held is WorkflowInboxAsk =>
    isOpenAsk(inbox(), pageState().Answered, held);
  const operates = () =>
    sessionGrantsScope(environmentState().Session, AuthOrchestrationOperateScope);
  const runLayer = () => pageState().RunOpen && ask() !== null;
  const runShown = () => runLayer() || ask() === null;
  /** The thread over the picked run or question. */
  const pane = () => {
    const view = environmentState().Local.View;
    return view?.Kind === "workflows" && selected() !== null ? view.Pane : null;
  };
  const runNode = () => inbox().Nodes[selected()?.runId ?? ""];
  const listHidden = () =>
    !wide() && pageState().Reading && (selected() !== null || inbox().NamedMissing);
  const kindLabels = createMemo(
    () =>
      new Map(
        (inbox().Snapshot?.workflows ?? []).flatMap((workflow) =>
          (workflow.asks ?? []).map(({ kind, label }) => [kind, label] as const),
        ),
      ),
  );
  const kindLabel = (kind: string) => kindLabels().get(kind) ?? "Other";
  const workflow = () => {
    const name = pageState().Workflow;
    return name !== null && inbox().WorkflowNames.includes(name) ? name : EVERY_WORKFLOW;
  };
  const links = createMemo((): WorkflowInboxLinks => {
    const row = selected();
    if (row === null) return { inApp: [], external: [] };
    return workflowInboxLinks(
      row,
      inbox().DetailRunIds.flatMap((runId) => pageState().Details[runId]?.Data?.references ?? []),
    );
  });
  /** The linked item L opens: threads are the only kind this client shows here. */
  const linkedThread = () =>
    links()
      .inApp.map(workflowReferenceThreadId)
      .find((threadId) => threadId !== null) ?? null;
  const steps = () => pageState().Details[inbox().DetailRunIds[0] ?? ""]?.Data?.steps ?? [];
  const hiddenWaiting = () => inbox().Waiting - inbox().ShownWaiting;

  const reasonFor = (key: string) => environmentState().Local.WorkflowReasons[key]?.trim() ?? "";
  const armedChoice = () => {
    const { Armed } = pageState();
    const held = ask();
    return held !== null && Armed?.Key === held.key
      ? held.view.choices.find((choice) => choice.value === Armed.Choice)
      : undefined;
  };

  const takesLetters = (target: Element) => {
    if (isEditable(target)) return true;
    const widget = target.closest(LETTER_WIDGETS);
    return widget !== null && widget !== listbox;
  };
  const inPane = (target: Element | null) => target?.closest("[data-linked-layer]") != null;
  const inLayer = (target: Element) =>
    target.closest("[data-run-layer],[data-linked-layer]") !== null;
  /** Where focus is, which decides what the keys do and what the footer says they do. */
  const focusAreaOf = (target: EventTarget | null): IFocusArea => {
    if (target === null || target === document.body) return "list";
    if (!(target instanceof Element)) return "outside";
    if (target === runScroll || target === paneScroll) return "viewer";
    if (root.contains(target)) {
      if (inLayer(target)) return takesLetters(target) ? "viewer-widget" : "viewer-control";
      if (target === listbox) return "list";
      return takesLetters(target) ? "field" : "control";
    }
    return root.closest("main")?.contains(target) === true && !takesLetters(target)
      ? "page"
      : "outside";
  };
  const focusList = () => listbox?.focus({ preventScroll: true });
  const focusRun = () => runScroll?.focus({ preventScroll: true });
  const focusPane = () => paneScroll?.focus({ preventScroll: true });
  /** On a phone the list is hidden while the detail shows, so it's shown first. */
  const backToList = () => {
    if (!listHidden()) return focusList();
    void dispatch(setReading, page, false).then(focusList);
  };

  const openRun = (opener: HTMLElement | null) => {
    const row = selected();
    if (row === null) return;
    const opened =
      row.ask === null
        ? dispatch(setReading, page, true)
        : Promise.all([
            dispatch(setReading, page, true),
            dispatch(openRunDetail, environment, row.runId),
          ]);
    runOpenedFrom = opener;
    readingRun = true;
    void Promise.resolve(opened).then(focusRun);
  };
  const closeRun = () => void dispatch(closeRunDetail, environment);

  const closePane = () => void dispatch(showPane, environment, null);
  /** Opens a thread of the picked run, or closes it when it's the one shown. */
  const openThread = (threadId: string, opener: HTMLElement | null) => {
    const row = selected();
    if (row === null) return;
    if (pane() === threadId) return closePane();
    if (pane() === null) paneOpenedFrom = opener;
    void dispatch(showPane, environment, { RunId: row.runId, ThreadId: threadId }).then(focusPane);
  };
  const toggleLinked = () => {
    const threadId = linkedThread();
    if (threadId === null) return;
    // Opened while reading the run, it goes back to the run; else to the list.
    const active = document.activeElement;
    openThread(
      threadId,
      active instanceof HTMLElement && active.closest("[data-run-layer]") !== null ? active : null,
    );
  };

  // The detail is rebuilt for each row, and focus left in it would be lost to the page.
  createEffect(
    () => `${selected()?.key ?? ""} ${runLayer()} ${pane() ?? ""}`,
    () => {
      const shown = untrack(pane) !== null;
      const closed = paneShown && !shown;
      paneShown = shown;
      const active = document.activeElement;
      const lost =
        active === null || active === document.body || active.closest("[hidden]") !== null;
      if (!lost) return;
      if (shown) return focusPane();
      if (closed) {
        const opener = paneOpenedFrom;
        paneOpenedFrom = null;
        if (opener?.isConnected === true) opener.focus({ preventScroll: true });
        else focusList();
        return;
      }
      if (untrack(() => runLayer() || ask() === null)) {
        if (readingRun) focusRun();
        else focusList();
        return;
      }
      const opener = runOpenedFrom;
      runOpenedFrom = null;
      readingRun = false;
      if (opener?.isConnected === true) opener.focus({ preventScroll: true });
      else focusList();
    },
  );

  const submit = (held: WorkflowInboxAsk, choice: WorkflowQuestionChoice) => {
    if (!askOpen(held) || pageState().Pending[held.key] !== undefined || !operates()) return;
    if (choice.requireReason && reasonFor(held.key) === "") {
      void dispatch(armChoice, page, { Key: held.key, Choice: choice.value });
      reasonInput?.focus();
      return;
    }
    // Sending disables the button or field that has focus, which would drop it.
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest("[data-decision]") !== null) {
      if (listHidden()) active.blur();
      else focusList();
    }
    void dispatch(answerQuestion, environment, held.key, choice.value);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    if (navigation.palette() !== null || overlays.open() || sidebar.open()) return;
    const held = ask();
    const confirm = () => {
      const choice = armedChoice();
      if (held === null || choice === undefined) return;
      event.preventDefault();
      submit(held, choice);
    };
    if (event.metaKey || event.ctrlKey || event.altKey) {
      if (event.key === "Enter" && !event.altKey && !event.shiftKey && event.target === reasonInput)
        confirm();
      return;
    }
    if (
      event.target instanceof Element &&
      event.target.closest("[role=dialog],[role=alertdialog]") !== null
    )
      return;
    const area = focusAreaOf(event.target);
    const escape = event.key === "Escape";
    const key = navigation.command(event) === null ? latinLetterKey(event) : event.key;
    // A number only arms a choice and Enter sends it, so a stray key never answers. A focused
    // button's own Enter must not answer either, so arming from one hands focus to the list.
    const arm = (toList: boolean) => {
      if (!/^[1-9]$/.test(event.key) || held === null || !askOpen(held)) return false;
      const choice = held.view.choices[Number(event.key) - 1];
      if (choice === undefined || pageState().Pending[held.key] !== undefined) return false;
      if (!operates()) return false;
      event.preventDefault();
      void dispatch(armChoice, page, { Key: held.key, Choice: choice.value });
      if (choice.requireReason && reasonFor(held.key) === "") reasonInput?.focus();
      else if (toList) {
        if (listHidden() && event.target instanceof HTMLElement) event.target.blur();
        else focusList();
      }
      return true;
    };
    const step = (by: 1 | -1) => {
      event.preventDefault();
      void dispatch(stepPick, page, by);
    };
    const navigate = () => {
      if (key === "j") step(1);
      else if (key === "k") step(-1);
      else if (key === "l" && linkedThread() !== null) {
        event.preventDefault();
        toggleLinked();
      }
    };
    const leaveLayer = () => {
      event.preventDefault();
      if (event.target instanceof Element && inPane(event.target)) closePane();
      else if (runLayer()) closeRun();
      else backToList();
    };
    switch (area) {
      case "outside":
      case "viewer-widget":
        return;
      case "page":
        if (!arm(true)) navigate();
        return;
      case "viewer-control":
        if (escape) leaveLayer();
        else navigate();
        return;
      case "field":
        if (escape) {
          event.preventDefault();
          backToList();
        }
        return;
      case "control":
        if (escape) {
          event.preventDefault();
          backToList();
        } else if (!arm(true)) navigate();
        return;
      case "viewer":
        if (scrollReading(event.target as HTMLElement, event)) event.preventDefault();
        else if (escape) leaveLayer();
        else if (event.key === "Enter") confirm();
        else if (!arm(false)) navigate();
        return;
      case "list":
        break;
    }
    switch (key) {
      case "j":
      case "ArrowDown":
        return step(1);
      case "k":
      case "ArrowUp":
        return step(-1);
      case "PageDown":
      case "PageUp":
        if (scrollReading(detailSection, event)) event.preventDefault();
        return;
      case "/":
        event.preventDefault();
        filterInput.focus();
        return;
      case "Escape":
        if (pageState().Armed !== null) {
          event.preventDefault();
          void dispatch(armChoice, page, null);
        } else if (pane() !== null) {
          event.preventDefault();
          closePane();
        } else if (runLayer()) {
          event.preventDefault();
          closeRun();
        }
        return;
      case "l":
        return navigate();
      case "r":
        if (!askOpen(held)) return;
        event.preventDefault();
        reasonInput?.focus();
        return;
      case "o":
        if (selected() === null) return;
        event.preventDefault();
        if (runLayer()) closeRun();
        else openRun(null);
        return;
      case "Enter":
        return confirm();
    }
    arm(false);
  };
  const onFocusMoved = () => {
    const area = focusAreaOf(document.activeElement);
    // Focus lost with the run's own element still counts as reading it.
    if (document.activeElement !== document.body) readingRun = area.startsWith("viewer");
    setFocusArea(area);
    setFocusInPane(inPane(document.activeElement));
  };
  onSettled(() => {
    const later = (event: FocusEvent) => {
      if (event.relatedTarget === null) queueMicrotask(onFocusMoved);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusMoved);
    document.addEventListener("focusout", later);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusMoved);
      document.removeEventListener("focusout", later);
    };
  });

  /** The list is where the keys work, so it takes focus as it appears when nothing needs it. */
  const attachListbox = (element: HTMLDivElement) => {
    listbox = element;
    queueMicrotask(() => {
      const active = document.activeElement;
      if (
        element.isConnected &&
        !overlays.open() &&
        navigation.palette() === null &&
        (active === document.body ||
          (active !== null &&
            element.closest("main")?.contains(active) === true &&
            !root.contains(active) &&
            !takesLetters(active)))
      )
        element.focus({ preventScroll: true });
    });
  };

  // A picked filter goes back to the list, once its popup has handed focus back to its trigger.
  let filterApplied = false;
  const applied = () => {
    filterApplied = !filterBar.contains(document.activeElement);
  };
  const onFilterFocus = (event: FocusEvent) => {
    if (!filterApplied || !(event.target instanceof HTMLButtonElement)) return;
    filterApplied = false;
    focusList();
  };

  const listCount = () => {
    const { Queue, Waiting, ShownWaiting } = inbox();
    const answered = pageState().Answered.length;
    const count = queued()
      ? `${ShownWaiting} waiting`
      : `${Queue.length} ${Queue.length === 1 ? "run" : "runs"} · ${Waiting} waiting on you`;
    return answered === 0 ? count : `${count} · ${answered} answered`;
  };

  const runBox = (context: () => JSX.Element) => (
    <div
      data-run-layer
      inert={pane() !== null}
      class="absolute inset-0 isolate z-10 flex flex-col bg-background"
    >
      <div
        ref={(element) => (runScroll = element)}
        role="region"
        tabindex={-1}
        aria-label="The run"
        class="@container/feed min-h-0 flex-1 overflow-y-auto outline-none"
      >
        <For
          each={[runNode()].filter((node) => node !== undefined)}
          keyed={(node) => node.run.runId}
          fallback={
            <p class="p-4 text-xs text-muted-foreground" role="status">
              Loading the run…
            </p>
          }
        >
          {(node) => (
            <WorkflowRunFeed
              node={node()}
              context={context()}
              hasLinks={links().external.length > 0 || linkedThread() !== null}
              links={
                <>
                  <Show when={wide() && linkedThread() !== null}>
                    <Kbd>L</Kbd>
                  </Show>
                  <WorkflowExternalLinks links={links().external} />
                </>
              }
            />
          )}
        </For>
      </div>
    </div>
  );
  const threadPane = () => (
    <Show when={pane()} keyed>
      {(threadId: string) => (
        <WorkflowThreadPane
          threadId={threadId}
          backTo={runShown() ? "run" : "question"}
          scrollRef={(element) => (paneScroll = element)}
          onBack={closePane}
        />
      )}
    </Show>
  );

  return (
    <div ref={(element) => (root = element)} class="flex min-h-0 min-w-0 flex-1 flex-col">
      <DefinitionProblem />
      <div class="flex min-h-0 min-w-0 flex-1">
        <section
          aria-label={queued() ? "Questions waiting on you" : "Workflow runs"}
          hidden={listHidden()}
          class="flex min-h-0 w-full flex-col border-border md:w-[42%] md:max-w-[620px] md:min-w-[340px] md:border-r"
        >
          <div
            ref={(element) => (filterBar = element)}
            class="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-2 py-1.5"
            onFocusIn={onFilterFocus}
          >
            <div class="relative min-w-36 flex-1">
              <Input
                ref={(element: HTMLInputElement) => (filterInput = element)}
                size="sm"
                type="search"
                value={pageState().Filter.text}
                placeholder="Filter"
                aria-label={queued() ? "Filter questions" : "Filter runs"}
                onInput={(event) =>
                  void dispatch(changeFilter, page, { text: event.currentTarget.value })
                }
                onKeyDown={(event) => {
                  if (event.key !== "Enter" && event.key !== "ArrowDown") return;
                  event.preventDefault();
                  focusList();
                }}
              />
              <Show when={pageState().Filter.text === "" && wide()}>
                <Kbd class="absolute top-1/2 right-1.5 -translate-y-1/2">/</Kbd>
              </Show>
            </div>
            <Show
              when={queued()}
              fallback={
                <Show when={inbox().WorkflowNames.length > 1}>
                  <Select
                    value={workflow()}
                    onValueChange={(value) => {
                      applied();
                      void dispatch(chooseWorkflow, page, value === EVERY_WORKFLOW ? null : value);
                    }}
                  >
                    <SelectTrigger size="sm" class="w-auto" aria-label="Workflow">
                      <SelectValue>
                        {workflow() === EVERY_WORKFLOW ? "All workflows" : workflow()}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value={EVERY_WORKFLOW}>All workflows</SelectItem>
                      <For each={inbox().WorkflowNames}>
                        {(name) => (
                          <SelectItem value={name}>
                            <span class="flex items-center gap-2">
                              <WorkflowChip name={name} />
                              {name}
                            </span>
                          </SelectItem>
                        )}
                      </For>
                    </SelectPopup>
                  </Select>
                </Show>
              }
            >
              <Select
                value={pageState().Filter.kind ?? EVERY_KIND}
                onValueChange={(value) => {
                  applied();
                  void dispatch(changeFilter, page, { kind: value === EVERY_KIND ? null : value });
                }}
              >
                <SelectTrigger size="sm" class="w-auto" aria-label="Kind of question">
                  <SelectValue>
                    {(() => {
                      const { kind } = pageState().Filter;
                      return kind === null ? "All kinds" : kindLabel(kind);
                    })()}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value={EVERY_KIND}>All kinds</SelectItem>
                  <For each={inbox().KindCounts} keyed={([kind]) => kind}>
                    {(entry) => (
                      <SelectItem value={entry()[0]}>
                        <span class="flex w-full items-center gap-3">
                          <span class="min-w-0 flex-1 truncate">{kindLabel(entry()[0])}</span>
                          <span class="text-muted-foreground tabular-nums">{entry()[1]}</span>
                        </span>
                      </SelectItem>
                    )}
                  </For>
                </SelectPopup>
              </Select>
              <Select
                value={pageState().Filter.sort}
                onValueChange={(value) => {
                  applied();
                  void dispatch(changeFilter, page, {
                    sort: value === "newest" ? "newest" : "oldest",
                  });
                }}
              >
                <SelectTrigger size="sm" class="w-auto" aria-label="Order">
                  <SelectValue>
                    {pageState().Filter.sort === "oldest" ? "Oldest first" : "Newest first"}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="oldest">Oldest first</SelectItem>
                  <SelectItem value="newest">Newest first</SelectItem>
                </SelectPopup>
              </Select>
            </Show>
          </div>
          <Switch
            fallback={
              <InboxList
                rows={inbox().Queue}
                current={inbox().Current?.key ?? null}
                hidden={listHidden()}
                label={queued() ? "Questions" : "Runs"}
                attach={attachListbox}
                kindLabel={kindLabel}
                asks={(row) => askOpen(row.ask)}
                onPick={(key) => void dispatch(pickRow, page, key)}
              />
            }
          >
            <Match when={inbox().Snapshot === null}>
              <div role="status" aria-label="Loading workflow runs" class="flex-1 py-1">
                <For each={SKELETON_ROWS}>
                  {(index) => (
                    <div class="flex h-8 items-center gap-2 px-3">
                      <span class="size-3.5 rounded-full bg-muted" />
                      <span
                        class="h-2.5 rounded bg-muted"
                        style={{ width: `${40 + ((index * 17) % 45)}%` }}
                      />
                    </div>
                  )}
                </For>
              </div>
            </Match>
            <Match when={inbox().Queue.length === 0}>
              <p class="flex-1 px-3 py-8 text-center text-xs text-muted-foreground">
                {(() => {
                  if (!queued()) return "No run matches the filter.";
                  return inbox().Open.length === 0
                    ? "Nothing waits on you."
                    : "No question matches the filter.";
                })()}
              </p>
            </Match>
          </Switch>
          <footer class="flex shrink-0 items-center gap-3 border-t border-border px-3 pt-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] text-xs text-muted-foreground">
            <span class="min-w-0 flex-1 truncate tabular-nums">{listCount()}</span>
            <Show when={!queued() && inbox().Skipped > 0}>
              <Button size="xs" variant="ghost" onClick={() => void dispatch(toggleSkipped, page)}>
                {pageState().ShowSkipped ? "Hide skipped" : `Show ${inbox().Skipped} skipped`}
              </Button>
            </Show>
          </footer>
        </section>
        <section
          ref={(element) => (detailSection = element)}
          aria-label={queued() ? "The picked question" : "The picked run"}
          hidden={!wide() && !listHidden()}
          class="flex min-h-0 min-w-0 flex-1 flex-col"
        >
          <OpenRunThread value={openThread}>
            <Switch
              fallback={
                <For
                  each={[selected()].filter((row) => row !== null)}
                  keyed={(row) => row.ask?.key ?? row.key}
                >
                  {(row) => (
                    <InboxPreview
                      row={row()}
                      ask={row().ask!}
                      kindLabel={kindLabel(row().ask?.kind ?? "")}
                      closedElsewhere={
                        !askOpen(row().ask) &&
                        !answeredKeys(pageState().Answered).has(row().ask?.key ?? "")
                      }
                      armed={armedChoice()}
                      operates={operates()}
                      steps={steps()}
                      links={links()}
                      keysHere={KEY_AREAS.has(focusArea())}
                      narrow={!wide()}
                      runOpen={runLayer()}
                      pane={pane()}
                      linkedThread={linkedThread()}
                      reasonRef={(element) => (reasonInput = element)}
                      onBack={backToList}
                      onSubmit={(choice) => submit(row().ask!, choice)}
                      onOpenRun={openRun}
                    >
                      <Show when={runLayer()}>
                        {runBox(() => (
                          <RunContext
                            ask={row().ask!}
                            kindLabel={kindLabel(row().ask?.kind ?? "")}
                            runTitle={row().run?.title ?? ""}
                            onBack={closeRun}
                          />
                        ))}
                      </Show>
                      {threadPane()}
                    </InboxPreview>
                  )}
                </For>
              }
            >
              <Match when={inbox().Snapshot === null}>
                <div class="flex-1" />
              </Match>
              <Match when={inbox().NamedMissing}>
                <RunNotHere />
              </Match>
              <Match when={selected() === null}>
                <Show when={queued()} fallback={<div class="flex-1" />}>
                  <QueueClear
                    answered={pageState().Answered.length}
                    hiddenWaiting={hiddenWaiting()}
                    onShowAll={() => void dispatch(changeFilter, page, { text: "", kind: null })}
                  />
                </Show>
              </Match>
              <Match when={ask() === null}>
                <div class="relative flex min-h-0 flex-1 flex-col">
                  {runBox(() => (
                    <Show when={!wide()}>
                      <Button
                        size="compact"
                        variant="ghost"
                        class="-ms-2.5 mb-2 self-start"
                        onClick={backToList}
                      >
                        <ArrowLeft aria-hidden="true" />
                        Back to the list
                      </Button>
                    </Show>
                  ))}
                  {threadPane()}
                </div>
              </Match>
            </Switch>
          </OpenRunThread>
        </section>
      </div>
      <Show when={wide()}>
        <ShortcutLegend
          area={focusArea()}
          back={(() => {
            if (focusInPane()) return runShown() ? "run" : "question";
            return runLayer() ? "decision" : "list";
          })()}
          deciding={askOpen(ask())}
          hasLinks={linkedThread() !== null}
        />
      </Show>
    </div>
  );
}

function RunNotHere() {
  const page = useProvider(WorkflowsPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const error = () => pageState().Details[pageState().Named ?? ""]?.Error ?? null;
  return (
    <WorkflowsEmpty title="This run is not here">
      {error() ?? "This server has no run with that link."}{" "}
      <button
        type="button"
        class="cursor-pointer underline underline-offset-2 hover:text-foreground"
        onClick={() => void dispatch(leaveNamed, page)}
      >
        Back to the runs
      </button>
    </WorkflowsEmpty>
  );
}

const LIST_PADDING = 4;
const OVERSCAN = 6;

/** The rows, of which only those in view are mounted, and the picked one wherever it is. */
function InboxList(props: {
  rows: readonly WorkflowInboxRow[];
  current: string | null;
  hidden: boolean;
  label: string;
  attach: (element: HTMLDivElement) => void;
  kindLabel: (kind: string) => string;
  asks: (row: WorkflowInboxRow) => boolean;
  onPick: (key: string) => void;
}) {
  let scroller!: HTMLDivElement;
  // A row is 2rem, which the interface font size setting scales.
  const [size, setSize] = createSignal(
    { Height: 0, Row: 32 },
    { equals: (a, b) => a.Height === b.Height && a.Row === b.Row },
  );
  const [top, setTop] = createSignal(0);
  const currentIndex = createMemo(() => props.rows.findIndex((row) => row.key === props.current));
  const first = createMemo(() =>
    Math.max(0, Math.floor((top() - LIST_PADDING) / size().Row) - OVERSCAN),
  );
  const shown = createMemo(() => {
    const end = Math.min(
      props.rows.length,
      first() + Math.ceil(size().Height / size().Row) + 2 * OVERSCAN + 1,
    );
    const indexes = new Set(
      Array.from({ length: Math.max(0, end - first()) }, (_, i) => first() + i),
    );
    if (currentIndex() >= 0) indexes.add(currentIndex());
    return [...indexes]
      .sort((left, right) => left - right)
      .map((index) => ({ Index: index, Row: props.rows[index]! }));
  });
  const measure = () => {
    if (scroller.clientHeight === 0) return;
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    setSize({ Height: scroller.clientHeight, Row: Number.isFinite(rem) ? rem * 2 : 32 });
    setTop(scroller.scrollTop);
  };
  const attach = cleanupRef((element: HTMLDivElement) => {
    scroller = element;
    props.attach(element);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  });
  let scrolledTo: string | null = null;
  createEffect(
    () => ({
      Key: props.current,
      Index: currentIndex(),
      Row: size().Row,
      Ready: size().Height > 0 && !props.hidden,
    }),
    ({ Key, Index, Row, Ready }) => {
      if (!Ready || Key === scrolledTo) return;
      scrolledTo = Key;
      if (Index < 0) return;
      const start = Index * Row;
      const end = start + Row + 2 * LIST_PADDING;
      if (start < scroller.scrollTop) scroller.scrollTop = start;
      else if (end > scroller.scrollTop + scroller.clientHeight)
        scroller.scrollTop = end - scroller.clientHeight;
    },
  );
  return (
    <div
      ref={attach}
      role="listbox"
      tabindex={0}
      aria-label={props.label}
      aria-activedescendant={currentIndex() < 0 ? undefined : rowId(props.current ?? "")}
      class="group/list min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain outline-none"
      onScroll={(event) => setTop(event.currentTarget.scrollTop)}
    >
      <div
        role="presentation"
        class="relative"
        style={{ height: `${props.rows.length * size().Row + 2 * LIST_PADDING}px` }}
      >
        <For each={shown()} keyed={(entry) => entry.Row.key}>
          {(entry) => (
            <InboxRowItem
              row={entry().Row}
              index={entry().Index}
              count={props.rows.length}
              top={entry().Index * size().Row + LIST_PADDING}
              kindLabel={props.kindLabel(entry().Row.ask?.kind ?? "")}
              asks={props.asks(entry().Row)}
              current={entry().Row.key === props.current}
              onPick={() => props.onPick(entry().Row.key)}
            />
          )}
        </For>
      </div>
    </div>
  );
}

/** What a row is, its title, its run's progress, and where it stands and since when. */
function InboxRowItem(props: {
  row: WorkflowInboxRow;
  index: number;
  count: number;
  top: number;
  kindLabel: string;
  asks: boolean;
  current: boolean;
  onPick: () => void;
}) {
  const environment = useProvider(Environment);
  const page = useProvider(WorkflowsPage);
  const pageState = useEntity(page);
  const inbox = useSelect(workflowInbox, page);
  const now = useSelect(minute, environment);
  const askKey = () => props.row.ask?.key ?? "";
  const node = () => inbox().Nodes[props.row.runId];
  const answered = () =>
    pageState().Answered.find((entry) => (entry.Row.ask?.key ?? entry.Row.key) === askKey())
      ?.Choice ?? (props.row.key === inbox().ClosedElsewhere ? "Closed elsewhere" : null);
  const pending = () => pageState().Pending[askKey()] ?? null;
  const standing = () => {
    const held = node();
    if (answered() === null && pending() === null && !props.asks && held !== undefined) {
      const phase = runPhase(held, now());
      return { Text: phase.Text, Tone: TONE_TEXT[phase.Tone], Since: phase.Since };
    }
    const failed = pageState().Failures[askKey()] !== undefined;
    const waits = props.asks && pending() === null;
    return {
      Text: answered() ?? pending() ?? props.kindLabel,
      Tone: failed
        ? "text-destructive-foreground"
        : waits
          ? "text-warning-foreground"
          : "text-muted-foreground",
      Since: props.row.ask?.question.askedAt ?? props.row.run?.updatedAt ?? null,
    };
  };
  return (
    <div
      id={rowId(props.row.key)}
      role="option"
      aria-selected={props.current ? "true" : "false"}
      aria-posinset={props.index + 1}
      aria-setsize={props.count}
      class={[
        "absolute inset-x-0 flex h-8 cursor-pointer items-center gap-2 border-l-2 pr-3 pl-2.5 text-sm",
        props.current
          ? "border-l-primary bg-accent group-focus-visible/list:ring-1 group-focus-visible/list:ring-ring group-focus-visible/list:ring-inset forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-solid"
          : "border-l-transparent hover:bg-accent/50",
        answered() === null ? "" : "text-muted-foreground",
      ]}
      style={{ top: `${props.top}px` }}
      onClick={() => props.onPick()}
    >
      <Switch fallback={<ItemGlyph item={props.row.item} />}>
        <Match when={answered() !== null}>
          <Check aria-hidden="true" class="size-3.5 shrink-0 text-success" />
        </Match>
        <Match when={pending() !== null}>
          <Spinner size="sm" class="shrink-0" />
        </Match>
      </Switch>
      <span
        dir="auto"
        class={`min-w-0 flex-1 truncate ${answered() === null ? "" : "line-through"}`}
      >
        {props.row.run?.title ?? props.row.ask?.view.title ?? props.row.runId}
      </span>
      <Show when={node()}>
        {(held) => <WorkflowRunTrack node={held()} class="hidden sm:flex" />}
      </Show>
      <span dir="auto" class={`w-28 shrink-0 truncate text-xs ${standing().Tone}`}>
        {standing().Text}
      </span>
      <span class="w-16 shrink-0 text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums">
        <Show when={standing().Since}>{(since) => <RelativeLabel value={since()} />}</Show>
      </span>
    </div>
  );
}

function ItemGlyph(props: { item: WorkflowInboxRow["item"] }) {
  const GLYPH = "size-3.5 shrink-0 text-muted-foreground";
  return (
    <Switch fallback={<WorkflowIcon aria-hidden="true" class={GLYPH} />}>
      <Match when={props.item === "pr"}>
        <GitPullRequest aria-hidden="true" class={GLYPH} />
      </Match>
      <Match when={props.item === "issue"}>
        <CircleDot aria-hidden="true" class={GLYPH} />
      </Match>
    </Switch>
  );
}

function InboxPreview(props: {
  row: WorkflowInboxRow;
  ask: WorkflowInboxAsk;
  kindLabel: string;
  closedElsewhere: boolean;
  armed: WorkflowQuestionChoice | undefined;
  operates: boolean;
  steps: readonly WorkflowStep[];
  links: WorkflowInboxLinks;
  /** Focus is where the list's keys work, so the hint can offer them. */
  keysHere: boolean;
  narrow: boolean;
  runOpen: boolean;
  /** The thread shown over the question, or over its run. */
  pane: string | null;
  /** The linked thread L opens. */
  linkedThread: string | null;
  reasonRef: (element: HTMLTextAreaElement) => void;
  onBack: () => void;
  onSubmit: (choice: WorkflowQuestionChoice) => void;
  onOpenRun: (opener: HTMLElement) => void;
  /** The run and a linked thread, shown over the question. */
  children: JSX.Element;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const page = useProvider(WorkflowsPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const [reasonFocused, setReasonFocused] = createSignal(false);
  const view = () => props.ask.view;
  const reason = () => environmentState().Local.WorkflowReasons[props.ask.key] ?? "";
  const answered = () =>
    pageState().Answered.find((entry) => entry.Row.ask?.key === props.ask.key)?.Choice ?? null;
  const pending = () => pageState().Pending[props.ask.key] ?? null;
  const locked = () => pending() !== null || !props.operates;
  const needsReason = () => props.armed?.requireReason === true && reason().trim() === "";
  return (
    <div class="flex min-h-0 flex-1 flex-col">
      {/* Hidden rather than gone while the run shows, so its button can take focus back. */}
      <header
        hidden={props.runOpen}
        class="flex shrink-0 items-start gap-2 border-b border-border px-4 py-2.5"
      >
        <Show when={props.narrow}>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Back to the list"
            onClick={() => props.onBack()}
          >
            <ArrowLeft />
          </Button>
        </Show>
        <div class="min-w-0 flex-1">
          <h2 class="text-sm leading-5 font-semibold break-words">
            {props.row.run?.title ?? view().title}
          </h2>
          <p class="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span class="font-medium text-foreground/80">{props.kindLabel}</span>
            <span>{props.row.run?.workflow}</span>
            <span>
              asked <RelativeLabel value={props.ask.question.askedAt} />
            </span>
          </p>
          <Show when={props.links.inApp.length > 0 || props.links.external.length > 0}>
            <div
              role="group"
              aria-label="Linked items"
              class="mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5"
            >
              <For each={props.links.inApp}>
                {(reference) => {
                  const threadId = workflowReferenceThreadId(reference);
                  return (
                    // Hidden rather than gone while its thread shows, so it can take focus back.
                    <span
                      hidden={threadId !== null && threadId === props.pane}
                      class="flex min-w-0 items-center gap-1"
                    >
                      <WorkflowReferenceChip reference={reference} />
                      <Show
                        when={!props.narrow && threadId !== null && threadId === props.linkedThread}
                      >
                        <Kbd>L</Kbd>
                      </Show>
                    </span>
                  );
                }}
              </For>
              <WorkflowExternalLinks links={props.links.external} />
            </div>
          </Show>
        </div>
        <Button
          size="compact"
          variant="ghost"
          onClick={(event) => props.onOpenRun(event.currentTarget)}
        >
          <PanelsTopLeft aria-hidden="true" />
          Open run
          <Show when={!props.narrow}>
            <Kbd>O</Kbd>
          </Show>
        </Button>
      </header>
      <div class="relative flex min-h-0 flex-1 flex-col">
        <div class="flex min-h-0 flex-1 flex-col" inert={props.runOpen || props.pane !== null}>
          <ScrollArea class="min-h-0 flex-1">
            <div class="max-w-[72ch] px-4 py-3">
              <h3 class="text-sm font-medium">{view().title}</h3>
              <Show when={view().body}>
                {(body) => (
                  <div class="mt-1.5 text-sm">
                    <Markdown text={body()} fromUser={false} threadless />
                  </div>
                )}
              </Show>
              <Evidence steps={props.steps} />
            </div>
          </ScrollArea>
        </div>
        {props.children}
      </div>
      <div
        data-decision
        class="shrink-0 border-t border-border bg-card px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
      >
        <Switch
          fallback={
            <>
              <div class="grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
                <For each={view().choices} keyed={(choice) => choice.value}>
                  {(choice, index) => (
                    <button
                      type="button"
                      disabled={locked()}
                      aria-pressed={choice().value === props.armed?.value ? "true" : "false"}
                      class={[
                        "flex cursor-pointer flex-col items-start gap-0.5 rounded-lg border px-2.5 py-2 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset disabled:cursor-default disabled:opacity-60",
                        choice().value === props.armed?.value
                          ? "border-primary bg-primary/8 not-focus-visible:ring-1 not-focus-visible:ring-primary"
                          : "border-border hover:border-foreground/25 hover:bg-accent/50",
                      ]}
                      onClick={() => props.onSubmit(choice())}
                    >
                      <span class="flex w-full items-center gap-2 text-sm font-medium">
                        <Kbd variant="outline">{index() + 1}</Kbd>
                        <span dir="auto" class="min-w-0 flex-1 truncate">
                          {choice().value}
                        </span>
                        <Show when={choice().value === pending()}>
                          <Spinner size="sm" />
                        </Show>
                      </span>
                      <Show when={choice().description}>
                        <span dir="auto" class="line-clamp-2 text-xs text-muted-foreground">
                          {choice().description}
                        </span>
                      </Show>
                    </button>
                  )}
                </For>
              </div>
              <Textarea
                ref={(element: HTMLTextAreaElement) => props.reasonRef(element)}
                size="sm"
                rows={2}
                class="mt-2"
                value={reason()}
                disabled={locked()}
                aria-label={`Reason for ${view().title}`}
                placeholder={
                  props.narrow
                    ? "Reason. Goes with whichever answer you pick."
                    : "Reason (r). Goes with whichever answer you pick."
                }
                onFocus={() => setReasonFocused(true)}
                onBlur={() => setReasonFocused(false)}
                onInput={(event) =>
                  void dispatch(writeReason, environment, props.ask.key, event.currentTarget.value)
                }
              />
              <div class="mt-2 flex min-h-5 items-center gap-2 text-xs" aria-live="polite">
                <Switch
                  fallback={
                    <span class="text-muted-foreground">
                      {props.narrow
                        ? "Tap a choice to answer."
                        : props.keysHere
                          ? "Pick with a number, then confirm with Enter, or click a choice."
                          : "Click a choice, or press Esc and pick with a number."}
                    </span>
                  }
                >
                  <Match when={pending()}>
                    {(choice) => <span class="text-muted-foreground">Sending {choice()}…</span>}
                  </Match>
                  <Match when={pageState().Failures[props.ask.key]}>
                    {(message) => (
                      <span class="text-destructive-foreground">
                        Not answered: {message().replace(/\.$/, "")}. Nothing changed; try again.
                      </span>
                    )}
                  </Match>
                  <Match when={props.armed}>
                    {(choice) => (
                      <>
                        <span>
                          {needsReason()
                            ? `${choice().value} needs a reason. Write it, then press`
                            : `Answer ${choice().value}? Press`}
                        </span>
                        <Kbd>
                          {(() => {
                            if (!needsReason() && !reasonFocused()) return "Enter";
                            return isMacPlatform(navigator.platform) ? "⌘ Enter" : "Ctrl Enter";
                          })()}
                        </Kbd>
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => void dispatch(armChoice, page, null)}
                        >
                          Cancel
                          <Kbd>Esc</Kbd>
                        </Button>
                      </>
                    )}
                  </Match>
                  <Match when={!props.operates}>
                    <span class="text-muted-foreground">
                      You can read this question but not answer it here.
                    </span>
                  </Match>
                </Switch>
              </div>
            </>
          }
        >
          <Match when={answered()}>
            {(choice) => (
              <p class="flex items-center gap-2 text-sm">
                <Check aria-hidden="true" class="size-4 text-success" />
                Answered {choice()}. The run goes on without you.
              </p>
            )}
          </Match>
          <Match when={props.closedElsewhere}>
            <p class="text-sm text-muted-foreground">
              This question was closed somewhere else, so nothing here can answer it.
              {props.narrow ? "" : " Press J for the next one."}
            </p>
          </Match>
        </Switch>
      </div>
    </div>
  );
}

/** Above a question's run: the way back, and the question where it says more than the run's title. */
function RunContext(props: {
  ask: WorkflowInboxAsk;
  kindLabel: string;
  runTitle: string;
  onBack: () => void;
}) {
  return (
    <div class="mb-3 space-y-0.5">
      <Button size="compact" variant="ghost" class="-ms-2.5" onClick={() => props.onBack()}>
        <ArrowLeft aria-hidden="true" />
        Back to decision
        <Kbd>Esc</Kbd>
      </Button>
      <p class="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
        <span class="font-medium text-warning-foreground">{props.kindLabel}</span>
        <Show when={props.ask.view.title.trim() !== props.runTitle.trim()}>
          <span dir="auto" class="min-w-0 truncate text-foreground/80">
            {props.ask.view.title}
          </span>
        </Show>
        <span aria-hidden="true">·</span>
        <span>
          asked <RelativeLabel value={props.ask.question.askedAt} />
        </span>
      </p>
    </div>
  );
}

/** What the run did before it asked, one line per step. */
function Evidence(props: { steps: readonly WorkflowStep[] }) {
  const steps = () => props.steps.filter((step) => step.kind !== "ask");
  const said = (step: WorkflowStep) =>
    (step.said ??
      workflowResultLines(step.result)
        .map((line) => (line.label === null ? line.value : `${line.label}: ${line.value}`))
        .join(", ")) ||
    step.status;
  return (
    <Show when={steps().length > 0}>
      <section class="mt-4 border-t border-border pt-3">
        <h4 class="text-xs font-medium text-muted-foreground">What the run did</h4>
        <ul class="mt-1.5 space-y-1 text-xs">
          <For each={steps()} keyed={(step) => step.name}>
            {(step) => (
              <li class="flex min-w-0 gap-2">
                <span
                  dir="auto"
                  class={`w-24 shrink-0 truncate font-medium ${
                    step().status === "failed" ? "text-destructive-foreground" : ""
                  }`}
                >
                  {step().name}
                </span>
                <span dir="auto" class="min-w-0 flex-1 truncate text-muted-foreground">
                  {said(step())}
                </span>
              </li>
            )}
          </For>
        </ul>
      </section>
    </Show>
  );
}

function QueueClear(props: { answered: number; hiddenWaiting: number; onShowAll: () => void }) {
  return (
    <div class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
      <Check aria-hidden="true" class="size-6 text-success" />
      <p class="text-sm font-medium">
        {props.answered === 0 ? "Nothing here waits on you." : "Queue clear."}
      </p>
      <p class="text-xs text-muted-foreground">
        {props.answered === 0 ? "" : `${props.answered} answered in this session. `}
        {props.hiddenWaiting > 0
          ? `${props.hiddenWaiting} more ${props.hiddenWaiting === 1 ? "waits" : "wait"} outside this filter.`
          : ""}
      </p>
      <Show when={props.hiddenWaiting > 0}>
        <Button size="sm" variant="outline" onClick={() => props.onShowAll()}>
          Show all
        </Button>
      </Show>
    </div>
  );
}

const MOVE = { Keys: ["J", "K"], Text: "move" };
const TO_LIST = { Keys: ["Esc"], Text: "back to the list" };

/** The keys that work where focus is now, and only those. */
function ShortcutLegend(props: {
  area: IFocusArea;
  /** What Esc goes back to from where focus is. */
  back: "decision" | "run" | "question" | "list";
  /** The picked row has a question open. */
  deciding: boolean;
  hasLinks: boolean;
}) {
  const hints = createMemo(() => {
    const back = { Keys: ["Esc"], Text: `back to the ${props.back}` };
    const between = { Keys: ["Tab", "⇧ Tab"], Text: "move between controls" };
    switch (props.area) {
      case "outside":
        return [];
      case "viewer":
        return [
          { Keys: ["↑", "↓"], Text: "scroll" },
          { Keys: ["Tab"], Text: "its controls" },
          MOVE,
          back,
        ];
      case "viewer-control":
        return [MOVE, between, back];
      case "viewer-widget":
        return [between];
      case "field":
        return [TO_LIST];
      case "control":
        return [MOVE, { Keys: ["Enter"], Text: "press" }, TO_LIST];
      case "page":
        return [MOVE];
      case "list":
        return [
          MOVE,
          ...(props.deciding
            ? [
                { Keys: ["1–9"], Text: "pick a choice" },
                { Keys: ["Enter"], Text: "confirm" },
                { Keys: ["Esc"], Text: "cancel" },
              ]
            : []),
          ...(props.hasLinks ? [{ Keys: ["L"], Text: "open linked item" }] : []),
          ...(props.deciding ? [{ Keys: ["R"], Text: "reason" }] : []),
          { Keys: ["O"], Text: props.deciding ? "open run" : "read the run" },
          { Keys: ["/"], Text: "filter" },
        ];
    }
  });
  return (
    <footer
      aria-label="Keyboard shortcuts"
      class="flex min-h-8 shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-3 py-1.5 text-xs text-muted-foreground"
    >
      <For each={hints()}>
        {(hint) => (
          <span class="flex items-center gap-1">
            <For each={hint.Keys}>{(key) => <Kbd>{key}</Kbd>}</For>
            {hint.Text}
          </span>
        )}
      </For>
    </footer>
  );
}
