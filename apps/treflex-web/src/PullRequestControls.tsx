// Follows PullRequestDetailActions.tsx, PullRequestActionsMenu.tsx, PullRequestBaseBranch.tsx and
// PullRequestDetailPanel.tsx in apps/web/src/components/pullRequest.
import {
  allowedPullRequestMergeMethods,
  allowedPullRequestUpdateMethods,
} from "@t3tools/client-runtime/pull-request-actions";
import { canEditPullRequestMaintainerEdits } from "@t3tools/client-runtime/pull-request-editing";
import { singlePullRequestMergeAllowed } from "@t3tools/client-runtime/pull-request-stack";
import {
  AuthSourceControlWriteScope,
  type PullRequestAction,
  type PullRequestDetail,
  type PullRequestMergeMethod,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { Dynamic } from "@solidjs/web";
import { type Component, createMemo, For, Match, Show, Switch } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useResource } from "treflex-solid";

import Environment from "./Environment";
import {
  Check,
  GitMerge,
  GitPullRequestArrow,
  GitPullRequestClosed,
  GitPullRequestDraft,
  MessageSquare,
  Play,
  RotateCcw,
  Trash2,
  TriangleAlert,
} from "./icons";
import { setPreferences } from "./Preferences";
import { type IPullRequestPanel, loadStack } from "./PullRequest";
import {
  actOnPullRequest,
  allowMaintainerEdits,
  approvePullRequest,
  loadNewCommits,
  pickMergeMethod,
  shownHead,
} from "./PullRequestActions";
import { checksState } from "./pullRequestChecks";
import {
  changeRequestTerms,
  lookLabel,
  lookTone,
  PullRequestGlyph,
  pullRequestLook,
} from "./pullRequestLook";
import { usePullRequestWork } from "./PullRequestParts";
import {
  actionsOf,
  armedLabel,
  AUTO_MERGE_METHODS,
  type IActing,
  MERGE_METHODS,
  mergeMethodOf,
  primaryControl,
  projectMergeMethod,
  viewerReview,
} from "./pullRequestRules";
import { PullRequestStackMenu } from "./PullRequestStackMenu";
import { openComposer } from "./PullRequestWriting";
import { rowConnection } from "./Shell";
import { Alert, AlertAction, AlertDescription } from "./ui/Alert";
import { Badge } from "./ui/Badge";
import { Button, type ButtonVariant } from "./ui/Button";
import { useInlineConfirm } from "./ui/inlineConfirm";
import {
  MenuCheckboxItem,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
} from "./ui/Menu";

type IIcon = Component<{ class?: string; "aria-hidden"?: "true" }>;

export type IStanding = ReturnType<typeof usePullRequestStanding>;

/** What the viewer can do with a pull request, and how to do it. */
export function usePullRequestStanding(props: {
  panel: IPullRequestPanel;
  detail: PullRequestDetail;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const shell = useResource(() => environmentState().Replica.Shell, "Shell/Stream");
  const connected = () => rowConnection(shell.status()) === "connected";
  const allowed = () => sessionGrantsScope(environmentState().Session, AuthSourceControlWriteScope);
  const can = (action: PullRequestAction) => actionsOf(props.detail, allowed())(action);
  const methods = createMemo(() => allowedPullRequestMergeMethods(props.detail));
  const method = createMemo(() =>
    mergeMethodOf(
      methods(),
      props.panel.MergeMethod,
      projectMergeMethod(environmentState().Replica.Config, props.panel.Reference.ProjectId),
      environmentState().Local.Preferences.MergeMethod,
    ),
  );
  const stacks = () =>
    environmentState().Replica.Config?.environment?.capabilities.threadPullRequests === true &&
    props.detail.capabilities.stacks === true &&
    props.detail.capabilities.stackActions === true;
  const mergesInStack = () => stacks() && props.panel.Stack !== null;
  const mergesAlone = () =>
    singlePullRequestMergeAllowed({
      supportsStackActions: stacks(),
      hasStack: props.panel.Stack !== null,
      isFresh: props.panel.StackRead === "read",
    });
  const primary = createMemo(() =>
    primaryControl(props.detail, checksState(props.detail.checks), can, mergesInStack()),
  );
  const act = (acting: IActing) => void dispatch(actOnPullRequest, props.panel.$Id, acting);
  return {
    connected,
    allowed,
    can,
    methods,
    method,
    primary,
    act,
    acting: (): PullRequestAction | null => {
      const { Acting, Posting } = props.panel;
      return Acting?.Action ?? (Posting === "comment" ? null : Posting);
    },
    armed: () => props.detail.state === "open" && props.detail.autoMergeEnabled === true,
    /** Its base is another branch than the default one. */
    stacked: () => {
      const { DefaultBranch } = props.panel;
      return DefaultBranch !== null && DefaultBranch !== props.detail.baseBranch;
    },
    /** The server and host can act on a whole stack. */
    stacks,
    mergesInStack,
    mergesAlone,
    /** Why a lone merge has to wait, or null when it doesn't. */
    blocked: () => {
      if (mergesAlone()) return null;
      return props.panel.StackRead === "failed"
        ? "Couldn't check stack membership"
        : "Checking stack membership…";
    },
    stackFailed: () => stacks() && props.panel.Stack === null && props.panel.StackRead === "failed",
    pick: (picked: PullRequestMergeMethod) => {
      void dispatch(pickMergeMethod, props.panel.$Id, picked);
      void dispatch(setPreferences, environment, { MergeMethod: picked });
    },
  };
}

const NARROW_HIDES = "@max-[30rem]/pr-header:hidden";

/** A button that asks before it acts. */
function ConfirmButton(props: {
  icon: IIcon;
  text: string;
  /** Its full name, where the text is shortened or hidden. */
  name?: string;
  question: string;
  /** What it says while the host hasn't answered, or null. */
  running: string | null;
  disabled: boolean;
  /** Why it can't be pressed yet, or null. */
  blocked?: string | null;
  note?: string | null;
  variant: ButtonVariant;
  class?: string;
  /** The text's class while it isn't asking or running, and while it is. */
  textClass?: (busy: boolean) => string;
  onConfirm: () => void;
}) {
  const confirm = useInlineConfirm();
  const blocked = () => props.blocked ?? null;
  const said = (idle: string) => props.running ?? (confirm.armed() ? props.question : idle);
  const name = () => said(props.name ?? props.text);
  const tip = () => {
    if (blocked() !== null) return blocked()!;
    return props.note ? `${name()}\n${props.note}` : name();
  };
  return (
    <span class={`inline-flex shrink-0 ${props.class ?? ""}`} data-tip={tip()}>
      <Button
        size="xs"
        variant={props.variant}
        disabled={props.disabled}
        aria-disabled={blocked() === null ? undefined : "true"}
        aria-description={blocked() ?? props.note ?? undefined}
        aria-label={name()}
        onBlur={confirm.disarm}
        onClick={(event) => {
          if (blocked() === null) confirm.press(event, () => props.onConfirm());
        }}
      >
        <Dynamic
          component={confirm.armed() ? Check : props.icon}
          aria-hidden="true"
          class="size-3.5"
        />
        <span class={`grid ${props.textClass?.(confirm.armed() || props.running !== null) ?? ""}`}>
          <span aria-hidden="true" class="invisible col-start-1 row-start-1">
            {props.text}
          </span>
          <span class="col-start-1 row-start-1">{said(props.text)}</span>
        </span>
      </Button>
    </span>
  );
}

export const APPROVAL_NOTE =
  "Without write access, your approval is visible but doesn't count toward required reviews.";

function ApproveButton(props: {
  panel: IPullRequestPanel;
  detail: PullRequestDetail;
  standing: IStanding;
}) {
  const dispatch = useDispatch();
  const review = createMemo(() =>
    props.standing.allowed() ? viewerReview(props.detail, props.panel.Activity) : null,
  );
  const started = () =>
    props.panel.Written.Lines.length > 0 || props.panel.Written.Review.trim() !== "";
  const advisory = () => props.detail.viewerPermissions.approvalAdvisory === true;
  const emphasized = () =>
    !advisory() &&
    !props.standing.mergesInStack() &&
    props.standing.primary() !== "merge" &&
    props.standing.primary() !== "enable-auto-merge";
  const variant = () => (emphasized() ? "default" : "outline");
  return (
    <Show
      when={started() ? null : review()}
      fallback={
        <Show when={review()}>
          <span class="inline-flex shrink-0" data-tip="Finish review">
            <Button
              size="xs"
              variant={variant()}
              aria-label="Finish review"
              onClick={() => void dispatch(openComposer, props.panel.$Id, "review")}
            >
              <MessageSquare aria-hidden="true" class="size-3.5" />
              <span class={NARROW_HIDES}>Finish review</span>
            </Button>
          </span>
        </Show>
      }
    >
      {(held) => (
        <Show
          when={held() === "approve" && !props.panel.Approved}
          fallback={
            <Badge
              size="control"
              variant="outline"
              role="img"
              aria-label="You approved"
              data-tip={advisory() ? `You approved\n${APPROVAL_NOTE}` : "You approved"}
            >
              <Check aria-hidden="true" class="size-3.5" />
              <span class={NARROW_HIDES}>You approved</span>
            </Badge>
          }
        >
          <ConfirmButton
            icon={Check}
            text="Approve"
            question="Confirm approve?"
            running={props.panel.Approving ? "Approving..." : null}
            disabled={props.panel.Approving}
            note={advisory() ? APPROVAL_NOTE : null}
            variant={variant()}
            textClass={(busy) => (busy ? "" : NARROW_HIDES)}
            onConfirm={() => void dispatch(approvePullRequest, props.panel.$Id)}
          />
        </Show>
      )}
    </Show>
  );
}

const ArmedBadge = (props: { detail: PullRequestDetail }) => {
  const label = () => armedLabel(props.detail);
  return (
    <Badge
      size="control"
      variant="info"
      role="img"
      aria-label={label()}
      data-tip={`${label()}: the host will merge this on its own once its requirements are met`}
    >
      <GitMerge aria-hidden="true" class="size-3.5" />
      <span class={NARROW_HIDES}>{label()}</span>
    </Badge>
  );
};

/** What the header offers first: approving, and the step the pull request is waiting for. */
export function PullRequestHeaderActions(props: {
  panel: IPullRequestPanel;
  detail: PullRequestDetail;
  standing: IStanding;
}) {
  const dispatch = useDispatch();
  const work = usePullRequestWork(
    () => props.panel,
    () => props.detail,
  );
  const resolveText = () => (work.running() === "conflicts" ? "Preparing..." : "Resolve conflicts");
  const primary = () => props.standing.primary();
  const acting = () => props.standing.acting();
  const look = () => pullRequestLook(props.detail);
  return (
    <>
      <Show when={props.standing.stackFailed()}>
        <Button size="xs" variant="ghost" onClick={() => void dispatch(loadStack, props.panel.$Id)}>
          Retry stack lookup
        </Button>
      </Show>
      <Show when={props.panel.Stack}>
        {(stack) => (
          <PullRequestStackMenu
            panel={props.panel}
            detail={props.detail}
            stack={stack()}
            standing={props.standing}
          />
        )}
      </Show>
      <ApproveButton panel={props.panel} detail={props.detail} standing={props.standing} />
      <Show when={props.standing.armed()}>
        <ArmedBadge detail={props.detail} />
      </Show>
      <Switch>
        <Match when={primary() === "resolve"}>
          <span class="inline-flex shrink-0" data-tip={resolveText()}>
            <Button
              size="xs"
              variant="destructive-outline"
              aria-label={resolveText()}
              disabled={work.running() !== null || !work.canFix()}
              onClick={() => work.resolveConflicts()}
            >
              <TriangleAlert aria-hidden="true" class="size-3.5" />
              <span class={NARROW_HIDES}>{resolveText()}</span>
            </Button>
          </span>
        </Match>
        <Match when={primary() === "ready"}>
          <span class="inline-flex shrink-0" data-tip="Ready for review">
            <Button
              size="xs"
              variant="default"
              aria-label="Ready for review"
              disabled={acting() !== null}
              onClick={() => props.standing.act({ Action: "ready" })}
            >
              <GitPullRequestArrow aria-hidden="true" class="size-3.5" />
              <span class={NARROW_HIDES}>Ready for review</span>
            </Button>
          </span>
        </Match>
        <Match when={primary() === "enable-auto-merge"}>
          <ConfirmButton
            icon={GitMerge}
            text="Auto-merge"
            name={AUTO_MERGE_METHODS[props.standing.method()]}
            question="Confirm auto-merge?"
            running={acting() === "enable-auto-merge" ? "Enabling..." : null}
            disabled={acting() !== null}
            blocked={props.standing.blocked()}
            variant="default"
            textClass={() => NARROW_HIDES}
            onConfirm={() =>
              props.standing.act({
                Action: "enable-auto-merge",
                MergeMethod: props.standing.method(),
              })
            }
          />
        </Match>
        <Match when={primary() === "merge"}>
          <ConfirmButton
            icon={GitMerge}
            text={MERGE_METHODS[props.standing.method()]}
            question="Confirm merge?"
            running={acting() === "merge" ? "Merging..." : null}
            disabled={acting() !== null}
            blocked={props.standing.blocked()}
            variant="default"
            textClass={() => NARROW_HIDES}
            onConfirm={() =>
              props.standing.act({ Action: "merge", MergeMethod: props.standing.method() })
            }
          />
        </Match>
        <Match when={primary() === "merged" || primary() === "closed"}>
          <Badge size="control" variant="outline">
            <span class={`flex items-center gap-1 ${lookTone(look())}`}>
              <PullRequestGlyph look={look()} class="size-3.5" />
              {lookLabel(look())}
            </span>
          </Badge>
        </Match>
      </Switch>
    </>
  );
}

export const ApproveWorkflowsButton = (props: { standing: IStanding }) => (
  <ConfirmButton
    class="ml-auto"
    icon={Play}
    text="Approve workflows to run"
    question="Confirm approve?"
    running={props.standing.acting() === "approve-workflows" ? "Approving..." : null}
    disabled={props.standing.acting() !== null}
    variant="warning-outline"
    onConfirm={() => props.standing.act({ Action: "approve-workflows" })}
  />
);

/** Says a merge or review leaves out commits pushed since the pull request was first shown. */
export function NewCommitsNotice(props: { panel: IPullRequestPanel; detail: PullRequestDetail }) {
  const dispatch = useDispatch();
  const loading = useInFlight(loadNewCommits, () => props.panel);
  const behind = () => {
    const head = shownHead(props.panel);
    return props.detail.state === "open" && head !== null && head !== props.detail.headSha
      ? head
      : null;
  };
  return (
    <Show when={behind()}>
      {(head) => (
        <div class="col-span-2 px-4 pb-2">
          <Alert variant="warning">
            <TriangleAlert />
            <AlertDescription>
              {`New commits were pushed. A merge or review still applies to ${head().slice(0, 7)}.`}
            </AlertDescription>
            <AlertAction>
              <Button
                size="xs"
                variant="outline"
                disabled={loading()}
                onClick={() => void dispatch(loadNewCommits, props.panel.$Id)}
              >
                Load new commits
              </Button>
            </AlertAction>
          </Alert>
        </div>
      )}
    </Show>
  );
}

/** Brings the base branch's commits in, where the host can. */
export const UpdateBranchButtons = (props: { detail: PullRequestDetail; standing: IStanding }) => (
  <Show when={props.standing.can("update-branch")}>
    <span class="mt-2 flex flex-wrap items-center gap-1.5">
      <For each={allowedPullRequestUpdateMethods(props.detail)}>
        {(method) => (
          <Button
            size="xs"
            variant="outline"
            disabled={props.standing.acting() !== null}
            onClick={() => props.standing.act({ Action: "update-branch", UpdateMethod: method })}
          >
            <GitMerge aria-hidden="true" class="size-3" />
            {method === "rebase" ? "Update with rebase" : "Update branch"}
          </Button>
        )}
      </For>
    </span>
  </Show>
);

/** A menu row that asks before it acts, and keeps the menu open while it does. */
function ConfirmItem(props: {
  icon: IIcon;
  text: string;
  question: string;
  disabled: boolean;
  /** Which looks destructive: the row, only its question, or neither. */
  destructive?: "always" | "asking";
  onConfirm: () => void;
}) {
  const confirm = useInlineConfirm();
  const text = () => (confirm.armed() ? props.question : props.text);
  const destructive = () =>
    props.destructive === "always" || (props.destructive === "asking" && confirm.armed());
  let confirmed = false;
  const closes = () => confirmed;
  return (
    <MenuItem
      closeOnClick={closes()}
      aria-label={text()}
      variant={destructive() ? "destructive" : "default"}
      disabled={props.disabled}
      onBlur={confirm.disarm}
      onClick={(event) =>
        confirm.press(event, () => {
          confirmed = true;
          props.onConfirm();
        })
      }
    >
      <Dynamic component={props.icon} class="size-3.5" />
      {text()}
    </MenuItem>
  );
}

function MaintainerEditsItem(props: {
  panel: IPullRequestPanel;
  detail: PullRequestDetail;
  standing: IStanding;
}) {
  const dispatch = useDispatch();
  const saving = () => props.panel.MaintainerEdits?.Saving === true;
  return (
    <MenuCheckboxItem
      variant="icon"
      checked={(props.panel.MaintainerEdits?.Value ?? props.detail.maintainerCanModify) === true}
      disabled={saving() || !props.standing.allowed() || !props.standing.connected()}
      closeOnClick={false}
      aria-label="Allow edits from maintainers"
      onCheckedChange={(allow) => void dispatch(allowMaintainerEdits, props.panel.$Id, allow)}
    >
      <span class="flex max-w-xs flex-col gap-0.5">
        <span>Allow edits from maintainers</span>
        <span class="text-xs text-muted-foreground">
          Maintainers can push to this branch. If your fork has workflows, this can also give access
          to its secrets.
        </span>
        <Show when={saving()}>
          <span role="status" class="text-xs text-muted-foreground">
            Saving…
          </span>
        </Show>
      </span>
    </MenuCheckboxItem>
  );
}

/** The menu's rows for the pull request's own state, above the ones that only copy and open. */
export function StateMenuItems(props: {
  panel: IPullRequestPanel;
  detail: PullRequestDetail;
  standing: IStanding;
}) {
  const { act, acting, can, method, methods, mergesAlone, primary } = props.standing;
  const queued = () => props.detail.mergeQueue !== undefined;
  const togglesDraft = () =>
    can(props.detail.isDraft ? "ready" : "draft") &&
    !(props.detail.isDraft && primary() === "ready");
  const mergesNow = () =>
    !queued() &&
    mergesAlone() &&
    (primary() === "enable-auto-merge" || primary() === "auto-merge-armed") &&
    can("merge");
  const disarms = () => props.standing.armed() && can("disable-auto-merge");
  const arms = () => mergesAlone() && primary() !== "enable-auto-merge" && can("enable-auto-merge");
  const picksMethod = () => !queued() && can("merge") && methods().length > 1;
  const open = () => props.detail.state === "open";
  return (
    <>
      <Show when={canEditPullRequestMaintainerEdits(props.detail)}>
        <MaintainerEditsItem panel={props.panel} detail={props.detail} standing={props.standing} />
        <MenuSeparator />
      </Show>
      <Show when={open()}>
        <Show when={togglesDraft()}>
          <MenuItem
            disabled={acting() !== null}
            onClick={() => act({ Action: props.detail.isDraft ? "ready" : "draft" })}
          >
            <Dynamic
              component={props.detail.isDraft ? GitPullRequestArrow : GitPullRequestDraft}
              class="size-3.5"
            />
            {props.detail.isDraft ? "Ready for review" : "Convert to draft"}
          </MenuItem>
        </Show>
        <Show when={mergesNow()}>
          <ConfirmItem
            icon={GitMerge}
            text="Merge now"
            question="Confirm merge?"
            disabled={acting() !== null}
            onConfirm={() => act({ Action: "merge", MergeMethod: method() })}
          />
        </Show>
        <Show when={disarms()}>
          <MenuItem
            disabled={acting() !== null}
            onClick={() => act({ Action: "disable-auto-merge" })}
          >
            <GitMerge class="size-3.5" />
            {queued() ? "Remove from queue" : "Disable auto-merge"}
          </MenuItem>
        </Show>
        <Show when={!disarms() && arms()}>
          <ConfirmItem
            icon={GitMerge}
            text="Enable auto-merge"
            question="Confirm auto-merge?"
            disabled={acting() !== null}
            onConfirm={() => act({ Action: "enable-auto-merge", MergeMethod: method() })}
          />
        </Show>
        <Show when={picksMethod()}>
          <Show when={togglesDraft() || mergesNow() || disarms() || arms()}>
            <MenuSeparator />
          </Show>
          <MenuRadioGroup
            value={method()}
            aria-label="Merge method"
            onValueChange={(picked) => props.standing.pick(picked as PullRequestMergeMethod)}
          >
            <For each={methods()}>
              {(held) => (
                <MenuRadioItem value={held} disabled={acting() !== null} closeOnClick>
                  <span class="flex min-w-0 items-center gap-2">
                    <GitMerge class="size-3.5" />
                    <span>{MERGE_METHODS[held]}</span>
                  </span>
                </MenuRadioItem>
              )}
            </For>
          </MenuRadioGroup>
        </Show>
        <Show when={togglesDraft() || mergesNow() || disarms() || arms() || picksMethod()}>
          <MenuSeparator />
        </Show>
      </Show>
    </>
  );
}

/** The menu's last rows: closing, reopening, reverting, and deleting the branch. */
export function ClosingMenuItems(props: {
  detail: PullRequestDetail;
  standing: IStanding;
  /** Asks in a dialog, which outlives the menu. */
  onDeleteBranch: () => void;
}) {
  const { act, acting, can, connected } = props.standing;
  const term = () => changeRequestTerms(props.detail.url).singular;
  return (
    <>
      <Show when={can("close")}>
        <MenuSeparator />
        <ConfirmItem
          icon={GitPullRequestClosed}
          text={`Close ${term()}`}
          question="Confirm close?"
          destructive="always"
          disabled={acting() !== null}
          onConfirm={() => act({ Action: "close" })}
        />
      </Show>
      <Show when={can("reopen")}>
        <MenuSeparator />
        <MenuItem disabled={acting() !== null} onClick={() => act({ Action: "reopen" })}>
          <GitPullRequestArrow class="size-3.5" />
          {`Reopen ${term()}`}
        </MenuItem>
      </Show>
      <Show when={can("revert")}>
        <MenuSeparator />
        <ConfirmItem
          icon={RotateCcw}
          text="Revert changes"
          question="Confirm revert?"
          destructive="asking"
          disabled={acting() !== null}
          onConfirm={() => act({ Action: "revert" })}
        />
      </Show>
      <Show when={can("delete-branch")}>
        <MenuSeparator />
        <MenuItem
          variant="destructive"
          disabled={acting() !== null || !connected()}
          onClick={() => props.onDeleteBranch()}
        >
          <Trash2 class="mt-1 size-3.5 shrink-0 self-start" />
          <span class="flex min-w-0 flex-col">
            <span>{acting() === "delete-branch" ? "Deleting branch..." : "Delete branch"}</span>
            <span dir="ltr" class="truncate text-xs text-muted-foreground">
              {connected() ? props.detail.headBranch : "Reconnect to delete this branch"}
            </span>
          </span>
        </MenuItem>
      </Show>
    </>
  );
}
