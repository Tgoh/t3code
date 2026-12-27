// Follows the shared pieces of DiagnosticsSettings.tsx, ExpandableText.tsx and
// ProcessSignalActions.tsx in apps/web/src/components/settings.
import type { JSX } from "@solidjs/web";
import type { ServerProcessSignal } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { createSignal, createUniqueId, For, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import DiagnosticsPage, {
  type IDiagnosticsKey,
  type ISignaledProcess,
  processKey,
  refreshDiagnostics,
  signalProcess,
} from "./DiagnosticsPage";
import { formatWindow } from "./diagnosticsFormat";
import { ChevronDown, ChevronRight, Info, TriangleAlert } from "./icons";
import { minute } from "./Infrastructure/clock";
import { relativeTime, relativeTimeAgo } from "./timestamps";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/AlertDialog";
import { Button, InlineButton } from "./ui/Button";
import { Presence } from "./ui/Presence";
import { RefreshIcon } from "./ui/RefreshIcon";
import { ScrollArea } from "./ui/ScrollArea";
import { Toggle, ToggleGroup } from "./ui/ToggleGroup";

export type ITone = "default" | "warning" | "danger";

const TONES: Record<ITone, string> = {
  default: "text-foreground",
  warning: "text-warning-foreground",
  danger: "text-destructive",
};
export const toneClass = (tone: ITone | undefined) => TONES[tone ?? "default"];

export function StatBlock(props: { label: string; value: string; tip?: string; tone?: ITone }) {
  return (
    <div class="min-w-0 border-border/60 px-4 py-3 sm:px-5">
      <div class="flex min-w-0 items-center gap-1.5 text-2xs font-medium uppercase tracking-widest text-muted-foreground/70">
        <span class="min-w-0 truncate">{props.label}</span>
        <Show when={props.tip}>
          <button
            type="button"
            class="cursor-pointer inline-flex size-3.5 shrink-0 items-center justify-center rounded-sm text-muted-foreground/60 hover:text-foreground"
            aria-label={`${props.label} details`}
            data-tip={props.tip}
          >
            <Info class="size-3" />
          </button>
        </Show>
      </div>
      <div
        class={`mt-1 truncate font-mono text-lg font-semibold tabular-nums ${toneClass(props.tone)}`}
      >
        {props.value}
      </div>
    </div>
  );
}

export function StatsGrid(props: { children: JSX.Element }) {
  return (
    <div class="relative grid grid-cols-2 sm:grid-cols-4">
      <span
        class="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-border/60"
        aria-hidden="true"
      />
      <span
        class="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-border/60 sm:hidden"
        aria-hidden="true"
      />
      <span
        class="pointer-events-none absolute inset-y-0 left-1/4 hidden w-px bg-border/60 sm:block"
        aria-hidden="true"
      />
      <span
        class="pointer-events-none absolute inset-y-0 left-3/4 hidden w-px bg-border/60 sm:block"
        aria-hidden="true"
      />
      {props.children}
    </div>
  );
}

export const EMPTY_ROW = "px-4 py-4 text-xs text-muted-foreground sm:px-5";
export const NUMBER_CELL = "px-3 py-2 text-right font-mono tabular-nums";

export interface IColumn {
  Title: string;
  /** The column's width class. */
  Width?: string;
  Right?: boolean;
}

/** A table of processes, whose header stays put while its rows scroll. */
export function ProcessTable(props: {
  columns: readonly IColumn[];
  /** The scroller's height and the table's least width. */
  maxHeight: string;
  minWidth: string;
  small?: boolean;
  empty: string | null;
  children: JSX.Element;
}) {
  return (
    <div class="border-t border-border/60">
      <ScrollArea
        chainVerticalScroll
        scrollFade
        hideScrollbars
        radius="none"
        class={`${props.maxHeight} w-full max-w-full`}
      >
        <table class={`w-full table-fixed text-left text-xs ${props.minWidth}`}>
          <colgroup>
            <For each={props.columns}>{(column) => <col class={column.Width} />}</For>
          </colgroup>
          <thead
            class={`sticky top-0 z-10 border-b border-border/60 bg-card uppercase tracking-widest ${
              props.small === true
                ? "text-3xs text-muted-foreground/65"
                : "text-2xs text-muted-foreground/70"
            }`}
          >
            <tr>
              <For each={props.columns}>
                {(column) => (
                  <th
                    class={`px-3 py-2 font-semibold first:px-4 first:sm:pl-5 last:sm:pr-5 ${column.Right === true ? "text-right" : ""}`}
                  >
                    {column.Title}
                  </th>
                )}
              </For>
            </tr>
          </thead>
          <tbody class="divide-y divide-border/50">
            <Show when={props.empty}>
              <tr>
                <td colspan={props.columns.length} class={EMPTY_ROW}>
                  {props.empty}
                </td>
              </tr>
            </Show>
            {props.children}
          </tbody>
        </table>
      </ScrollArea>
    </div>
  );
}

/** A table of trace results, or `empty` in its place while it has no rows. */
export function TraceTable(props: {
  columns: readonly IColumn[];
  minWidth?: string;
  empty: string | null;
  children: JSX.Element;
}) {
  const fixed = () => props.columns.some((column) => column.Width !== undefined);
  return (
    <Show when={props.empty === null} fallback={<div class={EMPTY_ROW}>{props.empty}</div>}>
      <ScrollArea
        radius="none"
        chainVerticalScroll
        scrollFade
        hideScrollbars
        class="w-full max-w-full"
      >
        <table
          class={`w-full text-left text-xs ${props.minWidth ?? "min-w-[640px]"} ${fixed() ? "table-fixed" : ""}`}
        >
          <Show when={fixed()}>
            <colgroup>
              <For each={props.columns}>{(column) => <col class={column.Width} />}</For>
            </colgroup>
          </Show>
          <thead class="border-b border-border/60 text-2xs uppercase tracking-widest text-muted-foreground/70">
            <tr>
              <For each={props.columns}>
                {(column) => (
                  <th
                    class={`whitespace-nowrap px-4 py-2.5 font-semibold first:sm:pl-5 last:sm:pr-5 ${fixed() ? "" : "last:w-px"}`}
                  >
                    {column.Title}
                  </th>
                )}
              </For>
            </tr>
          </thead>
          <tbody class="divide-y divide-border/60">{props.children}</tbody>
        </table>
      </ScrollArea>
    </Show>
  );
}

export function ExpandableText(props: { text: string; clamp?: string; label?: string }) {
  const id = createUniqueId();
  const [expanded, setExpanded] = createSignal(false);
  const canExpand = () => props.text.length > 180 || props.text.includes("\n");
  return (
    <div class="min-w-0">
      <div
        id={id}
        class={`whitespace-pre-wrap break-words ${
          !expanded() && canExpand() ? (props.clamp ?? "line-clamp-3") : ""
        }`}
      >
        {props.text}
      </div>
      <Show when={canExpand()}>
        <InlineButton
          aria-expanded={expanded() ? "true" : "false"}
          aria-controls={id}
          tone="muted"
          class="mt-1"
          onClick={() => setExpanded((held) => !held)}
        >
          {expanded() ? "Show less" : (props.label ?? "Show full error")}
        </InlineButton>
      </Show>
    </div>
  );
}

export function Failure(props: { message: string | null | undefined; warning?: boolean }) {
  return (
    <Show when={props.message}>
      <div
        class={`flex items-start gap-2 ${props.warning === true ? "text-warning-foreground" : "text-destructive"}`}
      >
        <TriangleAlert class="size-3.5 h-lh shrink-0" />
        <span>{props.message}</span>
      </div>
    </Show>
  );
}

export function Ago(props: { at: DateTime.Utc }) {
  const now = useSelect(minute, useProvider(DiagnosticsPage));
  return <>{relativeTimeAgo(DateTime.formatIso(props.at), now()).replaceAll(" ", "\u00a0")}</>;
}

export function LastRead(props: { at: DateTime.Utc | undefined; verb: string; waiting: string }) {
  const now = useSelect(minute, useProvider(DiagnosticsPage));
  const elapsed = () =>
    props.at === undefined ? "" : relativeTime(DateTime.formatIso(props.at), now());
  return (
    <Show
      when={props.at !== undefined}
      fallback={<span class="text-2xs text-muted-foreground/50">{props.waiting}</span>}
    >
      <span class="text-2xs text-muted-foreground/60">
        {props.verb}{" "}
        <Show when={elapsed() !== "now"} fallback="just now">
          <span class="font-mono tabular-nums">{elapsed()}</span> ago
        </Show>
      </span>
    </Show>
  );
}

export function RefreshButton(props: {
  read: IDiagnosticsKey;
  label: string;
  pending: boolean;
  micro?: boolean;
}) {
  const page = useProvider(DiagnosticsPage);
  const dispatch = useDispatch();
  return (
    <Button
      size={props.micro === true ? "icon-micro" : "icon-xs"}
      variant={props.micro === true ? "ghost" : "ghost-muted"}
      disabled={props.pending}
      aria-label={props.label}
      data-tip={props.label}
      onClick={() => void dispatch(refreshDiagnostics, page, props.read)}
    >
      <RefreshIcon class={props.micro === true ? "size-3" : ""} refreshing={props.pending} />
    </Button>
  );
}

export function WindowSelector(props: {
  label: string;
  windows: readonly { WindowMs: number }[];
  value: number;
  onSelect: (windowMs: number) => void;
}) {
  return (
    <ToggleGroup
      aria-label={props.label}
      variant="segmented"
      value={[String(props.value)]}
      onValueChange={(next) => {
        if (next[0] !== undefined) props.onSelect(Number(next[0]));
      }}
    >
      <For each={props.windows}>
        {(option) => (
          <Toggle value={String(option.WindowMs)}>{formatWindow(option.WindowMs)}</Toggle>
        )}
      </For>
    </ToggleGroup>
  );
}

/** A process's name at its depth in the tree, with a toggle where it has children. */
export function ProcessName(props: {
  name: string;
  command: string;
  depth: number;
  dot: string;
  label?: string;
  /** Left out where the tree doesn't fold. */
  fold?: { Open: boolean; onToggle: () => void } | null;
}) {
  return (
    <div
      class="grid min-w-0 grid-cols-[1.25rem_0.375rem_minmax(0,1fr)] items-center gap-2"
      style={{ "padding-left": `${props.depth * 10}px` }}
      aria-label={props.label}
    >
      <Show when={props.fold} fallback={<span class="size-5 shrink-0" aria-hidden="true" />}>
        {(fold) => (
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label={`${fold().Open ? "Collapse" : "Expand"} ${props.name}`}
            onClick={() => fold().onToggle()}
          >
            <Show when={fold().Open} fallback={<ChevronRight class="size-3.5" />}>
              <ChevronDown class="size-3.5" />
            </Show>
          </Button>
        )}
      </Show>
      <span class={`size-1.5 shrink-0 rounded-full ${props.dot}`} />
      <span
        dir="ltr"
        class="min-w-0 truncate font-medium text-foreground"
        data-tip={props.command}
        data-tip-variant="code"
      >
        {props.name}
      </span>
    </div>
  );
}

export const toggled = <T,>(held: readonly T[], value: T): T[] =>
  held.includes(value) ? held.filter((entry) => entry !== value) : [...held, value];

export function SignalButtons(props: {
  process: ISignaledProcess;
  allowed: boolean;
  onSignal: (process: ISignaledProcess, signal: ServerProcessSignal) => void;
}) {
  const pageState = useEntity(useProvider(DiagnosticsPage));
  const disabled = () =>
    !props.allowed || pageState().Signaling.includes(processKey(props.process));
  return (
    <div class="flex items-center justify-end gap-1.5">
      <InlineButton
        tone="muted"
        disabled={disabled()}
        aria-label="Send SIGINT"
        data-tip="Send SIGINT"
        onClick={() => props.onSignal(props.process, "SIGINT")}
      >
        INT
      </InlineButton>
      <InlineButton
        tone="destructive"
        disabled={disabled()}
        aria-label="Send SIGKILL"
        data-tip="Send SIGKILL"
        onClick={() => props.onSignal(props.process, "SIGKILL")}
      >
        KILL
      </InlineButton>
    </div>
  );
}

/**
 * Sends a signal, asking first for SIGKILL. The dialog belongs to the page, not the row, since a
 * process that exits takes its row away while the dialog is open.
 */
export function createSignalling() {
  const page = useProvider(DiagnosticsPage);
  const dispatch = useDispatch();
  const [confirming, setConfirming] = createSignal<ISignaledProcess | null>(null);
  const send = (process: ISignaledProcess, signal: ServerProcessSignal) =>
    void dispatch(signalProcess, page, { ...process }, signal);
  return {
    onSignal: (process: ISignaledProcess, signal: ServerProcessSignal) => {
      if (signal === "SIGKILL") setConfirming({ ...process });
      else send(process, signal);
    },
    Dialog: () => (
      <Presence when={confirming()}>
        {(process) => (
          <AlertDialog onClose={() => setConfirming(null)}>
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>Send SIGKILL to process {process().Pid}?</AlertDialogTitle>
                <AlertDialogDescription>
                  This cannot be handled by the process.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose variant="outline">Cancel</AlertDialogClose>
                <Button
                  variant="destructive"
                  onClick={() => {
                    const target = process();
                    setConfirming(null);
                    send(target, "SIGKILL");
                  }}
                >
                  Confirm
                </Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
        )}
      </Presence>
    ),
  };
}
