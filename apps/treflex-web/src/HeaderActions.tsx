import { Portal } from "@solidjs/web";
import { createMemo, createSignal, For, Show, untrack } from "solid-js";

import Environment, { threadCommand } from "./Environment";
import { offersGuestLink, openGuestShare } from "./guestShare";
import { ChartNoAxesColumn, Ellipsis } from "./icons";
import {
  type ILimitTone,
  instanceLimitPools,
  limitPresentations,
  limitShare,
  weeklyLimit,
  weeklyLimitTip,
} from "./limits";
import Shell, { threadGroupsOn } from "./Shell";
import { type IGroupRequest, ThreadGroupDialog } from "./ThreadGroupDialog";
import { ThreadGroupItems } from "./ThreadGroupItems";
import { useSidebarSheet } from "./viewport";
import { clockNow } from "./timestamps";
import { Button } from "./ui/Button";
import {
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuShortcut,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  openMenuFromKeys,
} from "./ui/Menu";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";
import { LIMIT_DRIVER_LABELS } from "./usageProviders";
import { LimitsSummary, useShowUsed } from "./UsageLimits";
import { autoRefreshLimits, openView } from "./Settings";
import { minute } from "./Infrastructure/clock";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

const TONE: Record<ILimitTone, string> = {
  normal: "text-foreground",
  warning: "text-warning",
  danger: "text-destructive",
};

/** The weekly limit of the Claude instance with the most left, as a ring, opening every limit's figures. */
export function UsageRing() {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const environmentMinute = useSelect(minute, environment);
  const showUsed = useShowUsed();
  const sidebar = useSidebarSheet();
  const presentations = () =>
    limitPresentations(
      environmentState().EnvironmentId,
      environmentState().Label,
      environmentState().Replica.Config,
    );
  const instances = (now: number) => instanceLimitPools(presentations(), now, LIMIT_DRIVER_LABELS);
  const weekly = createMemo(() => weeklyLimit(instances(environmentMinute())), {
    equals: (left, right) => left?.UsedPercent === right?.UsedPercent && left?.Tone === right?.Tone,
  });
  const label = () => {
    const held = weekly();
    return held === null
      ? "Weekly limit not reported"
      : `Weekly limit: ${limitShare(held.RemainingPercent, showUsed())}`;
  };
  // The reset countdown is read when the tip shows, since the minute clock would leave it stale.
  const freshTip = (event: Event) => {
    const now = clockNow();
    (event.currentTarget as HTMLElement).dataset.tip = weeklyLimitTip(
      instances(now),
      now,
      showUsed(),
    );
  };
  const [button, setButton] = createSignal<HTMLButtonElement>();
  const [open, setOpen] = createSignal<number | null>(null);
  return (
    <>
      <Button
        variant="ghost"
        size="icon-titlebar"
        ref={(element: HTMLButtonElement) => {
          setButton(element);
          element.addEventListener("pointerover", freshTip);
          element.addEventListener("focusin", freshTip);
        }}
        aria-label={label()}
        aria-haspopup="dialog"
        aria-expanded="false"
        data-tip={label()}
        onClick={() => {
          if (open() !== null) return setOpen(null);
          setOpen(clockNow());
          void dispatch(autoRefreshLimits, environment);
        }}
      >
        <svg viewBox="0 0 16 16" class={`size-4 -rotate-90 ${TONE[weekly()?.Tone ?? "normal"]}`}>
          <circle
            cx="8"
            cy="8"
            r="6"
            fill="none"
            stroke="var(--foreground)"
            stroke-width="2"
            opacity="0.22"
          />
          <Show when={weekly()}>
            {(held) => (
              <circle
                cx="8"
                cy="8"
                r="6"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                pathLength="100"
                stroke-dasharray={`${showUsed() ? held().UsedPercent : held().RemainingPercent} 100`}
                stroke-dashoffset={showUsed() ? 0 : -held().UsedPercent}
              />
            )}
          </Show>
        </svg>
      </Button>
      <Presence when={open() !== null && button()}>
        {(anchor) => {
          // Read once, so the popover keeps its figures while it fades out.
          const now = untrack(open) ?? 0;
          return (
            <PopoverPopup
              label="Usage limits"
              anchor={anchor()}
              align="end"
              width="sm"
              padding="compact"
              onClose={() => setOpen(null)}
            >
              <div class="flex flex-col gap-3">
                <LimitsSummary instances={instances(now)} now={now} />
                <Button
                  variant="outline"
                  size="sm"
                  class="w-full"
                  onClick={() => {
                    setOpen(null);
                    sidebar.setOpen(false);
                    void dispatch(openView, environment, { Kind: "usage" });
                  }}
                >
                  <ChartNoAxesColumn />
                  Open usage
                </Button>
              </div>
            </PopoverPopup>
          );
        }}
      </Presence>
    </>
  );
}

export interface IThreadMenuItem {
  Label: string;
  On: boolean;
  Shortcut: string | null;
  Run: () => void;
}

// Follows the auto-settle submenu in apps/web/src/components/threadActionMenu.logic.ts.
function AutoSettleSubmenu(props: { threadId: string; onPick: () => void }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const thread = () =>
    environmentState().Replica.Config?.environment.capabilities.threadAutoSettleOptOut === true
      ? environmentState().Replica.Shell.Threads[props.threadId]
      : undefined;
  return (
    <Show when={thread()}>
      {(held) => (
        <>
          <MenuSeparator />
          <MenuSub>
            <MenuSubTrigger inset>Auto-settle behavior</MenuSubTrigger>
            <MenuSubPopup>
              <MenuRadioGroup
                aria-label="Auto-settle behavior"
                value={held().autoSettleDisabledAt == null ? "enabled" : "disabled"}
                onValueChange={(value) => {
                  props.onPick();
                  void dispatch(threadCommand, environment, props.threadId, {
                    Kind: "autoSettle",
                    Enabled: value === "enabled",
                  });
                }}
              >
                <MenuRadioItem value="enabled">
                  <span class="flex items-center justify-between gap-3">
                    Follow settings
                    <MenuRadioItemIndicator />
                  </span>
                </MenuRadioItem>
                <MenuRadioItem value="disabled">
                  <span class="flex items-center justify-between gap-3">
                    Never
                    <MenuRadioItemIndicator />
                  </span>
                </MenuRadioItem>
              </MenuRadioGroup>
            </MenuSubPopup>
          </MenuSub>
        </>
      )}
    </Show>
  );
}

function GroupItems(props: { threadId: string; onChoose: () => void }) {
  const shell = useProvider(Shell);
  const shellState = useEntity(shell);
  const shellThreadGroupsOn = useSelect(threadGroupsOn, shell);
  const thread = () => (shellThreadGroupsOn() ? shellState().Threads[props.threadId] : undefined);
  return (
    <Show when={thread()}>
      {(held) => (
        <>
          <MenuSeparator />
          <ThreadGroupItems inset threads={[held()]} onChoose={props.onChoose} />
        </>
      )}
    </Show>
  );
}

function ShareItem(props: { threadId: string }) {
  const environmentState = useEntity(useProvider(Environment));
  const shared = () =>
    environmentState().Replica.Shell.Threads[props.threadId] !== undefined &&
    offersGuestLink(environmentState());
  return (
    <Show when={shared()}>
      <MenuSeparator />
      <MenuItem inset onClick={() => openGuestShare(props.threadId)}>
        Share with guest
      </MenuItem>
    </Show>
  );
}

/** The thread's panel toggles, group, guest link and auto-settle choice, behind one "⋯" button. */
export function ThreadMenu(props: {
  threadId: string;
  items: readonly IThreadMenuItem[];
  ref: (button: HTMLButtonElement) => void;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const [button, setButton] = createSignal<HTMLButtonElement>();
  const [open, setOpen] = createSignal(false);
  const [grouping, setGrouping] = createSignal<IGroupRequest | null>(null);
  return (
    <Shell value={environmentState().Replica.Shell}>
      <Button
        variant="ghost"
        size="icon-titlebar"
        ref={(element) => {
          setButton(element);
          props.ref(element);
        }}
        aria-label="Thread actions"
        aria-haspopup="menu"
        aria-expanded="false"
        data-tip="Thread actions"
        onClick={() => setOpen((held) => !held)}
        onKeyDown={(event) => openMenuFromKeys(event, () => setOpen(true))}
      >
        <Ellipsis />
      </Button>
      <Presence when={open() && button()}>
        {(anchor) => (
          <MenuPopup anchor={anchor()} align="end" onClose={() => setOpen(false)}>
            <For each={props.items}>
              {(item) => (
                <MenuCheckboxItem checked={item.On} closeOnClick onClick={() => item.Run()}>
                  <span class="flex items-center gap-2">
                    {item.Label}
                    <Show when={item.Shortcut}>
                      {(shortcut) => <MenuShortcut>{shortcut()}</MenuShortcut>}
                    </Show>
                  </span>
                </MenuCheckboxItem>
              )}
            </For>
            <GroupItems
              threadId={props.threadId}
              onChoose={() => setGrouping({ Kind: "add", Ids: [props.threadId] })}
            />
            <ShareItem threadId={props.threadId} />
            <AutoSettleSubmenu threadId={props.threadId} onPick={() => setOpen(false)} />
          </MenuPopup>
        )}
      </Presence>
      <Presence when={grouping()} keyed>
        {(held) => (
          <Portal>
            <ThreadGroupDialog request={held()} onClose={() => setGrouping(null)} />
          </Portal>
        )}
      </Presence>
    </Shell>
  );
}
