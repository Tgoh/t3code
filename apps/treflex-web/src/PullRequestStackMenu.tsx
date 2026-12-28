// Follows PullRequestStackMenu.tsx, PullRequestStackHeader.tsx, PullRequestStackLayers.tsx and
// PullRequestStackLayerContent.tsx in apps/web/src/components/pullRequest.
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { PullRequestDetail, PullRequestStack } from "@t3tools/contracts";
import { textDirection } from "@t3tools/shared/textDirection";
import { createSignal, For, Show, useContext } from "solid-js";
import { useDispatch } from "treflex-solid";

import { Check, Clock, GitMerge, Layers, RefreshCw, TriangleAlert, X } from "./icons";
import type { IPullRequestReference } from "./Infrastructure/pullRequests";
import { openPullRequest } from "./LinkedPullRequests";
import { type IPullRequestPanel, type IStackAction, loadStack } from "./PullRequest";
import { checksState } from "./pullRequestChecks";
import type { IStanding } from "./PullRequestControls";
import { changeRequestTerms, lookLabel, PullRequestIcon, pullRequestLook } from "./pullRequestLook";
import { PullRequestOpener } from "./pullRequestLinks";
import { usePullRequestThread } from "./PullRequestParts";
import { actOnStack, type IStackScope, mergeScope, rebaseScope } from "./PullRequestStacks";
import { Button } from "./ui/Button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/Dialog";
import {
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  openMenuFromKeys,
} from "./ui/Menu";
import { Presence } from "./ui/Presence";

type IAsked = Exclude<IStackAction, "disable-auto-merge">;

const RUNNING: Record<IStackAction, string> = {
  merge: "Merging stack...",
  "enable-auto-merge": "Enabling stack auto-merge...",
  "disable-auto-merge": "Canceling stack auto-merge...",
  "update-branch": "Rebasing stack...",
};

const VERBS: Record<IAsked, string> = {
  merge: "Merge",
  "enable-auto-merge": "Auto-merge",
  "update-branch": "Rebase",
};

const CONFIRMS: Record<IAsked, string> = {
  merge: "Merge stack",
  "enable-auto-merge": "Enable auto-merge",
  "update-branch": "Rebase stack",
};

function LayerContent(props: { layer: PullRequestStack["layers"][number]; compact?: boolean }) {
  const look = () => pullRequestLook(props.layer);
  return (
    <>
      <PullRequestIcon look={look()} class="size-4 shrink-0" />
      <span class="min-w-0 flex-1">
        <span
          class="block truncate"
          dir={props.layer.title ? textDirection(props.layer.title) : undefined}
        >
          {props.layer.title || props.layer.headBranch}
        </span>
        <span dir="ltr" class="block truncate text-xs font-normal text-muted-foreground">
          {`#${props.layer.number} · ${props.compact ? "" : `${props.layer.headBranch} · `}${lookLabel(look())}`}
        </span>
      </span>
    </>
  );
}

/** A stack's layers as menu items, the top one first. */
export function StackLayers(props: {
  stack: PullRequestStack;
  /** The number of the one the menu is on. */
  own: number;
  disabled?: boolean;
  onSelect: (number: number) => void;
}) {
  return (
    <div class="max-h-80 overflow-y-auto">
      <For each={props.stack.layers.toReversed()} keyed={(layer) => layer.number}>
        {(layer) => (
          <MenuItem
            disabled={props.disabled === true}
            aria-current={layer().number === props.own ? "true" : undefined}
            onClick={() => props.onSelect(layer().number)}
          >
            <LayerContent layer={layer()} />
            <Show when={layer().number === props.own}>
              <Check aria-hidden="true" class="size-3.5" />
            </Show>
          </MenuItem>
        )}
      </For>
      <MenuGroupLabel>{`↳ ${props.stack.base}`}</MenuGroupLabel>
    </div>
  );
}

/** The stack this pull request is in, and what can be done to all of it. */
export function PullRequestStackMenu(props: {
  panel: IPullRequestPanel;
  detail: PullRequestDetail;
  stack: PullRequestStack;
  standing: IStanding;
}) {
  const dispatch = useDispatch();
  const session = usePullRequestThread();
  const openLayer =
    useContext(PullRequestOpener) ??
    (session === null
      ? null
      : (reference: IPullRequestReference) =>
          void dispatch(openPullRequest, session, reference, null, props.panel.FromList));
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  const [asking, setAsking] = createSignal<IAsked | null>(null);
  const own = () => props.panel.Reference.Number;
  const position = () => props.stack.layers.findIndex((layer) => layer.number === own()) + 1;
  const merging = () => mergeScope(props.stack, own());
  const rebasing = () => rebaseScope(props.stack);
  const scopeOf = (asked: IAsked): IStackScope =>
    asked === "update-branch" ? rebasing() : merging();
  const stale = () => props.panel.StackRead !== "read";
  const failed = () => props.panel.StackRead === "failed";
  const notice = () => {
    if (failed()) return "Stack data may be stale. We couldn’t refresh it.";
    return stale() ? "Refreshing stack… Showing saved data." : null;
  };
  const acting = () => props.panel.StackActing;

  const queued = () => props.detail.mergeQueue !== undefined;
  const autoMerges = () =>
    props.standing.stacks() && props.detail.capabilities.stackAutoMerge === true;
  const armed = () => !queued() && autoMerges() && props.standing.armed();
  const canCancel = () => autoMerges() && props.standing.can("disable-auto-merge");
  const can = (asked: IAsked): boolean => {
    switch (asked) {
      case "merge":
        return !queued() && props.standing.stacks() && props.standing.can("merge");
      case "enable-auto-merge":
        return !queued() && autoMerges() && props.standing.can("enable-auto-merge");
      case "update-branch":
        return (
          props.standing.allowed() &&
          props.standing.stacks() &&
          props.detail.viewerPermissions.stackRebase === true
        );
    }
  };
  const ready = (asked: IAsked) => acting() === null && !stale() && scopeOf(asked).Ready;
  const lead = (): IAsked | null => {
    if (armed() || props.stack.layers[position() - 1]?.state !== "open") return null;
    const checks = checksState(props.detail.checks);
    if (can("enable-auto-merge") && checks !== null && checks !== "passing")
      return "enable-auto-merge";
    return can("merge") ? "merge" : null;
  };

  const host = () => sourceControlClients.get(props.detail.provider).label;
  const counted = (count: number) => {
    const { singular, plural } = changeRequestTerms(props.detail.url);
    return `${count} ${count === 1 ? singular : plural}`;
  };
  const consequence = (asked: IAsked) => {
    const through = `Merge #${own()} and its unmerged layers below into ${props.stack.base} using ${props.standing.method()}`;
    switch (asked) {
      case "merge":
        return `${through}. ${host()} checks their rules before merging or queueing them and rebases the remaining stack after merging.`;
      case "enable-auto-merge":
        return `${through} once every one of them meets the requirements on ${host()}. This may happen immediately.`;
      case "update-branch":
        return `Rebase the remote branches from bottom to top onto ${props.stack.base}. This rewrites branch history and may restart checks. If a layer fails, earlier updates remain.`;
    }
  };
  const run = (action: IStackAction) =>
    void dispatch(actOnStack, props.panel.$Id, action, props.standing.method());
  const leadTip = () =>
    notice() ??
    `Merge stack through #${own()} into ${props.stack.base} (${counted(merging().Layers.length)})`;

  return (
    <>
      <Button
        size="xs"
        variant="ghost"
        aria-label={`Stack ${props.stack.number}, layer ${position()} of ${props.stack.layers.length}`}
        aria-haspopup="menu"
        aria-expanded={anchor() === null ? "false" : "true"}
        data-tip={[
          `View stack #${props.stack.number}, layer ${position()} of ${props.stack.layers.length}`,
          notice(),
        ]
          .filter((part) => part !== null)
          .join(" · ")}
        onClick={(event) => setAnchor(event.currentTarget as HTMLElement)}
        onKeyDown={(event) => {
          const trigger = event.currentTarget as HTMLElement;
          openMenuFromKeys(event, () => setAnchor(trigger));
        }}
      >
        <Layers aria-hidden="true" class="size-3.5" />
        <Show when={acting()} fallback={`${position()}/${props.stack.layers.length}`}>
          {(held) => <span role="status">{RUNNING[held()]}</span>}
        </Show>
        <Show when={failed()}>
          <TriangleAlert aria-hidden="true" class="size-3 text-warning" />
        </Show>
      </Button>
      <Presence when={anchor()}>
        {(held) => (
          <MenuPopup anchor={held()} align="start" onClose={() => setAnchor(null)}>
            <MenuGroup>
              <MenuGroupLabel>
                <div class="flex items-center justify-between gap-2">
                  <span>{`Stack #${props.stack.number}`}</span>
                  <Show when={notice()}>
                    {(said) => (
                      <span role="status" class="text-xs font-normal" data-tip={said()}>
                        {failed() ? "May be stale" : "Refreshing…"}
                      </span>
                    )}
                  </Show>
                </div>
              </MenuGroupLabel>
              <Show when={failed()}>
                <MenuItem onClick={() => void dispatch(loadStack, props.panel.$Id)}>
                  Retry stack refresh
                </MenuItem>
              </Show>
              <StackLayers
                stack={props.stack}
                own={own()}
                disabled={openLayer === null || acting() !== null}
                onSelect={(number) =>
                  openLayer?.({ ...props.panel.Reference, Number: number }, null)
                }
              />
            </MenuGroup>
            <Show
              when={can("merge") || can("update-branch") || can("enable-auto-merge") || canCancel()}
            >
              <MenuSeparator />
              <Show when={can("merge") && !armed()}>
                <MenuItem disabled={!ready("merge")} onClick={() => setAsking("merge")}>
                  <GitMerge aria-hidden="true" />
                  {`Merge stack (${merging().Layers.length})`}
                </MenuItem>
              </Show>
              <Show when={can("enable-auto-merge") && !armed()}>
                <MenuItem
                  disabled={!ready("enable-auto-merge")}
                  onClick={() => setAsking("enable-auto-merge")}
                >
                  <Clock aria-hidden="true" />
                  {`Auto-merge stack (${merging().Layers.length})`}
                </MenuItem>
              </Show>
              <Show when={armed() && canCancel()}>
                <MenuItem disabled={acting() !== null} onClick={() => run("disable-auto-merge")}>
                  <X aria-hidden="true" />
                  Cancel stack auto-merge
                </MenuItem>
              </Show>
              <Show when={can("update-branch")}>
                <MenuItem
                  disabled={!ready("update-branch")}
                  onClick={() => setAsking("update-branch")}
                >
                  <RefreshCw aria-hidden="true" />
                  Rebase stack
                </MenuItem>
              </Show>
              <Show
                when={merging().Layers.some((layer) => layer.state !== "open" || layer.isDraft)}
              >
                <p class="px-2 py-1 text-xs text-muted-foreground">
                  Every layer being merged must be open and ready for review.
                </p>
              </Show>
            </Show>
          </MenuPopup>
        )}
      </Presence>
      <Show when={lead()}>
        {(leading) => (
          <span class="inline-flex" data-tip={leadTip()}>
            <Button
              size="xs"
              variant="default"
              disabled={!ready(leading()) && !stale()}
              aria-disabled={ready(leading()) ? undefined : "true"}
              aria-description={notice() ?? undefined}
              onClick={() => {
                if (ready(leading())) setAsking(leading());
              }}
            >
              <Show
                when={leading() === "merge"}
                fallback={<Clock aria-hidden="true" class="size-3.5" />}
              >
                <GitMerge aria-hidden="true" class="size-3.5" />
              </Show>
              {leading() === "merge" ? "Merge stack" : "Auto-merge stack"}
            </Button>
          </span>
        )}
      </Show>
      <Presence when={asking()}>
        {(asked) => (
          <Dialog onClose={() => setAsking(null)}>
            <DialogPopup size="md">
              <DialogHeader>
                <DialogTitle>
                  {`${VERBS[asked()]} ${counted(scopeOf(asked()).Layers.length)}?`}
                </DialogTitle>
                <DialogDescription>{consequence(asked())}</DialogDescription>
              </DialogHeader>
              <DialogPanel>
                <ul class="max-h-48 space-y-1 overflow-y-auto text-sm">
                  <For each={scopeOf(asked()).Layers} keyed={(layer) => layer.number}>
                    {(layer) => (
                      <li class="flex items-center gap-2 rounded-md bg-muted/50 px-3 py-2">
                        <LayerContent layer={layer()} compact />
                      </li>
                    )}
                  </For>
                </ul>
              </DialogPanel>
              <DialogFooter>
                <DialogClose variant="outline">Cancel</DialogClose>
                <Button
                  disabled={!can(asked()) || !ready(asked())}
                  onClick={() => {
                    run(asked());
                    setAsking(null);
                  }}
                >
                  {CONFIRMS[asked()]}
                </Button>
              </DialogFooter>
            </DialogPopup>
          </Dialog>
        )}
      </Presence>
    </>
  );
}
