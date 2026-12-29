// Follows apps/web/src/components/usage/UsageLimitsPooled.tsx and UsageLimits.tsx.
import type { JSX } from "@solidjs/web";
import { Dynamic } from "@solidjs/web";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  AuthProvidersManageScope,
  PROVIDER_DISPLAY_NAMES,
  sessionGrantsScope,
} from "@t3tools/contracts";
import {
  CHATGPT_USAGE_URL,
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitAccount,
  type LimitPace,
  type LimitPool,
  type LimitPoolMember,
  type LimitPoolWindow,
  type LimitPresentations,
  paceRemainingPercent,
  remainingPercent,
  type ResetCreditChoice,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  cursorUsageWindowDetails,
  formatDuration,
  formatResetsIn,
  resetCreditChoices,
} from "@t3tools/shared/usageLimitsCopy";
import { createMemo, createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { ProviderIcon } from "./brand";
import Environment from "./Environment";
import {
  ExternalLink,
  Gauge,
  Info,
  Ticket,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
} from "./icons";
import { minute } from "./Infrastructure/clock";
import { AccountChip } from "./AccountChip";
import {
  accountBadge,
  type ILimitInstance,
  type ILimitSources,
  limitPresentations,
  limitShare,
} from "./limits";
import { RedactedText } from "./RedactedText";
import { timestampFormat } from "./Settings";
import { accountInitials } from "./threadLimits";
import { clockNow, upcomingTimestamp } from "./timestamps";
import { Alert, AlertTitle } from "./ui/Alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/AlertDialog";
import { Button, buttonVariants } from "./ui/Button";
import { createHoverPopover } from "./ui/hoverPopover";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";
import { consumeResetCredit } from "./UsagePage";
import { PROVIDERS } from "./usageProviders";

const PACE: Record<LimitPace, { Label: string; Icon: typeof Gauge }> = {
  ahead: { Label: "Ahead of pace: spending faster than the window elapses", Icon: TrendingUp },
  on: { Label: "On pace with the window", Icon: Gauge },
  under: {
    Label: "Under pace: headroom left for the rest of the window",
    Icon: TrendingDown,
  },
};

/** Whether limits show the share used, rather than the share left. */
export function useShowUsed() {
  const environmentState = useEntity(useProvider(Environment));
  return () => environmentState().Local.ClientSettings?.usageLimitsShowUsed ?? false;
}

export const driverColor = (driver: string) =>
  Object.values(PROVIDERS).find((entry) => entry.Driver === driver)?.Color;

const driverLabel = (driver: LimitAccount["driver"]) =>
  PROVIDER_DISPLAY_NAMES[driver] ?? String(driver);

const credits = (account: LimitAccount) => account.limits.resetCredits?.availableCount ?? 0;
const creditsBanked = (count: number) => `${count} reset credit${count === 1 ? "" : "s"} banked`;

function AccountName(props: { account: LimitAccount; class: string }) {
  return (
    <Show
      when={props.account.displayName === null && props.account.email}
      fallback={
        <span class={props.class}>
          {props.account.displayName ?? driverLabel(props.account.driver)}
        </span>
      }
    >
      {(email) => (
        <span class={`inline-flex items-center ${props.class}`}>
          <AccountChip email={email()} />
        </span>
      )}
    </Show>
  );
}

function Row(props: { label: string; children: JSX.Element }) {
  return (
    <div class="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3">
      <dt class="text-muted-foreground">{props.label}</dt>
      <dd class="m-0 min-w-0 text-foreground tabular-nums">{props.children}</dd>
    </div>
  );
}

const GROUP = "m-0 flex flex-col gap-1 border-t border-border/60 pt-2.5";

interface ISegment {
  Account: LimitAccount;
  Window: LimitPoolMember["window"];
  Reset: LimitPoolWindow["resets"][number] | undefined;
  RefillPercent: number;
  Color: string;
  /** Its place in the bar, from 1. */
  Index: number;
  Now: number;
  Presentations: LimitPresentations;
}

interface IRedemption {
  Busy: boolean;
  Allowed: boolean;
  Confirm: (choice: ResetCreditChoice) => void;
}

function SegmentDetails(props: { segment: ISegment; redemption: IRedemption; close: () => void }) {
  const showUsed = useShowUsed();
  const format = useSelect(timestampFormat, useProvider(Environment));
  const account = () => props.segment.Account;
  const window = () => props.segment.Window;
  const now = () => props.segment.Now;
  const timeLeft = () => paceRemainingPercent(window(), now());
  const resets = () => {
    const at = window().resetsAt;
    if (!at) return null;
    const resetsIn = formatResetsIn(window(), now(), undefined, "in");
    return `${upcomingTimestamp(at, now(), format())}${resetsIn ? ` · ${resetsIn}` : ""}`;
  };
  const signedIn = () => account().environments.map((environment) => environment.label);
  const choices = () => {
    const { redeem, limits } = account();
    return redeem && limits.resetCredits?.availableCount
      ? resetCreditChoices(limits.resetCredits, redeem.input, now(), true)
      : [];
  };
  return (
    <div class="flex w-72 max-w-[calc(100vw-3rem)] flex-col gap-2.5 text-xs">
      <div class="flex min-w-0 flex-col gap-0.5">
        <span class="flex items-center gap-2 text-sm font-medium text-foreground">
          <Show
            when={account().redeem}
            fallback={
              <Show when={account().email}>{(email) => <AccountChip email={email()} />}</Show>
            }
          >
            <ProviderIcon
              driver={account().driver}
              size={16}
              badge={accountBadge(account(), props.segment.Presentations)}
              surface="var(--popover)"
              placement="overlap"
            />
          </Show>
          <span dir="auto" class="truncate">
            {account().displayName ?? driverLabel(account().driver)}
          </span>
        </span>
        <Show when={account().email} keyed>
          {(email) => (
            <span class="flex w-fit max-w-full">
              <RedactedText
                value={email}
                label="Toggle account email visibility"
                revealTip="Click to reveal email"
                hideTip="Click to hide email"
              />
            </span>
          )}
        </Show>
      </div>
      <Show when={account().plan || signedIn().length > 0 || account().sourceLabel}>
        <dl class={GROUP}>
          <Show when={account().plan}>{(plan) => <Row label="Plan">{plan()}</Row>}</Show>
          <Show
            when={signedIn().length > 0}
            fallback={
              <Show when={account().sourceLabel}>
                {(source) => <Row label="Via">{source()}</Row>}
              </Show>
            }
          >
            <Row label="Signed in">{signedIn().join(", ")}</Row>
          </Show>
        </dl>
      </Show>
      <dl class={GROUP}>
        <Row label={showUsed() ? "Used" : "Left"}>
          {usageLimitDisplayPercent(remainingPercent(window()), showUsed())}%
        </Row>
        <Show when={resets()}>{(text) => <Row label="Resets">{text()}</Row>}</Show>
        <Show when={timeLeft() !== null}>
          <Row label="Even pace">{`${limitShare(timeLeft() ?? 0, showUsed())} by now`}</Row>
        </Show>
        <Show when={(props.segment.Reset?.restoresPercent ?? 0) > 0}>
          <Row label="Restores">{`+${props.segment.Reset?.restoresPercent}% of pool`}</Row>
        </Show>
      </dl>
      <Show when={choices().length > 0}>
        <div class="flex flex-col gap-1.5 border-t border-border/60 pt-2.5 text-muted-foreground">
          <For each={choices()} keyed={(choice) => choice.key}>
            {(choice) => (
              <span class="flex items-center gap-3">
                <span class="tabular-nums">{choice().summary}</span>
                <Show when={choice().availableCount > 0}>
                  <Button
                    size="xs"
                    variant="outline"
                    class="ms-auto"
                    disabled={props.redemption.Busy || !props.redemption.Allowed}
                    onClick={() => {
                      props.close();
                      props.redemption.Confirm(choice());
                    }}
                  >
                    {props.redemption.Busy ? "Using…" : choice().actionLabel}
                  </Button>
                </Show>
              </span>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

function SegmentPopover(props: {
  anchor: HTMLElement | undefined;
  popover: ReturnType<typeof createHoverPopover>;
  segment: ISegment;
  redemption: IRedemption;
}) {
  return (
    <Presence when={props.popover.isOpen() && props.anchor}>
      {(anchor) => (
        <PopoverPopup
          {...props.popover.popup}
          anchor={anchor()}
          side="top"
          sideOffset={6}
          label="Limit details"
        >
          <SegmentDetails
            segment={props.segment}
            redemption={props.redemption}
            close={props.popover.close}
          />
        </PopoverPopup>
      )}
    </Presence>
  );
}

// The gap around the tick is a clip-path slot, since a mask re-antialiases the bar's rounded ends;
// it reaches 1px past the box so only the slot's edges clip.
function paceMark(timeLeft: number) {
  const at = `clamp(3px, ${timeLeft}%, calc(100% - 3px))`;
  const [left, right] = [`calc(${at} - 3px)`, `calc(${at} + 3px)`];
  const [near, far] = ["-1px", "calc(100% + 1px)"];
  return {
    At: at,
    Gap: `polygon(${near} ${near}, ${left} ${near}, ${left} ${far}, ${right} ${far}, ${right} ${near}, ${far} ${near}, ${far} ${far}, ${near} ${far})`,
    // The track is on the button, whose focus ring a clip would cut.
    Track: `linear-gradient(to right, var(--color-muted) ${left}, transparent ${left}, transparent ${right}, var(--color-muted) ${right})`,
  };
}

function RefillHatch(props: { color: string; width: number }) {
  return (
    <div
      class="absolute inset-y-0 right-0 opacity-20"
      style={{
        width: `${props.width}%`,
        // A bare 45° gradient repeats every 5√2px, so some stripes come out thinner; a whole-pixel tile doesn't.
        "background-image": `repeating-linear-gradient(135deg, transparent 0 1px, ${props.color} 1px 2px, transparent 2px 50%)`,
        "background-size": "7px 7px",
      }}
    />
  );
}

function Credits(props: { count: number }) {
  return (
    <span aria-hidden="true" class="inline-flex items-center gap-0.5 font-semibold">
      <Ticket class="size-3" />
      {props.count}
    </span>
  );
}

function SegmentBar(props: { segment: ISegment; redemption: IRedemption; named: boolean }) {
  const showUsed = useShowUsed();
  const popover = createHoverPopover();
  const [button, setButton] = createSignal<HTMLButtonElement>();
  const account = () => props.segment.Account;
  const remaining = () => remainingPercent(props.segment.Window);
  const displayed = () => usageLimitDisplayPercent(remaining(), showUsed());
  const timeLeft = () => paceRemainingPercent(props.segment.Window, props.segment.Now);
  const mark = createMemo(() => {
    const left = timeLeft();
    return left === null ? null : paceMark(usageLimitDisplayPercent(left, showUsed()));
  });
  const resetsIn = () => formatResetsIn(props.segment.Window, props.segment.Now);
  const refillIn = () =>
    formatResetsIn(props.segment.Window, props.segment.Now, undefined, "refill");
  const label = () => {
    const { displayName, email, driver } = account();
    const name = displayName ?? (email ? accountInitials(email) : driver);
    return [
      `${name}: ${limitShare(remaining(), showUsed())}`,
      resetsIn(),
      timeLeft() === null ? null : `${timeLeft()}% of the window left`,
      credits(account()) > 0 ? creditsBanked(credits(account())) : null,
    ]
      .filter(Boolean)
      .join(", ");
  };
  const hatch = () =>
    remaining() < 100 && props.segment.Reset !== undefined && props.segment.RefillPercent > 0
      ? Math.min(100 - remaining(), props.segment.RefillPercent)
      : 0;
  return (
    <>
      <button
        ref={setButton}
        type="button"
        aria-haspopup="dialog"
        aria-expanded="false"
        aria-label={label()}
        class="relative h-5 min-w-0 cursor-pointer rounded-md bg-muted text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background data-[popup-open]:ring-1 data-[popup-open]:ring-inset data-[popup-open]:ring-border @2xl/pool:h-8"
        style={{
          "grid-column": String(props.segment.Index),
          "grid-row": "1",
          "background-color": mark() === null ? undefined : "transparent",
          "background-image": mark()?.Track,
        }}
        {...popover.trigger}
      >
        <span aria-hidden="true" class="absolute inset-0 overflow-hidden rounded-md">
          <span class="absolute inset-0" style={{ "clip-path": mark()?.Gap }}>
            <span
              class="absolute inset-y-0 left-0 overflow-hidden rounded-md"
              style={{ width: `${displayed()}%` }}
            >
              <span
                class="absolute inset-0 opacity-35"
                style={{ "background-color": props.segment.Color }}
              />
              <Show when={showUsed() && hatch() > 0 && displayed() > 0}>
                <RefillHatch color={props.segment.Color} width={(hatch() / displayed()) * 100} />
              </Show>
            </span>
            <Show when={!showUsed() && hatch() > 0}>
              <RefillHatch color={props.segment.Color} width={hatch()} />
            </Show>
          </span>
        </span>
        <Show when={mark()}>
          {(held) => (
            <span
              aria-hidden="true"
              class="absolute inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
              style={{ left: held().At }}
            />
          )}
        </Show>
        <span
          aria-hidden="true"
          class="absolute inset-0 flex items-center justify-center overflow-hidden rounded-md text-3xs leading-none font-semibold text-foreground/80 tabular-nums @2xl/pool:hidden"
        >
          {props.segment.Index}
        </span>
        <span class="relative hidden h-full min-w-0 items-center gap-1.5 overflow-hidden rounded-md px-2 text-xs @2xl/pool:flex">
          <Show when={props.named}>
            <AccountName account={account()} class="min-w-0 truncate font-medium text-foreground" />
            <span class="shrink-0 font-semibold text-foreground tabular-nums">{displayed()}%</span>
          </Show>
          <Show when={resetsIn() || credits(account()) > 0}>
            <span class="ms-auto flex min-w-0 items-center gap-1.5 overflow-hidden rounded-sm bg-background/85 px-1.5 py-0.5 text-2xs whitespace-nowrap text-foreground tabular-nums">
              {refillIn() ?? ""}
              <Show when={credits(account()) > 0}>
                <Show when={resetsIn()}>
                  <span aria-hidden="true" class="text-muted-foreground">
                    ·
                  </span>
                </Show>
                <Credits count={credits(account())} />
              </Show>
            </span>
          </Show>
        </span>
      </button>
      <SegmentPopover
        anchor={button()}
        popover={popover}
        segment={props.segment}
        redemption={props.redemption}
      />
    </>
  );
}

/** The segment's figures in words, under a bar too narrow to hold them. */
function LegendRow(props: { segment: ISegment; redemption: IRedemption }) {
  const showUsed = useShowUsed();
  const popover = createHoverPopover();
  const [button, setButton] = createSignal<HTMLButtonElement>();
  const refillIn = () =>
    formatResetsIn(props.segment.Window, props.segment.Now, undefined, "refill");
  const banked = () => credits(props.segment.Account);
  return (
    <>
      <Button
        ref={setButton}
        variant="ghost"
        size="compact"
        aria-haspopup="dialog"
        aria-expanded="false"
        class="min-w-0 @2xl/pool:hidden"
        style={{ "grid-column": "1 / -1", "grid-row": String(props.segment.Index + 1) }}
        {...popover.trigger}
      >
        <span class="relative inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-3xs leading-none font-semibold text-foreground/80 tabular-nums">
          <span
            aria-hidden="true"
            class="absolute inset-0 rounded-sm opacity-35"
            style={{ "background-color": props.segment.Color }}
          />
          <span class="sr-only">{"Segment "}</span>
          <span class="relative">{props.segment.Index}</span>
        </span>
        <AccountName
          account={props.segment.Account}
          class="min-w-0 truncate font-medium text-foreground"
        />
        <span class="shrink-0 font-semibold text-foreground tabular-nums">
          {usageLimitDisplayPercent(remainingPercent(props.segment.Window), showUsed())}%
        </span>
        <span class="ms-auto flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground tabular-nums">
          {refillIn() ?? ""}
          <Show when={banked() > 0}>
            <Show when={refillIn()}>
              <span aria-hidden="true">·</span>
            </Show>
            <span class="inline-flex text-foreground">
              <Credits count={banked()} />
            </span>
            <span class="sr-only">{creditsBanked(banked())}</span>
          </Show>
        </span>
      </Button>
      <SegmentPopover
        anchor={button()}
        popover={popover}
        segment={props.segment}
        redemption={props.redemption}
      />
    </>
  );
}

function PoolSegment(props: { segment: ISegment; named: boolean }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const [choice, setChoice] = createSignal<ResetCreditChoice | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [outcome, setOutcome] = createSignal<string | null>(null);
  const redemption: IRedemption = {
    get Busy() {
      return busy();
    },
    get Allowed() {
      return sessionGrantsScope(environmentState().Session, AuthProvidersManageScope);
    },
    Confirm: setChoice,
  };
  const redeem = async (input: ResetCreditChoice["input"]) => {
    setChoice(null);
    if (busy()) return;
    setBusy(true);
    setOutcome(null);
    const text = await dispatch(consumeResetCredit, environment, input);
    setBusy(false);
    setOutcome(text ?? null);
  };
  return (
    <>
      <SegmentBar segment={props.segment} redemption={redemption} named={props.named} />
      <LegendRow segment={props.segment} redemption={redemption} />
      <Presence when={choice()}>
        {(held) => (
          <AlertDialog onClose={() => setChoice(null)}>
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>Use a reset credit?</AlertDialogTitle>
                <AlertDialogDescription>{held().confirmDescription}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose variant="outline">Cancel</AlertDialogClose>
                <Button disabled={!redemption.Allowed} onClick={() => void redeem(held().input)}>
                  Use credit
                </Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
        )}
      </Presence>
      <Show when={busy() || outcome()}>
        <span role="status" class="col-span-full text-xs text-muted-foreground">
          <AccountName account={props.segment.Account} class="font-medium text-foreground" />{" "}
          {busy() ? "Using reset credit…" : outcome()}
        </span>
      </Show>
    </>
  );
}

function PoolBar(props: {
  pool: LimitPoolWindow;
  color: string;
  now: number;
  presentations: LimitPresentations;
}) {
  const restores = createMemo(
    () => new Map(props.pool.resets.map((reset) => [reset.member.account.key, reset])),
  );
  return (
    <div class="@container/pool min-w-0">
      <div
        class="grid gap-x-1 gap-y-1"
        style={{
          "grid-template-columns": `repeat(${props.pool.columns.length}, minmax(0, 1fr))`,
        }}
      >
        <For each={props.pool.columns} keyed={(member) => member.account.key}>
          {(member, index) => {
            const segment = (): ISegment | null => {
              const held = member();
              if (held.window === null) return null;
              return {
                Account: held.account,
                Window: held.window,
                Reset: restores().get(held.account.key),
                RefillPercent: held.refillPercent,
                Color: normalizeProviderAccentColor(held.account.accentColor) ?? props.color,
                Index: index() + 1,
                Now: props.now,
                Presentations: props.presentations,
              };
            };
            return (
              <Show
                when={segment()}
                fallback={
                  <Show
                    when={props.pool.kind === "monthly" && member().account.limits.zeroSpendCap}
                  >
                    <div
                      style={{ "grid-column": String(index() + 1), "grid-row": "1" }}
                      class="flex h-5 min-w-0 items-center justify-center gap-1.5 overflow-hidden rounded-md border border-dashed border-border text-3xs whitespace-nowrap text-muted-foreground @2xl/pool:h-8 @2xl/pool:justify-start @2xl/pool:px-2 @2xl/pool:text-xs"
                    >
                      <span class="hidden min-w-0 @2xl/pool:inline-flex">
                        <AccountName account={member().account} class="min-w-0 truncate" />
                      </span>
                      $0 cap
                    </div>
                  </Show>
                }
              >
                {(held) => <PoolSegment segment={held()} named={props.pool.columns.length > 1} />}
              </Show>
            );
          }}
        </For>
      </div>
    </div>
  );
}

function PoolWindowCard(props: {
  pool: LimitPoolWindow;
  color: string;
  now: number;
  presentations: LimitPresentations;
  /** Null hides it. */
  label: string | null;
  description: string | undefined;
}) {
  const showUsed = useShowUsed();
  const nextRefill = () =>
    props.pool.columns.length > 1
      ? props.pool.resets.find((reset) => reset.at > props.now && reset.restoresPercent > 0)
      : undefined;
  return (
    <div class="grid items-center gap-x-6 gap-y-3 rounded-lg border border-border/60 p-4 md:grid-cols-[11rem_minmax(0,1fr)]">
      <div class="flex flex-col gap-1">
        <Show when={props.label}>
          <span class="text-sm font-medium text-foreground">{props.label}</span>
        </Show>
        <span class="flex items-baseline gap-2">
          <span class="text-3xl font-semibold text-foreground tabular-nums">
            {usageLimitDisplayPercent(props.pool.remainingPercent, showUsed())}%
          </span>
          <span class="inline-flex items-center gap-2 text-sm text-muted-foreground">
            <span>{showUsed() ? "used" : "left"}</span>
            <Show when={props.pool.pace}>
              {(pace) => (
                <span role="img" aria-label={PACE[pace()].Label} data-tip={PACE[pace()].Label}>
                  <Dynamic component={PACE[pace()].Icon} class="size-3.5" />
                </span>
              )}
            </Show>
          </span>
        </span>
        <Show when={nextRefill()}>
          {(refill) => (
            <span class="text-xs text-muted-foreground tabular-nums">
              <span class="font-medium text-foreground">{`↻ +${refill().restoresPercent}%`}</span>
              {` in ${formatDuration(refill().at - props.now)}`}
            </span>
          )}
        </Show>
      </div>
      <PoolBar
        pool={props.pool}
        color={props.color}
        now={props.now}
        presentations={props.presentations}
      />
      <Show when={props.description}>
        <p class="m-0 text-xs text-muted-foreground md:col-span-2">{props.description}</p>
      </Show>
    </div>
  );
}

type IExternalLink = ReturnType<typeof collectExternalUsageLinks>[number];

const externalMessage = (link: IExternalLink) =>
  link.url === CHATGPT_USAGE_URL
    ? "T3 Code cannot show limits for ChatGPT connections. View your usage in ChatGPT, or use a Codex CLI subscription login to see limits here."
    : link.message;

function ManageUsageLink(props: { href: string }) {
  return (
    <a
      class={buttonVariants({ variant: "ghost-muted", size: "xs" })}
      href={props.href}
      target="_blank"
      rel="noreferrer"
    >
      Manage usage
      <ExternalLink class="size-3.5" />
    </a>
  );
}

function ExternalUsageInfo(props: { link: IExternalLink }) {
  const popover = createHoverPopover();
  const [button, setButton] = createSignal<HTMLButtonElement>();
  return (
    <>
      <Button
        ref={setButton}
        size="icon-micro"
        variant="ghost-muted"
        aria-haspopup="dialog"
        aria-expanded="false"
        aria-label={props.link.label}
        {...popover.trigger}
      >
        <Info class="size-3.5" />
      </Button>
      <Presence when={popover.isOpen() && button()}>
        {(anchor) => (
          <PopoverPopup
            {...popover.popup}
            anchor={anchor()}
            side="bottom"
            align="start"
            width="md"
            padding="compact"
            label={props.link.label}
          >
            <div class="flex flex-col items-start gap-1.5 text-xs">
              <p class="m-0 text-foreground">{externalMessage(props.link)}</p>
              <p class="m-0 break-words text-muted-foreground">{props.link.accounts.join(", ")}</p>
              <span class="-ms-2">
                <ManageUsageLink href={props.link.url} />
              </span>
            </div>
          </PopoverPopup>
        )}
      </Presence>
    </>
  );
}

function PoolSection(props: {
  pool: LimitPool;
  now: number;
  links: readonly IExternalLink[];
  presentations: LimitPresentations;
}) {
  return (
    <section class="flex flex-col gap-3">
      <div class="flex items-center gap-1">
        <h2 class="m-0 flex items-center gap-2 text-sm font-medium text-foreground">
          <ProviderIcon driver={props.pool.driver} size={16} />
          {driverLabel(props.pool.driver)}
        </h2>
        <For each={props.links} keyed={(link) => link.url}>
          {(link) => <ExternalUsageInfo link={link()} />}
        </For>
      </div>
      <For each={displayLimitWindows(props.pool)} keyed={(window) => `${window.kind}:${window.id}`}>
        {(window) => {
          const details = () =>
            props.pool.driver === "cursor"
              ? cursorUsageWindowDetails(window().id, props.pool)
              : undefined;
          return (
            <PoolWindowCard
              pool={window()}
              color={driverColor(props.pool.driver) ?? "var(--foreground)"}
              now={props.now}
              presentations={props.presentations}
              label={details() === undefined ? window().label : (details()?.label ?? null)}
              description={details()?.description}
            />
          );
        }}
      </For>
    </section>
  );
}

const windowResets = (window: LimitPoolWindow, now: number) =>
  window.members[0] === undefined ? "" : (formatResetsIn(window.members[0].window, now) ?? "");

/** Every instance's limits in one column, for a popover. */
export function LimitsSummary(props: { instances: readonly ILimitInstance[]; now: number }) {
  const showUsed = useShowUsed();
  return (
    <Show
      when={props.instances.length > 0}
      fallback={<p class="m-0 text-[0.8125rem] text-muted-foreground">No limits reported.</p>}
    >
      <div class="flex flex-col gap-3">
        <For each={props.instances}>
          {(instance) => (
            <section class="flex flex-col gap-2">
              <h2 class="m-0 flex items-center gap-1.5 text-[0.75rem] font-medium text-muted-foreground">
                <ProviderIcon
                  driver={instance.Pool.driver}
                  size={12}
                  badge={instance.Badge}
                  surface="var(--popover)"
                />
                {instance.Label}
              </h2>
              <For each={displayLimitWindows(instance.Pool)}>
                {(window) => (
                  <div class="flex flex-col gap-1">
                    <span class="flex items-baseline gap-2 text-[0.8125rem]">
                      <span class="min-w-0 flex-1 truncate">{window.label}</span>
                      <span class="font-medium tabular-nums">
                        {limitShare(window.remainingPercent, showUsed())}
                      </span>
                    </span>
                    <span class="block h-1.5 overflow-hidden rounded-full bg-muted">
                      <span
                        class="block h-full opacity-85"
                        style={{
                          width: `${usageLimitDisplayPercent(Math.max(0, window.remainingPercent), showUsed())}%`,
                          "background-color":
                            instance.Accent ??
                            driverColor(instance.Pool.driver) ??
                            "var(--primary)",
                        }}
                      />
                    </span>
                    <span class="text-[0.6875rem] text-muted-foreground">
                      {windowResets(window, props.now)}
                    </span>
                  </div>
                )}
              </For>
            </section>
          )}
        </For>
      </div>
    </Show>
  );
}

/** The Usage page's Limits tab: each provider's accounts pooled into one bar per window. */
export function UsageLimits(props: { config: ILimitSources }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const environmentMinute = useSelect(minute, environment);
  const showUsed = useShowUsed();
  // The minute clock only paces this: "resets in" reads the wall clock, as the header's popover does.
  const now = createMemo(() => Math.max(environmentMinute(), clockNow()));
  const presentations = createMemo(() =>
    limitPresentations(environmentState().EnvironmentId, environmentState().Label, props.config),
  );
  const pools = createMemo(() => collectLimitPools(collectLimitAccounts(presentations()), now()));
  const quotaSources = createMemo(() => collectHttpQuotaSources(presentations()));
  const notices = createMemo(() => collectLimitNotices(presentations()));
  const links = createMemo(() => collectExternalUsageLinks(presentations()));
  const unplacedLinks = () =>
    links().filter((link) => !pools().some((pool) => pool.driver === link.driver));
  return (
    <div class="flex flex-col gap-8">
      <Show
        when={
          pools().length === 0 &&
          notices().length === 0 &&
          links().length === 0 &&
          quotaSources().length === 0
        }
      >
        <p class="m-0 px-4 text-[0.8125rem] text-muted-foreground">
          No provider on the selected environments reports subscription limits.
        </p>
      </Show>
      <For each={pools()} keyed={(pool) => pool.driver}>
        {(pool) => (
          <PoolSection
            pool={pool()}
            now={now()}
            links={links().filter((link) => link.driver === pool().driver)}
            presentations={presentations()}
          />
        )}
      </For>
      <For each={quotaSources()} keyed={(source) => source.key}>
        {(source) => (
          <section class="space-y-3 rounded-xl border p-4">
            <h2 class="m-0 text-sm font-medium">{source().label}</h2>
            <For each={source().quotaAccounts ?? []} keyed={(account) => account.id}>
              {(account) => (
                <div class="space-y-1">
                  <h3 class="m-0 text-sm font-medium">{account().label}</h3>
                  <For each={account().windows} keyed={(window) => window.id}>
                    {(window) => {
                      const resetsIn = () => formatResetsIn(window(), now());
                      return (
                        <div class="flex justify-between gap-3 text-sm text-muted-foreground">
                          <span>{window().label}</span>
                          <span>
                            {limitShare(remainingPercent(window()), showUsed())}
                            {resetsIn() ? ` · ${resetsIn()}` : ""}
                          </span>
                        </div>
                      );
                    }}
                  </For>
                </div>
              )}
            </For>
          </section>
        )}
      </For>
      <For each={unplacedLinks()} keyed={(link) => `${link.driver}:${link.url}`}>
        {(link) => (
          <section class="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
            <div class="flex min-w-0 flex-1 items-center gap-3">
              <Show when={link().url === CHATGPT_USAGE_URL}>
                <ProviderIcon driver="codex" size={20} />
              </Show>
              <div class="min-w-0 space-y-1">
                <h2 class="m-0 text-sm font-medium">{link().label}</h2>
                <p class="m-0 text-xs break-words text-muted-foreground">
                  {link().accounts.join(", ")}
                </p>
                <Show when={externalMessage(link())}>
                  <p class="m-0 max-w-xl text-xs text-muted-foreground">
                    {externalMessage(link())}
                  </p>
                </Show>
              </div>
            </div>
            <ManageUsageLink href={link().url} />
          </section>
        )}
      </For>
      <Show when={notices().length > 0}>
        <Alert variant="warning" controlAlignment="first-line">
          <TriangleAlert />
          <For each={notices()}>
            {(notice) => <AlertTitle class="break-words">{notice}</AlertTitle>}
          </For>
        </Alert>
      </Show>
    </div>
  );
}
