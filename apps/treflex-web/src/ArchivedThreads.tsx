// Follows apps/web/src/components/settings/ArchivedThreadsPanel.tsx.
import {
  foldSearchQuery,
  projectSearchPathTerm,
  scoreThreadSearch,
} from "@t3tools/shared/paletteSearch";
import { foldSearchText } from "@t3tools/shared/path";
import { textDirection } from "@t3tools/shared/textDirection";
import { createMemo, createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import ArchivePage, { type IArchivePage, loadArchived } from "./ArchivePage";
import { ProjectBadge } from "./brand";
import { contextMenuPoint } from "./contextMenuKey";
import Environment, { archivedThreadCommand } from "./Environment";
import { Archive, ArchiveX, CheckCheck, Search, Trash2, X } from "./icons";
import { minute } from "./Infrastructure/clock";
import type { IWireArchivedShell } from "./Infrastructure/settings";
import type { IWireProject, IWireThreadShell } from "./Infrastructure/wire";
import { PageEmptyState, PageEmptyTile, PageEmptyTiles } from "./PageEmptyState";
import { confirmThreadDelete } from "./Settings";
import { ARCHIVED_THREADS_ID } from "./settingsPages";
import { SettingsRowFrame, SettingsSection } from "./SettingsView";
import { ThreadConfirmDialog } from "./ThreadCard";
import { threadSubject } from "./threadSearch";
import { relativeTimeAgo } from "./timestamps";
import { Button } from "./ui/Button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/InputGroup";
import { MenuItem, MenuPopup } from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { Spinner } from "./ui/Spinner";
import { longPress } from "./viewport";

type IArchivedThread = IWireArchivedShell["threads"][number];
type IArchiveAction = "unarchive" | "delete";

export interface IArchivedGroup {
  ProjectId: string;
  Project: IWireProject | undefined;
  Threads: IArchivedThread[];
}

const groupTitle = (group: IArchivedGroup) => group.Project?.title ?? "Unknown project";

/** The archive by project, newest first. */
export function archivedGroups(
  archived: IWireArchivedShell,
  projects: Readonly<Record<string, IWireProject>>,
): IArchivedGroup[] {
  const byProject = new Map<string, IArchivedThread[]>();
  for (const thread of archived.threads) {
    const held = byProject.get(thread.projectId);
    if (held === undefined) byProject.set(thread.projectId, [thread]);
    else held.push(thread);
  }
  const stamp = (thread: IArchivedThread) => thread.archivedAt ?? thread.createdAt;
  return [...byProject].map(([projectId, threads]) => ({
    ProjectId: projectId,
    Project: (archived.projects.find((project) => project.id === projectId) ??
      projects[projectId]) as IWireProject | undefined,
    Threads: threads.toSorted(
      (left, right) => stamp(right).localeCompare(stamp(left)) || right.id.localeCompare(left.id),
    ),
  }));
}

/** The threads a search leaves, in archive order: a project's name or path keeps all of its own. */
export function searchArchive(
  groups: readonly IArchivedGroup[],
  search: string,
  environmentId: string,
): readonly IArchivedGroup[] {
  const text = foldSearchText(search.trim());
  if (text === "") return groups;
  const query = foldSearchQuery(search);
  const matches = (held: string) => foldSearchText(held).includes(text);
  const threadsOf = (group: IArchivedGroup) => {
    if (matches(groupTitle(group))) return group.Threads;
    if (group.Project && matches(projectSearchPathTerm(group.Project.workspaceRoot)))
      return group.Threads;
    if (query.length === 0) return [];
    const scored = (typos: boolean) =>
      group.Threads.flatMap((thread) => {
        const subject = threadSubject(
          thread as unknown as IWireThreadShell,
          environmentId,
          groupTitle(group),
        );
        const match = scoreThreadSearch(query, subject, 0, { typos, picks: false });
        return match === null ? [] : [{ thread, strong: match.strong }];
      });
    const exact = scored(false);
    const found = exact.some(({ strong }) => strong) ? exact : scored(true);
    return found.map(({ thread }) => thread);
  };
  return groups.flatMap((group) => {
    const Threads = threadsOf(group);
    return Threads.length === 0 ? [] : [{ ...group, Threads }];
  });
}

export function ArchivedThreads(props: { state: IArchivePage }) {
  return (
    <ArchivePage value={props.state}>
      <ArchivedThreadsBody />
    </ArchivePage>
  );
}

interface IOpenMenu {
  Thread: IArchivedThread;
  Anchor: { X: number; Y: number };
}

function ArchivedThreadsBody() {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const confirmsDelete = useSelect(confirmThreadDelete, environment);
  const page = useProvider(ArchivePage);
  const pageState = useEntity(page);
  const loading = useInFlight(loadArchived, () => pageState());
  const [search, setSearch] = createSignal("");
  const [pending, setPending] = createSignal<ReadonlySet<string>>(new Set());
  const [menu, setMenu] = createSignal<IOpenMenu | null>(null);
  const [deleting, setDeleting] = createSignal<IArchivedThread | null>(null);
  let searchBox: HTMLInputElement | undefined;
  const groups = createMemo(() => {
    const archived = pageState().Archived;
    return archived && archivedGroups(archived, environmentState().Replica.Shell.Projects);
  });
  const shown = createMemo(() =>
    searchArchive(groups() ?? [], search(), environmentState().EnvironmentId),
  );
  const run = async (thread: IArchivedThread, action: IArchiveAction) => {
    if (pending().has(thread.id)) return;
    setPending((held) => new Set(held).add(thread.id));
    await dispatch(archivedThreadCommand, environment, thread.id, action);
    setPending((held) => new Set([...held].filter((id) => id !== thread.id)));
  };
  const act = (thread: IArchivedThread, action: IArchiveAction) => {
    if (action === "delete" && confirmsDelete()) setDeleting(thread);
    else void run(thread, action);
  };
  const clearSearch = () => {
    setSearch("");
    searchBox?.focus();
  };
  return (
    <Show when={groups()} fallback={<NotLoaded failed={pageState().Failed && !loading()} />}>
      {(held) => (
        <Show when={held().length > 0} fallback={<NoneArchived />}>
          <div data-setting-id={ARCHIVED_THREADS_ID}>
            <InputGroup
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                if (event.isComposing || event.keyCode === 229) return event.stopPropagation();
                if (search() === "" && !event.repeat) return;
                event.preventDefault();
                event.stopPropagation();
                clearSearch();
              }}
            >
              <InputGroupAddon>
                <Search aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                ref={(element) => {
                  searchBox = element;
                }}
                type="text"
                role="searchbox"
                enterkeyhint="search"
                spellcheck="false"
                autocomplete="off"
                aria-label="Search archived threads"
                placeholder="Search archived threads"
                value={search()}
                onInput={(event) => setSearch(event.currentTarget.value)}
              />
              <Show when={search() !== ""}>
                <InputGroupAddon align="inline-end">
                  <Button
                    size="icon-micro"
                    variant="ghost-muted"
                    aria-label="Clear search"
                    onClick={clearSearch}
                  >
                    <X class="size-3" />
                  </Button>
                </InputGroupAddon>
              </Show>
            </InputGroup>
          </div>
          <Show when={shown().length === 0}>
            <div role="status">
              <PageEmptyState
                icon={<Search />}
                title="No matching archived threads"
                description="Try another title or project."
                class="py-12"
              />
            </div>
          </Show>
          <For each={shown()} keyed={(group) => group.ProjectId}>
            {(group) => (
              <SettingsSection
                title={groupTitle(group())}
                icon={<ProjectBadge project={group().Project} />}
              >
                <For each={group().Threads} keyed={(thread) => thread.id}>
                  {(thread) => (
                    <ArchivedRow
                      thread={thread()}
                      pending={pending().has(thread().id)}
                      onAction={(action) => act(thread(), action)}
                      onMenu={(Anchor) => {
                        if (!pending().has(thread().id)) setMenu({ Thread: thread(), Anchor });
                      }}
                    />
                  )}
                </For>
              </SettingsSection>
            )}
          </For>
          <Presence when={menu()} keyed>
            {(open) => (
              <MenuPopup anchor={open().Anchor} onClose={() => setMenu(null)}>
                <MenuItem onClick={() => act(open().Thread, "unarchive")}>
                  <ArchiveX />
                  Unarchive
                </MenuItem>
                <MenuItem variant="destructive" onClick={() => act(open().Thread, "delete")}>
                  <Trash2 />
                  Delete
                </MenuItem>
              </MenuPopup>
            )}
          </Presence>
          <Presence when={deleting()} keyed>
            {(open) => {
              const thread = open();
              return (
                <ThreadConfirmDialog
                  kind="delete"
                  title={thread.title}
                  onConfirm={() => void run(thread, "delete")}
                  onClose={() => setDeleting(null)}
                />
              );
            }}
          </Presence>
        </Show>
      )}
    </Show>
  );
}

function ArchivedRow(props: {
  thread: IArchivedThread;
  pending: boolean;
  onAction: (action: IArchiveAction) => void;
  onMenu: (anchor: { X: number; Y: number }) => void;
}) {
  const environment = useProvider(Environment);
  const now = useSelect(minute, environment);
  const press = longPress((X, Y) => props.onMenu({ X, Y }));
  const archivedAt = () => props.thread.archivedAt ?? props.thread.createdAt;
  return (
    <div
      class="[contain-intrinsic-block-size:auto_4.25rem] [content-visibility:auto] pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]"
      onPointerDown={press.onPointerDown}
      onPointerMove={press.onPointerMove}
      onPointerUp={press.onPointerUp}
      onPointerCancel={press.onPointerCancel}
      onContextMenu={(event) => {
        event.preventDefault();
        press.onPointerCancel();
        props.onMenu(contextMenuPoint(event, event.currentTarget));
      }}
    >
      <SettingsRowFrame
        title={<span dir={textDirection(props.thread.title)}>{props.thread.title}</span>}
        description={`Archived ${relativeTimeAgo(archivedAt(), now())} · Created ${relativeTimeAgo(props.thread.createdAt, now())}`}
        control={
          <span class="inline-flex shrink-0 gap-2">
            <Button
              variant="outline"
              size="icon-sm"
              aria-label={`Unarchive ${props.thread.title}`}
              data-tip="Unarchive"
              disabled={props.pending}
              onClick={() => {
                if (!press.swallowsClick()) props.onAction("unarchive");
              }}
            >
              <ArchiveX class="size-3.5" />
            </Button>
            <Button
              variant="destructive-outline"
              size="icon-sm"
              aria-label={`Delete ${props.thread.title}`}
              data-tip="Delete"
              disabled={props.pending}
              onClick={() => {
                if (!press.swallowsClick()) props.onAction("delete");
              }}
            >
              <Trash2 class="size-3.5" />
            </Button>
          </span>
        }
      />
    </div>
  );
}

function NotLoaded(props: { failed: boolean }) {
  return (
    <SettingsSection title="Archived threads">
      <Show
        when={props.failed}
        fallback={
          <SettingsRowFrame
            title={
              <span class="inline-flex items-center gap-2">
                <Spinner size="sm" tone="muted" />
                Loading archived threads
              </span>
            }
            description="Checking connected environments."
          />
        }
      >
        <SettingsRowFrame
          settingId={ARCHIVED_THREADS_ID}
          title={
            <span class="inline-flex items-center gap-2">
              <Archive class="size-3.5 text-muted-foreground" />
              Could not load archived threads
            </span>
          }
          description="Failed to load archived threads."
        />
      </Show>
    </SettingsSection>
  );
}

function NoneArchived() {
  return (
    <div class="flex min-h-[60dvh] flex-col justify-center" data-setting-id={ARCHIVED_THREADS_ID}>
      <PageEmptyState
        icon={<Archive />}
        title="No archived threads"
        description="Threads you archive stay here and can be restored at any time."
      >
        <PageEmptyTiles class="max-w-105">
          <PageEmptyTile
            icon={<Archive />}
            title="Archive a thread"
            description="From its menu in the sidebar."
          />
          <PageEmptyTile
            icon={<CheckCheck />}
            title="Settled threads"
            description="Cleared from Settled."
          />
        </PageEmptyTiles>
      </PageEmptyState>
    </div>
  );
}
