// Follows apps/web/src/components/pullRequest/ThreadPullRequestsPanel.tsx and the row parts in
// PullRequestListRow.tsx beside it.
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type {
  LinkedPullRequestSort,
  PullRequestListLine,
} from "@t3tools/client-runtime/thread-pull-requests";
import type { ThreadPullRequestLink } from "@t3tools/contracts";
import { textDirection } from "@t3tools/shared/textDirection";
import { Dynamic } from "@solidjs/web";
import { createMemo, createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { copyText } from "./clipboard";
import Environment, { threadCommand } from "./Environment";
import {
  ArrowDownUp,
  ArrowUpRight,
  Clock,
  Ellipsis,
  Eye,
  EyeOff,
  Hash,
  Layers,
  Link,
  Link2,
  ListChecks,
  Plus,
  TriangleAlert,
  Unlink2,
  UserLock,
} from "./icons";
import { minute } from "./Infrastructure/clock";
import { LinkedIssuesSection } from "./LinkedIssueRows";
import { threadIssues } from "./LinkedIssues";
import { openLinkDialog } from "./LinkPullRequestDialog";
import {
  linkedPullRequests,
  linkedReference,
  linkOf,
  openPullRequest,
  pullRequestsRead,
  pullRequestWatching,
  threadPullRequests,
} from "./LinkedPullRequests";
import { setPreferences } from "./Preferences";
import { usePullRequestLinksOpenHere } from "./pullRequestLinks";
import {
  ActorAvatar,
  changeRequestTerms,
  ChecksSignal,
  lookLabel,
  PullRequestDiffStat,
  PullRequestIcon,
  pullRequestLook,
  ReviewSignal,
} from "./pullRequestLook";
import ThreadSession, { projectId } from "./ThreadSession";
import { relativeTimeAgo } from "./timestamps";
import { Button } from "./ui/Button";
import type { IAnchor } from "./ui/floating";
import { MenuItem, MenuPopup, MenuRadioGroup, MenuRadioItem, openMenuFromKeys } from "./ui/Menu";
import { MiddleTruncate } from "./ui/MiddleTruncate";
import { Presence } from "./ui/Presence";
import { toastManager } from "./ui/toastStore";
import { hoverCard } from "./ui/Tooltip";
import { longPress } from "./viewport";

const SOURCES: Record<ThreadPullRequestLink["source"], string> = {
  manual: "Linked by you",
  created: "Created from this thread",
  agent: "Linked by the agent",
  stack: "Found in the stack",
  "stack-dismissed": "Dismissed",
};

const SORTS: { Value: LinkedPullRequestSort; Label: string; Icon: typeof Clock }[] = [
  { Value: "ready", Label: "Merge readiness", Icon: ListChecks },
  { Value: "blocked", Label: "Blocked on me", Icon: UserLock },
  { Value: "updated", Label: "Recently updated", Icon: Clock },
  { Value: "number", Label: "Number", Icon: Hash },
];

export const WATCHING_TIP =
  "Watching: the agent wakes when checks finish, someone comments, or the branch conflicts";

export const isOpenLink = ({ snapshot }: ThreadPullRequestLink) =>
  snapshot === null || snapshot.state === "open";

function stackTip(line: PullRequestListLine): string {
  const { kind, size } = line.stack!;
  return kind === "native"
    ? `${sourceControlClients.hostLabelForChangeRequestUrl(line.link.url)} stack of ${size}: merging a layer lands the ones below it.`
    : `${size} ${changeRequestTerms(line.link.url).plural} chained by base branch.`;
}

type IOpenMenu = { Link: ThreadPullRequestLink; Anchor: IAnchor; Trigger?: HTMLElement };

function Row(props: {
  line: PullRequestListLine;
  showRepository: boolean;
  now: number;
  menuOpen: boolean;
  onMenu: (menu: IOpenMenu) => void;
}) {
  const session = useProvider(ThreadSession);
  const sessionProjectId = useSelect(projectId, session);
  const opensHere = usePullRequestLinksOpenHere();
  const dispatch = useDispatch();
  const link = () => props.line.link;
  const snapshot = () => link().snapshot;
  const look = () => pullRequestLook(snapshot());
  const conflicts = () => look() === "open" && snapshot()?.mergeability === "conflicting";
  const title = () => snapshot()?.title ?? link().repository;
  const press = longPress((X, Y) => props.onMenu({ Link: link(), Anchor: { X, Y } }));
  const Origin = () => (
    <span class="flex flex-col gap-0.5">
      <span>{link().repository}</span>
      <span>{SOURCES[link().source]}</span>
      <span>linked {relativeTimeAgo(link().linkedAt, props.now)}</span>
    </span>
  );
  return (
    <li
      class="group/pr-row relative flex w-full items-center gap-2 rounded-md py-1 pr-1 text-left select-none hover:bg-accent/60 [-webkit-touch-callout:none]"
      style={{ "padding-left": `${0.5 + Math.min(props.line.depth, 3) * 1.25}rem` }}
      onPointerDown={press.onPointerDown}
      onPointerMove={press.onPointerMove}
      onPointerUp={press.onPointerUp}
      onPointerCancel={press.onPointerCancel}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        press.onPointerCancel();
        props.onMenu({ Link: link(), Anchor: { X: event.clientX, Y: event.clientY } });
      }}
    >
      <Show when={props.line.depth > 0}>
        <span aria-hidden="true" class="-ml-2 h-6 w-px shrink-0 bg-border/70" />
      </Show>
      <span
        class="relative inline-flex w-4 shrink-0"
        role="img"
        aria-label={lookLabel(look())}
        data-tip={lookLabel(look())}
      >
        <PullRequestIcon look={look()} class="size-4" />
        <Show when={conflicts()}>
          <span
            class="absolute -right-1 -bottom-1 inline-flex text-destructive"
            role="img"
            aria-label={`Conflicts with ${snapshot()?.baseBranch}`}
            data-tip={`Conflicts with ${snapshot()?.baseBranch}`}
          >
            <TriangleAlert class="size-3 fill-background [stroke-width:2.5]" />
          </span>
        </Show>
      </span>
      <a
        href={link().url}
        target="_blank"
        rel="noopener"
        class="block min-w-0 flex-1"
        onClick={(event) => {
          if (press.swallowsClick()) {
            event.preventDefault();
            return;
          }
          const project = sessionProjectId();
          if (event.metaKey || event.ctrlKey || event.shiftKey || project === null) return;
          if (!opensHere()) return;
          event.preventDefault();
          void dispatch(
            openPullRequest,
            session,
            linkedReference(project, link()),
            link().url,
            true,
          );
        }}
      >
        <span class="flex min-w-0 items-center gap-1.5">
          <span
            ref={hoverCard(Origin, {})}
            class="shrink-0 self-baseline font-mono text-xs tabular-nums text-muted-foreground"
            data-tip=""
            data-tip-variant="default"
          >
            <Show when={!props.showRepository}>
              <span class="sr-only">{link().repository} </span>
            </Show>
            #{link().number}
          </span>
          <span class="min-w-0 self-baseline truncate text-sm" dir={textDirection(title())}>
            {title()}
          </span>
          <Show when={isOpenLink(link())}>
            <span class="flex shrink-0 items-center gap-1 text-2xs empty:hidden">
              <Show when={link().watch !== undefined}>
                <span
                  class="inline-flex shrink-0"
                  role="img"
                  aria-label="Watching"
                  data-tip={WATCHING_TIP}
                >
                  <Eye class="size-3.5" />
                </span>
              </Show>
              <Show when={snapshot()?.checksState}>
                {(state) => <ChecksSignal state={state()} />}
              </Show>
              <Show when={snapshot()?.reviewDecision}>
                {(decision) => <ReviewSignal decision={decision()} />}
              </Show>
            </span>
          </Show>
          <span class="ml-auto flex shrink-0 items-center text-2xs">
            <PullRequestDiffStat
              additions={snapshot()?.additions ?? 0}
              deletions={snapshot()?.deletions ?? 0}
            />
          </span>
        </span>
        <span class="flex min-w-0 items-center gap-1.5 overflow-hidden text-2xs text-muted-foreground">
          <Show when={props.line.stack}>
            {(stack) => (
              <span
                class="inline-flex shrink-0 items-center gap-0.5 text-foreground/70"
                data-tip={stackTip(props.line)}
              >
                <Layers aria-hidden="true" class="size-3" />
                {stack().size}
              </span>
            )}
          </Show>
          <Show when={snapshot()?.author}>
            {(author) => (
              <span
                class="inline-flex shrink-0 items-center gap-1"
                data-tip={
                  author().name && author().name !== author().login
                    ? `${author().name} (@${author().login})`
                    : author().login
                }
              >
                <ActorAvatar actor={author()} />
                <span class="max-w-28 truncate">{author().login}</span>
              </span>
            )}
          </Show>
          <Show
            when={snapshot()}
            fallback={
              <span class="truncate font-mono">
                {link().host}/{link().repository}
              </span>
            }
          >
            {(held) => (
              <>
                <Show when={props.showRepository}>
                  <span class="flex min-w-0 max-w-32 font-mono" data-tip={link().repository}>
                    <MiddleTruncate
                      value={link().repository}
                      showTitle={false}
                      variant="cap-aligned"
                    />
                  </span>
                </Show>
                <span class="flex min-w-0 items-center gap-1 font-mono">
                  <MiddleTruncate value={held().headBranch} variant="cap-aligned" />
                  <span class="shrink-0 [text-box:trim-both_cap_alphabetic]">→</span>
                  <span class="flex max-w-[45%] min-w-0 shrink-0">
                    <MiddleTruncate value={held().baseBranch} variant="cap-aligned" />
                  </span>
                </span>
              </>
            )}
          </Show>
          <Show when={snapshot()?.updatedAt}>
            {(at) => (
              <span class="ml-auto shrink-0 whitespace-nowrap tabular-nums">
                {relativeTimeAgo(at(), props.now)}
              </span>
            )}
          </Show>
        </span>
      </a>
      <span
        class={`absolute right-0 bottom-0.5 flex items-center rounded-r-md bg-background pr-1 pl-5 [mask-image:linear-gradient(to_right,transparent,black_1rem)] group-hover/pr-row:pointer-events-auto group-hover/pr-row:opacity-100 has-[:focus-visible]:pointer-events-auto has-[:focus-visible]:opacity-100 ${props.menuOpen ? "" : "pointer-events-none opacity-0"}`}
      >
        <span aria-hidden="true" class="absolute inset-0 bg-accent/60" />
        <Button
          variant="ghost"
          size="icon-micro"
          class="relative"
          aria-label={`Actions for #${link().number}`}
          aria-haspopup="menu"
          aria-expanded="false"
          onClick={(event) =>
            props.onMenu({ Link: link(), Anchor: event.currentTarget as HTMLElement })
          }
          onKeyDown={(event) => {
            const trigger = event.currentTarget as HTMLElement;
            openMenuFromKeys(event, () => props.onMenu({ Link: link(), Anchor: trigger }));
          }}
        >
          <Ellipsis class="size-3.5" />
        </Button>
      </span>
    </li>
  );
}

function SortMenu() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  const sort = () => environmentState().Local.Preferences.LinkedPullRequestsSort;
  const label = () => SORTS.find((held) => held.Value === sort())?.Label;
  return (
    <>
      <Button
        variant="outline"
        size="xs"
        class="shrink-0"
        aria-label={`Sort pull requests: ${label()}`}
        aria-haspopup="menu"
        aria-expanded="false"
        onClick={(event) => setAnchor(event.currentTarget as HTMLElement)}
        onKeyDown={(event) => {
          const trigger = event.currentTarget as HTMLElement;
          openMenuFromKeys(event, () => setAnchor(trigger));
        }}
      >
        <ArrowDownUp aria-hidden="true" class="size-3.5" />
        Sort
      </Button>
      <Presence when={anchor()}>
        {(held) => (
          <MenuPopup anchor={held()} align="start" onClose={() => setAnchor(null)}>
            <MenuRadioGroup
              value={sort()}
              onValueChange={(value) => {
                void dispatch(setPreferences, environment, {
                  LinkedPullRequestsSort: value as LinkedPullRequestSort,
                });
              }}
            >
              <For each={SORTS}>
                {(option) => (
                  <MenuRadioItem value={option.Value}>
                    <span class="flex min-w-0 items-center gap-2">
                      <Dynamic component={option.Icon} />
                      {option.Label}
                    </span>
                  </MenuRadioItem>
                )}
              </For>
            </MenuRadioGroup>
          </MenuPopup>
        )}
      </Presence>
    </>
  );
}

function LinkMenu(props: { menu: IOpenMenu; onClose: () => void }) {
  const environment = useProvider(Environment);
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const watching = useSelect(pullRequestWatching, session);
  const dispatch = useDispatch();
  const link = () => props.menu.Link;
  const key = () => ({
    Host: link().host,
    Repository: link().repository,
    Number: link().number,
  });
  const watched = () => link().watch !== undefined;
  const send = (command: Parameters<typeof threadCommand>[2]) =>
    void dispatch(threadCommand, environment, sessionState().ThreadId, command);
  const copy = async () => {
    if (await copyText(link().url)) return;
    toastManager.add({
      type: "error",
      title: "Failed to copy link",
      description: "Clipboard API unavailable.",
    });
  };
  const atPoint = () => !(props.menu.Anchor instanceof Element);
  return (
    <MenuPopup
      anchor={props.menu.Anchor}
      align={atPoint() ? "start" : "end"}
      sideOffset={atPoint() ? 0 : 4}
      label={`Actions for #${link().number}`}
      onClose={() => props.onClose()}
    >
      <MenuItem onClick={() => void copy()}>
        <Link class="size-3.5" />
        Copy link
      </MenuItem>
      <MenuItem onClick={() => window.open(link().url, "_blank", "noopener")}>
        <ArrowUpRight class="size-3.5" />
        Open
      </MenuItem>
      <Show when={watching().Offered && isOpenLink(link()) && (watched() || watching().CanStart)}>
        <MenuItem
          onClick={() => send({ Kind: "watchPullRequest", ...key(), Watching: !watched() })}
        >
          <Show when={watched()} fallback={<Eye class="size-3.5" />}>
            <EyeOff class="size-3.5" />
          </Show>
          {watched() ? "Stop watching" : "Watch for changes"}
        </MenuItem>
      </Show>
      <MenuItem onClick={() => send({ Kind: "unlinkPullRequest", ...key() })}>
        <Unlink2 class="size-3.5" />
        {link().source === "stack" ? "Dismiss from thread" : "Unlink from thread"}
      </MenuItem>
    </MenuPopup>
  );
}

export function LinkedPullRequestsPanel() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const now = useSelect(minute, environment);
  const session = useProvider(ThreadSession);
  const links = useSelect(threadPullRequests, session);
  const issues = useSelect(threadIssues, session);
  const read = useSelect(pullRequestsRead, session);
  const sort = () => environmentState().Local.Preferences.LinkedPullRequestsSort;
  const listed = createMemo(() => linkedPullRequests(links(), sort(), read()));
  const [menu, setMenu] = createSignal<IOpenMenu | null>(null);
  const isOpenMenu = (line: PullRequestListLine) => {
    const held = menu();
    return held !== null && linkOf(held.Link) === linkOf(line.link);
  };
  return (
    <Show
      when={listed().Lines.length > 0 || issues().length > 0}
      fallback={
        <div class="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
          <Link2 aria-hidden="true" class="size-6 text-muted-foreground/60" />
          <p class="text-sm font-medium">No linked pull requests</p>
          <p class="max-w-60 text-xs text-muted-foreground">
            Pull requests the agent opens from this thread land here. Link one yourself from a URL
            or a number.
          </p>
          <Button size="sm" variant="outline" onClick={openLinkDialog}>
            <Plus class="size-3.5" />
            Link pull request
          </Button>
        </div>
      }
    >
      <div class="flex min-h-0 flex-1 flex-col">
        <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
          <Show
            when={issues().length > 0}
            fallback={
              <Show when={listed().Repository !== null || listed().Sortable}>
                <div
                  class={`flex min-w-0 items-center justify-end gap-2 pr-1 pl-2 ${listed().Sortable ? "pb-0.5" : "pt-0.5 pb-1"}`}
                >
                  <Show when={listed().Repository}>
                    {(repository) => (
                      <h2 class="flex min-w-0 flex-1 font-mono text-xs font-normal text-muted-foreground">
                        <MiddleTruncate value={repository()} />
                      </h2>
                    )}
                  </Show>
                  <Show when={listed().Sortable}>
                    <SortMenu />
                  </Show>
                </div>
              </Show>
            }
          >
            <LinkedIssuesSection links={issues()} />
            <Show when={listed().Lines.length > 0}>
              <div
                class={`mt-2 flex min-w-0 items-center gap-2 border-t border-border/60 pr-1 pb-1 pl-2 ${listed().Sortable ? "pt-1" : "pt-2"}`}
              >
                <h2 class="flex min-w-0 flex-1 items-baseline justify-between gap-3 text-xs font-medium text-muted-foreground">
                  <span class="shrink-0">Pull requests</span>
                  <Show when={listed().Repository}>
                    {(repository) => (
                      <span class="flex min-w-0 font-mono font-normal">
                        <MiddleTruncate value={repository()} />
                      </span>
                    )}
                  </Show>
                </h2>
                <Show when={listed().Sortable}>
                  <SortMenu />
                </Show>
              </div>
            </Show>
          </Show>
          <Show when={listed().Lines.length > 0}>
            <ul class="m-0 list-none p-0" aria-label="Linked pull requests">
              <For each={listed().Lines} keyed={(line) => linkOf(line.link)}>
                {(line) => (
                  <Row
                    line={line()}
                    showRepository={listed().Repository === null}
                    now={now()}
                    menuOpen={isOpenMenu(line())}
                    onMenu={setMenu}
                  />
                )}
              </For>
            </ul>
          </Show>
        </div>
        <footer class="flex items-center justify-between border-t border-border/60 px-2 py-1.5 text-2xs text-muted-foreground">
          <span class="flex min-w-0 flex-wrap gap-x-2">
            <Show when={listed().Lines.length > 0}>
              <span>{listed().Lines.length} linked</span>
              <span>{listed().Open} open</span>
            </Show>
            <Show when={listed().SyncedAt}>
              {(at) => <span>synced {relativeTimeAgo(at(), now())}</span>}
            </Show>
          </span>
          <Button size="xs" variant="ghost" onClick={openLinkDialog}>
            <Plus class="size-3.5" />
            Link pull request
          </Button>
        </footer>
        <Presence when={menu()} keyed>
          {(held) => <LinkMenu menu={held()} onClose={() => setMenu(null)} />}
        </Presence>
      </div>
    </Show>
  );
}
