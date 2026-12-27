import { parsePullRequestReference } from "@t3tools/client-runtime/pull-request-link-input";
import type { VcsStatusResult } from "@t3tools/contracts";
import { sanitizeNewRefName } from "@t3tools/shared/git";
import type { JSX } from "@solidjs/web";
import {
  useDispatch,
  useEntity,
  useInFlight,
  useProvider,
  useResource,
  useSelect,
} from "treflex-solid";
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js";

import {
  branchBadge,
  branchMatchesQuery,
  branchTarget,
  WORKTREE_CHANGE_BLOCKED,
} from "./branchTarget";
import { checkout } from "./checkout";
import { copyText } from "./clipboard";
import { baseLabel } from "./draftWorkspace";
import { Copy, GitBranch, RefreshCw } from "./icons";
import type { IBranchRef } from "./Infrastructure/sourceControlEffects";
import {
  chooseBase,
  chooseFromOrigin,
  draftWorkspace,
  worktreePending,
} from "./newThreadWorkspace";
import { pullRequestHost } from "./PullRequestCheckout";
import { PullRequestCheckoutDialog } from "./PullRequestCheckoutDialog";
import { SourceControlIcon } from "./sourceControlIcon";
import ThreadDetails, {
  SwitchingBranch,
  BranchList,
  createBranch,
  getDefaultBranchList,
  loadBranches,
  loadMoreBranches,
  selectBranch,
  useBranchList,
} from "./ThreadDetails";
import ThreadSession, { send } from "./ThreadSession";
import type { IAlign, ISide } from "./ui/floating";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxListVirtualized,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxStatus,
  ComboboxTrigger,
} from "./ui/Combobox";
import { MenuItem, MenuPopup } from "./ui/Menu";
import { MiddleTruncate } from "./ui/MiddleTruncate";
import { PickerRowContent } from "./ui/PickerRowContent";
import { Presence } from "./ui/Presence";
import { createScrollEnds, getVirtualizedScrollFadeClassName } from "./ui/ScrollArea";
import { Switch } from "./ui/Switch";
import { toastManager } from "./ui/toastStore";

export const BRANCH_SCROLLER =
  "min-h-0 max-h-56 scrollbar-gutter-stable overflow-x-hidden overscroll-y-contain ps-1 pe-0 py-2";

const FROM_REMOTE_TIP =
  "Uses the latest commit of the base branch’s tracked remote branch, even if its name differs. Otherwise uses the same-named branch on origin. Uses your local branch if that remote branch is missing.";

interface IBranchNameMenu {
  Name: string;
  X: number;
  Y: number;
}

/** The menu a right-click on a branch opens, in place of the browser's. */
function branchNameMenu(event: MouseEvent, name: string): IBranchNameMenu {
  event.preventDefault();
  event.stopPropagation();
  return { Name: name, X: event.clientX, Y: event.clientY };
}

function BranchNameMenu(props: { menu: IBranchNameMenu | null; onClose: () => void }) {
  const copy = (name: string) =>
    void copyText(name).then((copied) => {
      if (copied) return;
      toastManager.add({
        type: "error",
        title: "Failed to copy branch name",
        description: "The browser refused the copy.",
      });
    });
  return (
    <Presence when={props.menu} keyed>
      {(menu) => (
        <MenuPopup
          anchor={{ X: menu().X, Y: menu().Y }}
          side="bottom"
          align="start"
          sideOffset={0}
          label="Branch actions"
          onClose={props.onClose}
        >
          <MenuItem onClick={() => copy(menu().Name)}>
            <Copy />
            Copy branch name
          </MenuItem>
        </MenuPopup>
      )}
    </Presence>
  );
}

export function FromRemoteSwitch(props: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = createUniqueId();
  return (
    <label
      for={id}
      class="flex cursor-pointer items-center justify-between gap-3 border-t border-border/60 px-3 py-2 text-xs"
      data-tip={FROM_REMOTE_TIP}
    >
      <span class="flex min-w-0 items-center gap-1.5 font-medium text-muted-foreground">
        <RefreshCw aria-hidden="true" class="size-3 shrink-0" />
        <span class="truncate">Start from remote</span>
      </span>
      <Switch
        id={id}
        checked={props.checked}
        size="sm"
        aria-label="Start worktree from remote"
        onCheckedChange={props.onChange}
      />
    </label>
  );
}

interface IBranchMenuProps {
  trigger: HTMLElement;
  value: string | null;
  running: boolean;
  provider: VcsStatusResult["sourceControlProvider"];
  onCheckoutPullRequest: (reference: string) => void;
  onClose: () => void;
  /** Its width. */
  class: string;
  side?: ISide;
  align?: IAlign;
  /** Runs before the picker closes, so focus it places isn't taken back by the trigger. */
  onPick?: () => void;
}

// Follows BranchToolbarBranchSelector.tsx and BranchPicker.tsx in apps/web/src/components.
const BranchMenuBody = (props: IBranchMenuProps) => {
  const details = useProvider(ThreadDetails);
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const detailsState = useEntity(details);
  const place = useSelect(checkout, details);
  const draft = useSelect(draftWorkspace, session);
  const list = useBranchList(() => ({
    EnvironmentId: detailsState().EnvironmentId,
    Cwd: detailsState().Cwd,
  }));
  const loading = useInFlight(loadBranches, () => list.state);
  const loadingMore = useInFlight(loadMoreBranches, () => list.state);
  const [query, setQuery] = createSignal("");
  const [menu, setMenu] = createSignal<IBranchNameMenu | null>(null);
  const { ends: scrollEnds, track: trackScroll } = createScrollEnds();

  const selectsBase = () => draft()?.SelectsBase === true;
  const branches = () => list.state.Branches ?? [];
  const matching = createMemo(() =>
    branches().filter((ref) => branchMatchesQuery(ref.Name, query())),
  );
  const pullRequest = () => (place()?.IsDraft === true ? parsePullRequestReference(query()) : null);
  const newName = () => sanitizeNewRefName(query().trim());
  const offersNew = () =>
    !selectsBase() &&
    query().trim() !== "" &&
    newName() !== "" &&
    !branches().some((ref) => ref.Name === newName());
  const blocked = (ref: IBranchRef) => {
    const held = place();
    return props.running && !selectsBase() && held !== null && branchTarget(ref, held).Moves;
  };
  const choose = (ref: IBranchRef) => {
    if (selectsBase()) void dispatch(chooseBase, session, ref);
    else void dispatch(selectBranch, details, ref);
    props.onPick?.();
    props.onClose();
  };
  return (
    <>
      <Combobox value={props.value}>
        <ComboboxPopup
          anchor={props.trigger}
          class={`flex flex-col ${props.class}`}
          side={props.side ?? "bottom"}
          align={props.align ?? "start"}
          keepsKeyboardDown
          onClose={props.onClose}
        >
          <ComboboxSearchInput
            dir="ltr"
            pending={loading() || loadingMore()}
            placeholder="Search refs..."
            value={query()}
            onInput={(event) => {
              setQuery(event.currentTarget.value);
              list.load(event.currentTarget.value);
            }}
          />
          <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
            <ComboboxEmpty>
              <Show
                when={
                  matching().length === 0 &&
                  !offersNew() &&
                  pullRequest() === null &&
                  list.state.Error === null
                }
              >
                {loading() ? "Loading refs..." : "No refs found."}
              </Show>
            </ComboboxEmpty>
            <div class="relative flex min-h-0 w-full max-h-56 flex-1 flex-col overflow-hidden">
              <ComboboxListVirtualized class="flex size-full min-h-0 min-w-0 flex-col">
                <div
                  ref={trackScroll}
                  class={`${BRANCH_SCROLLER} ${getVirtualizedScrollFadeClassName(scrollEnds())}`}
                  style={{ "overflow-y": "auto" }}
                  onScroll={(event) => {
                    const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
                    if (scrollHeight - scrollTop - clientHeight < clientHeight / 2) list.loadMore();
                  }}
                >
                  <Show when={pullRequest()}>
                    {(reference) => (
                      <ComboboxItem
                        value={`__checkout_pull_request__:${reference()}`}
                        onClick={() => {
                          props.onCheckoutPullRequest(reference());
                          props.onClose();
                        }}
                      >
                        <PickerRowContent
                          class="my-1"
                          icon={
                            <SourceControlIcon
                              kind={props.provider?.kind}
                              class="size-3.5 shrink-0 text-muted-foreground"
                            />
                          }
                          title={
                            <span class="truncate font-medium">
                              Checkout {pullRequestHost(props.provider, null).Term}
                            </span>
                          }
                          description={
                            <span class="truncate text-muted-foreground text-xs">
                              {reference()}
                            </span>
                          }
                        />
                      </ComboboxItem>
                    )}
                  </Show>
                  <For each={matching()}>
                    {(ref) => (
                      <ComboboxItem
                        value={ref.Name}
                        disabled={blocked(ref)}
                        onClick={() => choose(ref)}
                        onContextMenu={(event) => setMenu(branchNameMenu(event, ref.Name))}
                      >
                        <div class="flex w-full min-w-0 items-center justify-between gap-2">
                          <span class="flex min-w-0 flex-1">
                            <MiddleTruncate value={ref.Name} />
                          </span>
                          <Show when={branchBadge(ref, place()?.ProjectRoot ?? "")}>
                            {(badge) => (
                              <span class="shrink-0 text-3xs text-muted-foreground/45">
                                {badge()}
                              </span>
                            )}
                          </Show>
                        </div>
                      </ComboboxItem>
                    )}
                  </For>
                  <Show when={offersNew()}>
                    <ComboboxItem
                      value={`__create_new_branch__:${query().trim()}`}
                      onClick={() => {
                        void dispatch(createBranch, details, query());
                        props.onPick?.();
                        props.onClose();
                      }}
                    >
                      <span class="truncate">Create new ref "{newName()}"</span>
                    </ComboboxItem>
                  </Show>
                </div>
              </ComboboxListVirtualized>
            </div>
            <Show when={selectsBase()}>
              <FromRemoteSwitch
                checked={draft()?.FromOrigin === true}
                onChange={(checked) => void dispatch(chooseFromOrigin, session, checked)}
              />
            </Show>
            <Show when={list.state.Error}>
              {(error) => <ComboboxStatus>{error()}</ComboboxStatus>}
            </Show>
            <Show when={branches().some(blocked)}>
              <ComboboxStatus>{WORKTREE_CHANGE_BLOCKED}</ComboboxStatus>
            </Show>
            <Show
              when={loadingMore()}
              fallback={
                <Show when={list.state.NextCursor !== null}>
                  <ComboboxStatus>
                    {`Showing ${branches().length} of ${list.state.Total} refs`}
                  </ComboboxStatus>
                </Show>
              }
            >
              <ComboboxStatus>Loading more refs...</ComboboxStatus>
            </Show>
          </div>
        </ComboboxPopup>
      </Combobox>
      <BranchNameMenu menu={menu()} onClose={() => setMenu(null)} />
    </>
  );
};

const BranchMenu = (props: IBranchMenuProps) => {
  const value = useProvider(BranchList, getDefaultBranchList);
  return (
    <BranchList value={value}>
      <BranchMenuBody {...props} />
    </BranchList>
  );
};

/**
 * The thread's branch and its picker, for the details card and the strip under the composer.
 * `branch` is the thread's own, which stands in for git status until status arrives.
 */
export function createBranchPicker(options: {
  branch: () => string | null;
  running: () => boolean;
}) {
  const details = useProvider(ThreadDetails);
  const detailsState = useEntity(details);
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const draft = useSelect(draftWorkspace, session);
  const pending = useSelect(worktreePending, session);
  const status = useResource(() => detailsState(), "Details/Status");
  const switching = useInFlight(SwitchingBranch, () => detailsState());
  const sending = useInFlight(send, () => sessionState());
  // A fresh object per open, so a reopen during the exit remounts the picker and reloads.
  const [open, setOpen] = createSignal<{ Trigger: HTMLElement } | null>(null);
  const [menu, setMenu] = createSignal<IBranchNameMenu | null>(null);
  const [checkingOut, setCheckingOut] = createSignal<string | null>(null);

  const git = () => status.value()?.Status ?? null;
  /** The branch a new worktree starts from shows in place of the one checked out. */
  const showsBase = () => draft()?.SelectsBase === true || pending();
  const name = () => {
    const held = git();
    return held === null || showsBase() ? options.branch() : held.refName;
  };
  const label = () => {
    const held = draft();
    if (held?.SelectsBase) return baseLabel(held, sessionState().Workspace?.BaseRef ?? null);
    const shown = name();
    // The server doesn't say which base a worktree is being made from.
    if (pending()) return shown === null ? "New branch" : `From ${shown}`;
    return shown ?? "Detached HEAD";
  };
  return {
    isRepo: () => draft()?.IsScratch !== true && (git()?.isRepo ?? options.branch() !== null),
    showsBase,
    close: () => {
      setOpen(null);
      setMenu(null);
      setCheckingOut(null);
    },
    Trigger: (props: { class: string; labelClass: string; children?: JSX.Element }) => (
      <span
        class="contents"
        onContextMenu={(event) => {
          const shown = name();
          if (shown !== null) setMenu(branchNameMenu(event, shown));
        }}
      >
        <ComboboxTrigger
          class={props.class}
          aria-label={`Branch: ${name() === null && !showsBase() ? "detached HEAD" : label()}`}
          disabled={switching() || sending()}
          onOpen={(trigger) => setOpen(open() === null ? { Trigger: trigger } : null)}
        >
          <GitBranch />
          <span class={props.labelClass}>
            <Show when={!switching()} fallback="Switching…">
              <MiddleTruncate value={label()} />
            </Show>
          </span>
          {props.children}
        </ComboboxTrigger>
      </span>
    ),
    Menus: (props: Pick<IBranchMenuProps, "class" | "side" | "align" | "onPick">) => (
      <>
        <Presence when={open()} keyed>
          {(held) => (
            <BranchMenu
              {...props}
              trigger={held().Trigger}
              value={name()}
              running={options.running()}
              provider={git()?.sourceControlProvider}
              onCheckoutPullRequest={setCheckingOut}
              onClose={() => setOpen(null)}
            />
          )}
        </Presence>
        <Presence when={checkingOut()}>
          {(reference) => (
            <PullRequestCheckoutDialog
              folder={{ EnvironmentId: detailsState().EnvironmentId, Cwd: detailsState().Cwd }}
              provider={git()?.sourceControlProvider}
              reference={reference()}
              onClose={() => setCheckingOut(null)}
            />
          )}
        </Presence>
        <BranchNameMenu menu={menu()} onClose={() => setMenu(null)} />
      </>
    ),
  };
}
