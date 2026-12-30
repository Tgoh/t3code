// Follows DraftHeroHeadline.tsx, DraftHeroProjectHeading.tsx and DraftProjectName.tsx in
// apps/web/src/components/chat, and ProjectPinButton.tsx, NoProjectsHero.tsx and
// ../routes/_chat.index.tsx in apps/web/src/components.
import type { JSX } from "@solidjs/web";
import { foldSearchText } from "@t3tools/shared/path";
import { textDirection } from "@t3tools/shared/textDirection";
import { useDispatch, useEntity, useProvider, useResource, useSelect } from "treflex-solid";
import { createMemo, createSignal, flush, For, onSettled, Show, untrack } from "solid-js";

import { ProjectBadge } from "./brand";
import Environment, { activeProjects, projectCommand } from "./Environment";
import { homeState, land, pickDraftProject, startWithoutProject } from "./homeDraft";
import { FolderPlus, ListTree, MessageSquareDashed, Pin, PinOff, Plus, RefreshCw } from "./icons";
import { pendingKeys } from "./Infrastructure/pendingKeys";
import type { IWireProject } from "./Infrastructure/wire";
import { isScratch } from "./moveThread";
import { useNavigation } from "./navigation";
import { projectSort } from "./Preferences";
import { orderProjects } from "./projectOrder";
import { SidebarToggle } from "./Sidebar";
import ThreadSession, { joinedGroup } from "./ThreadSession";
import { Button, InlineButton, inlineButtonVariants } from "./ui/Button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "./ui/Combobox";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/Empty";
import { PageHeader } from "./ui/PageHeader";
import { Presence } from "./ui/Presence";
import { useSidebarSheet } from "./viewport";

const ADD_PROJECT = "add-project";

const HEADING =
  "m-0 w-full text-center font-normal text-2xl text-foreground tracking-tight sm:text-3xl";

function ProjectName(props: { value: string; singleLine?: boolean }) {
  return (
    <span
      aria-label={props.value}
      dir={textDirection(props.value)}
      class={
        props.singleLine === true
          ? "block min-w-0 truncate text-left"
          : "line-clamp-2 min-w-0 whitespace-normal [overflow-wrap:anywhere]"
      }
    >
      {props.value}
    </span>
  );
}

/** The question and the project on one line where both fit, and one above the other where they don't. */
function ProjectHeading(props: { name: string; children: JSX.Element }) {
  let container!: HTMLDivElement;
  let oneLine!: HTMLSpanElement;
  const [fits, setFits] = createSignal(false);
  onSettled(() => {
    const measure = () =>
      setFits(oneLine.getBoundingClientRect().width <= container.getBoundingClientRect().width);
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    observer.observe(oneLine);
    return () => observer.disconnect();
  });
  return (
    <div
      ref={container}
      class="group/draft-hero relative w-full"
      data-inline={fits() ? "true" : "false"}
    >
      <span
        aria-hidden="true"
        class="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden"
      >
        <span
          ref={oneLine}
          class="flex w-max items-baseline gap-2 whitespace-nowrap font-normal text-3xl tracking-tight"
        >
          <span>What should we build in</span>
          <span>
            <span class="font-medium">{props.name}</span>?
          </span>
        </span>
      </span>
      <h1 class="m-0 flex w-full flex-col items-center justify-center gap-2 text-center font-normal text-2xl text-foreground tracking-tight sm:text-3xl lg:group-data-[inline=true]/draft-hero:flex-row">
        <span class="max-w-full lg:group-data-[inline=true]/draft-hero:shrink-0 [@media(max-height:28rem)]:sr-only">
          <span class="lg:group-data-[inline=true]/draft-hero:hidden">What should we build?</span>
          <span class="hidden lg:group-data-[inline=true]/draft-hero:inline">
            What should we build in
          </span>
        </span>
        <span class="flex min-w-0 max-w-full items-baseline justify-center text-base tracking-normal lg:group-data-[inline=true]/draft-hero:text-3xl lg:group-data-[inline=true]/draft-hero:tracking-tight">
          <span class="min-w-0">{props.children}</span>
          <span class="hidden shrink-0 whitespace-pre lg:group-data-[inline=true]/draft-hero:inline [@media(max-height:28rem)]:hidden!">
            ?
          </span>
        </span>
      </h1>
    </div>
  );
}

function ProjectPin(props: {
  project: IWireProject;
  shortcut: string | null;
  onToggle: () => void;
}) {
  const pinned = () => props.project.pinnedAt != null;
  const label = () => `${pinned() ? "Unpin" : "Pin"} ${props.project.title}`;
  return (
    <span
      class={[
        "group/pin ml-auto flex",
        { "opacity-0 pointer-coarse:opacity-100 in-data-highlighted:opacity-100": !pinned() },
      ]}
    >
      <Button
        size="icon-xs"
        variant="ghost-muted"
        tabindex={-1}
        aria-hidden="true"
        title={props.shortcut === null ? label() : `${label()} (${props.shortcut})`}
        onPointerDown={(event) => event.stopPropagation()}
        onMouseUp={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          props.onToggle();
        }}
      >
        <Show when={pinned()} fallback={<Pin class="size-3.5" />}>
          <Pin class="size-3.5 group-hover/pin:hidden" />
          <PinOff class="hidden size-3.5 group-hover/pin:block" />
        </Show>
      </Button>
    </span>
  );
}

function ProjectMenu(props: {
  anchor: HTMLElement;
  /** The project the new thread is in, or null outside any. */
  current: string | null;
  onPick: (projectId: string) => void;
  onClose: () => void;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const projects = useSelect(activeProjects, environment);
  const sort = useSelect(projectSort, environment);
  const dispatch = useDispatch();
  const navigation = useNavigation();
  const [query, setQuery] = createSignal("");
  const listed = createMemo(() => {
    const { Local, Replica } = environmentState();
    const ordered = orderProjects(
      projects().filter((project) => !isScratch(Replica.Config, project)),
      sort(),
      Local.Preferences.ProjectOrder,
      Object.values(Replica.Shell.Threads),
    );
    const isCurrent = (project: IWireProject) => project.id === props.current;
    return [...ordered.filter(isCurrent), ...ordered.filter((project) => !isCurrent(project))];
  });
  // A pin moves a project in the order, which would slide its row from under the pointer.
  const atOpen = untrack(() => listed().map((project) => project.id));
  const shown = createMemo(() => {
    const place = (project: IWireProject) => {
      const at = atOpen.indexOf(project.id);
      return at === -1 ? atOpen.length : at;
    };
    const search = foldSearchText(query().trim());
    return listed()
      .filter((project) => foldSearchText(project.title).includes(search))
      .sort((left, right) => place(left) - place(right));
  });
  const togglePin = (project: IWireProject) =>
    void dispatch(projectCommand, environment, project.id, {
      Kind: project.pinnedAt == null ? "pin" : "unpin",
    });
  let highlighted: string | null = null;
  const close = (run: () => void) => {
    props.onClose();
    run();
  };
  return (
    <Combobox value={props.current} onItemHighlighted={(id) => (highlighted = id)}>
      <ComboboxPopup
        anchor={props.anchor}
        align="center"
        class="w-72 overflow-hidden"
        keepsKeyboardDown
        onClose={props.onClose}
      >
        <ComboboxSearchInput
          aria-label="Search projects"
          placeholder="Search projects..."
          value={query()}
          onInput={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.isComposing) return;
            const project = shown().find(({ id }) => id === highlighted);
            if (project === undefined || navigation.command(event) !== "thread.pin") return;
            event.preventDefault();
            event.stopPropagation();
            togglePin(project);
          }}
        />
        <ComboboxEmpty>
          <Show when={query().trim() !== "" && shown().length === 0}>No matching projects.</Show>
        </ComboboxEmpty>
        <ComboboxList>
          <For each={shown()} keyed={(project) => project.id}>
            {(project) => (
              <ComboboxItem
                value={project().id}
                onClick={() => {
                  const { id } = project();
                  close(() => props.onPick(id));
                }}
              >
                <ProjectBadge project={project()} size={16} />
                <span class="min-w-0 flex-1 text-sm" data-tip={project().title} data-tip-truncated>
                  <ProjectName value={project().title} />
                </span>
                <ProjectPin
                  project={project()}
                  shortcut={navigation.shortcut("thread.pin")}
                  onToggle={() => togglePin(project())}
                />
              </ComboboxItem>
            )}
          </For>
          <Show when={query().trim() === ""}>
            <ComboboxItem
              value={ADD_PROJECT}
              onClick={() => close(() => navigation.setPalette("add-project"))}
            >
              <FolderPlus class="size-4 shrink-0" />
              <span class="min-w-0 flex-1 text-sm">Add project</span>
            </ComboboxItem>
          </Show>
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}

/** What a new thread is asked, above its message box, naming the project it starts in and changing it. */
export function NewThreadHeadline() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const projects = useSelect(activeProjects, environment);
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const group = useSelect(joinedGroup, session);
  const files = useResource(() => sessionState(), "Composer/Files");
  const dispatch = useDispatch();
  const navigation = useNavigation();
  const [trigger, setTrigger] = createSignal<HTMLElement | null>(null);
  const project = () =>
    environmentState().Replica.Shell.Projects[sessionState().NewThreadProjectId ?? ""];
  const scratch = () => isScratch(environmentState().Replica.Config, project());
  const title = () => project()?.title ?? "Choose a project";
  const label = () => (scratch() ? "No project" : title());
  const canChoose = () => projects().length > 0;
  const offersScratch = () => environmentState().Replica.Config?.scratchWorkspaceRoot != null;
  const holdsMore = () =>
    pendingKeys(sessionState().ThreadId).length > 0 || (files.value()?.Preparing.length ?? 0) > 0;
  const pick = (projectId: string) => {
    const { ThreadId } = sessionState();
    void dispatch(pickDraftProject, environment, ThreadId, projectId, holdsMore()).then(() => {
      if (environmentState().Local.SelectedThreadId !== ThreadId) navigation.focusComposer();
    });
  };
  const leaveProject = () =>
    void dispatch(startWithoutProject, environment, sessionState().ThreadId, holdsMore()).then(
      (started) => {
        if (!started) return;
        flush();
        document.querySelector<HTMLElement>("[data-draft-project-trigger]")?.focus();
      },
    );
  const picker = () => (
    <Show
      when={canChoose()}
      fallback={
        <button
          type="button"
          onClick={() => navigation.setPalette("add-project")}
          class="pointer-events-auto inline min-w-0 max-w-full cursor-pointer border-0 border-muted-foreground/35 border-b border-dotted bg-transparent p-0 [font:inherit] text-muted-foreground/60 transition-colors hover:border-muted-foreground/60 hover:text-muted-foreground/80 focus-visible:rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <ProjectName value={project()?.title ?? "Add a project"} singleLine />
        </button>
      }
    >
      <ComboboxTrigger
        class={inlineButtonVariants({
          tone: "picker",
          class: "pointer-events-auto min-w-0 max-w-full align-baseline",
        })}
        aria-label={label()}
        data-draft-project-trigger=""
        data-tip={project() === undefined || scratch() ? undefined : title()}
        data-tip-side="top"
        data-popup-open={trigger() === null ? undefined : ""}
        onOpen={(element) => setTrigger(trigger() === null ? element : null)}
      >
        <ProjectName value={label()} singleLine />
      </ComboboxTrigger>
    </Show>
  );
  return (
    <div class="mx-auto flex w-full max-w-5xl flex-col items-center">
      <Show
        when={project() !== undefined && !scratch()}
        fallback={
          <h1 class={HEADING}>
            <Show when={!scratch()} fallback="What should we work on?">
              <Show when={canChoose()} fallback="Add a project to start">
                {picker()} to start
              </Show>
            </Show>
          </h1>
        }
      >
        <ProjectHeading name={title()}>{picker()}</ProjectHeading>
      </Show>
      <Show when={offersScratch()}>
        <p class="mt-2 mb-0 flex h-6 w-full items-center justify-center text-sm">
          <Show
            when={scratch()}
            fallback={
              <Show when={project() !== undefined || canChoose()}>
                <InlineButton
                  tone="muted"
                  class="pointer-events-auto"
                  data-tip={navigation.shortcut("chat.newWithoutProject") ?? undefined}
                  data-tip-side="bottom"
                  onClick={leaveProject}
                >
                  or start without a project
                </InlineButton>
              </Show>
            }
          >
            {picker()}
          </Show>
        </p>
      </Show>
      <Show when={group().Group}>
        {(joined) => (
          <p class="mt-2 mb-0 flex max-w-full items-center justify-center gap-1.5 text-muted-foreground text-sm">
            <ListTree aria-hidden="true" class="size-4 shrink-0" />
            <span class="min-w-0 truncate">In group {joined().name}</span>
          </p>
        )}
      </Show>
      <Presence when={trigger()} keyed>
        {(anchor) => (
          <ProjectMenu
            anchor={anchor()}
            current={scratch() ? null : sessionState().NewThreadProjectId}
            onPick={pick}
            onClose={() => setTrigger(null)}
          />
        )}
      </Presence>
    </div>
  );
}

/** The main view with nothing open: a way to start where there's no project, or to try again. */
export function HomeView() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const state = useSelect(homeState, environment);
  const dispatch = useDispatch();
  const navigation = useNavigation();
  const sidebar = useSidebarSheet();
  const offersScratch = () => environmentState().Replica.Config?.scratchWorkspaceRoot != null;
  return (
    <div class="flex h-full min-h-0 flex-col">
      <Show when={sidebar.sheet() || sidebar.collapsed()}>
        <PageHeader>
          <SidebarToggle />
        </PageHeader>
      </Show>
      <Show when={state() === "noProjects"}>
        <Empty size="hero">
          <div class="w-full max-w-lg px-8 py-12">
            <EmptyHeader wide>
              <EmptyTitle>What should we work on?</EmptyTitle>
              <EmptyDescription>
                {offersScratch()
                  ? "Add a project, or start without one."
                  : "Add a project to start your first thread."}
              </EmptyDescription>
              <div class="mt-6 flex justify-center gap-2">
                <Button size="sm" onClick={() => navigation.setPalette("add-project")}>
                  <Plus class="size-4" />
                  Add project
                </Button>
                <Show when={offersScratch()}>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void dispatch(startWithoutProject, environment, null, false)}
                  >
                    <MessageSquareDashed class="size-4" />
                    Start without a project
                  </Button>
                </Show>
              </div>
            </EmptyHeader>
          </div>
        </Empty>
      </Show>
      <Show when={state() === "notStarted"}>
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Couldn’t start a new thread</EmptyTitle>
            <EmptyDescription>
              The project is still available. Try opening the draft again.
            </EmptyDescription>
            <div class="mt-5 flex justify-center">
              <Button size="sm" onClick={() => void dispatch(land, environment)}>
                <RefreshCw class="size-4" />
                Try again
              </Button>
            </div>
          </EmptyHeader>
        </Empty>
      </Show>
    </div>
  );
}
