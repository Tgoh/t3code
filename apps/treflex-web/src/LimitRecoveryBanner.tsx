import { deadlineStore } from "@t3tools/client-runtime/clock";
import { CHATGPT_USAGE_URL } from "@t3tools/shared/usageLimits";
import { createEffect, createMemo, createSignal, Show } from "solid-js";
import { useDispatch, useInFlight, useProvider, useSelect } from "treflex-solid";

import { ProviderIcon } from "./brand";
import Environment from "./Environment";
import { ExternalLink, Gauge } from "./icons";
import {
  type ILimitRecovery,
  type ILimitStop,
  limitRecovery,
  limitStop,
  setLimitAutoResume,
  setLimitSnooze,
} from "./limitRecovery";
import { DetailsButton, keepCaret, useCutOff } from "./NoticeBanners";
import { timestampFormat } from "./Settings";
import { copyAdminRequest } from "./ThreadErrorBanner";
import ThreadSession from "./ThreadSession";
import { clockNow } from "./timestamps";
import { Button, buttonVariants, InlineButton } from "./ui/Button";
import { BANNER, BANNER_TITLE } from "./ui/notice";
import { toastManager } from "./ui/toastStore";

/** The time, read again as each of `deadlines` passes, and on `reread`. */
function createDeadlineClock(deadlines: () => (string | null | undefined)[]) {
  const [reads, setReads] = createSignal(0);
  const reread = () => void setReads((count) => count + 1);
  createEffect(deadlines, (held) => {
    const stops = held.map((at) =>
      deadlineStore(at == null ? null : Date.parse(at)).subscribe(reread),
    );
    return () => {
      for (const stop of stops) stop();
    };
  });
  const now = createMemo(() => {
    reads();
    deadlines();
    return clockNow();
  });
  return { now, reread };
}

/** Why a usage limit stopped the thread, when it resets, and what to do about it. */
export function LimitRecoveryBanner() {
  const stop = useSelect(limitStop, useProvider(ThreadSession));
  return <Show when={stop()}>{(shown) => <LimitNotice stop={shown()} />}</Show>;
}

// Follows usageLimitRecoveryBannerItem in
// apps/web/src/components/chat/UsageLimitRecoveryBanner.tsx.
function LimitNotice(props: { stop: ILimitStop }) {
  const format = useSelect(timestampFormat, useProvider(Environment));
  const clock = createDeadlineClock(() => [
    props.stop.Thread.usageLimitResetAt,
    props.stop.Thread.limitRecovery?.resetAt,
    props.stop.Thread.snoozedUntil,
  ]);
  const recovery = createMemo(() => limitRecovery(props.stop, clock.now(), format()));
  const description = useCutOff();
  return (
    <div class={BANNER} data-notice="limit-recovery" data-tone="warning" role="alert">
      <div class={`${BANNER_TITLE} flex-wrap`}>
        <span class="flex min-w-0 grow items-center gap-2">
          <Show
            when={recovery().Kind !== "limit"}
            fallback={<Gauge class="size-4 flex-none text-warning-foreground" />}
          >
            <span class="flex flex-none text-foreground">
              <ProviderIcon driver="codex" />
            </span>
          </Show>
          <span class="flex-none">
            {recovery().Kind === "limit" ? "Usage limit reached" : "ChatGPT usage limit reached"}
          </span>
          <span
            ref={description.watch}
            class="w-0 min-w-0 grow truncate font-normal text-muted-foreground"
            data-tip={recovery().Description}
          >
            {recovery().Description}
          </span>
          <Show when={description.cutOff()}>
            <DetailsButton label="Show details">{recovery().Description}</DetailsButton>
          </Show>
        </span>
        <span class="ml-auto flex flex-wrap items-center justify-end gap-1">
          <Show when={recovery().Retry}>
            {(retry) => <span class="font-normal text-muted-foreground">{retry()}</span>}
          </Show>
          <Show when={recovery().CanSchedule}>
            <RecoveryActions recovery={recovery()} onLate={clock.reread} />
          </Show>
          <Show when={recovery().Kind === "chatGptWorkspace"}>
            <Button
              size="xs"
              variant="ghost"
              onPointerDown={keepCaret}
              onMouseDown={keepCaret}
              onClick={() => void copyAdminRequest()}
            >
              Copy request for admin
            </Button>
          </Show>
          <Show when={recovery().Kind === "chatGpt"}>
            <a
              class={buttonVariants({ variant: "ghost", size: "xs" })}
              href={CHATGPT_USAGE_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              Manage usage
              <ExternalLink class="size-3.5" aria-hidden="true" />
            </a>
          </Show>
        </span>
      </div>
    </div>
  );
}

// Follows RecoveryActions in apps/web/src/components/chat/UsageLimitRecoveryBanner.tsx.
function RecoveryActions(props: { recovery: ILimitRecovery; onLate: () => void }) {
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const resuming = useInFlight(setLimitAutoResume, session);
  const snoozing = useInFlight(setLimitSnooze, session);
  const saving = () => resuming() || snoozing();
  const target = () => ({ RunId: props.recovery.RunId, ResetAt: props.recovery.ResetAt! });
  const snooze = () => {
    const { Snoozed: snoozed, ResetAt: resetAt } = props.recovery;
    // The deadline's timer can lag after the tab was throttled or the computer slept.
    if (!snoozed && Date.parse(resetAt!) <= clockNow()) {
      toastManager.add({
        type: "error",
        title: "Could not snooze thread",
        description: "The reset time has passed. Retry the thread manually.",
      });
      props.onLate();
      return;
    }
    void dispatch(setLimitSnooze, session, target(), !snoozed);
  };
  return (
    <span class="flex flex-wrap items-center gap-x-3 gap-y-1 px-1">
      <InlineButton
        touchTarget="padded"
        disabled={saving()}
        onPointerDown={keepCaret}
        onMouseDown={keepCaret}
        onClick={() =>
          void dispatch(setLimitAutoResume, session, target(), !props.recovery.AutoResume)
        }
      >
        {resuming()
          ? "Saving..."
          : props.recovery.AutoResume
            ? "Cancel auto-resume"
            : props.recovery.ResetPassed
              ? "Resume now"
              : "Resume at reset"}
      </InlineButton>
      <InlineButton
        touchTarget="padded"
        disabled={saving() || (!props.recovery.Snoozed && props.recovery.ResetPassed)}
        onPointerDown={keepCaret}
        onMouseDown={keepCaret}
        onClick={snooze}
      >
        {snoozing() ? "Saving..." : props.recovery.Snoozed ? "Wake now" : "Snooze until reset"}
      </InlineButton>
    </span>
  );
}
