import type { JSX } from "@solidjs/web";
import { textDirection } from "@t3tools/shared/textDirection";
import { onSettled, Show } from "solid-js";

import { ArrowDown, ArrowLeft, ArrowUp, ChevronRight } from "./icons";
import { Button } from "./ui/Button";
import {
  CommandFooter,
  CommandInput,
  CommandItem,
  CommandPanel,
  CommandShortcut,
  type ICommandInputEndInset,
} from "./ui/Command";
import { Kbd, KbdGroup } from "./ui/Kbd";
import { PickerRowContent } from "./ui/PickerRowContent";

export const ITEM_ICON_CLASS = "size-4 text-icon-muted";

type IPanelSize = "list" | "tall-list" | "fill";
const PANEL_SIZE: Record<IPanelSize, string> = {
  list: "flex max-h-[min(28rem,70vh)] min-h-0 flex-col",
  "tall-list": "flex max-h-[min(34rem,76vh)] min-h-0 flex-col",
  fill: "flex min-h-0 flex-1 flex-col",
};

/** The input, panel and key-hint footer every palette view shares. */
export function CommandPaletteContent(props: {
  inputProps: Omit<Parameters<typeof CommandInput>[0], "startAddon" | "endInset">;
  startAddon?: JSX.Element;
  endInset?: ICommandInputEndInset;
  inputAccessory?: JSX.Element;
  footerActionLabel?: string | null;
  footerTrailing?: JSX.Element;
  showBackHint: boolean;
  escapeLabel?: string;
  /** "tall-list" suits rows that are all of one kind; "fill" takes a palette of fixed height. */
  panelSize?: IPanelSize;
  children: JSX.Element;
}) {
  let top!: HTMLDivElement;
  // The dialog focuses the input it opens with. A view that replaces another in it has to take
  // the focus the old view's input lost.
  onSettled(() => {
    const active = document.activeElement;
    if (active === document.body || active === top.closest("dialog"))
      top.querySelector("input")?.focus();
  });
  return (
    <>
      <div class="relative" ref={top}>
        <CommandInput
          {...props.inputProps}
          startAddon={props.startAddon}
          endInset={props.endInset}
        />
        {props.inputAccessory}
      </div>
      <CommandPanel class={PANEL_SIZE[props.panelSize ?? "list"]}>{props.children}</CommandPanel>
      <CommandFooter class="max-sm:flex-col max-sm:items-start">
        <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <KbdGroup>
            <Kbd>
              <ArrowUp />
            </Kbd>
            <Kbd>
              <ArrowDown />
            </Kbd>
            <span>Navigate</span>
          </KbdGroup>
          <Show when={props.footerActionLabel}>
            {(label) => (
              <KbdGroup>
                <Kbd>Enter</Kbd>
                <span>{label()}</span>
              </KbdGroup>
            )}
          </Show>
          <Show when={props.showBackHint}>
            <KbdGroup>
              <Kbd>Backspace</Kbd>
              <span>Back</span>
            </KbdGroup>
          </Show>
          <KbdGroup>
            <Kbd>Esc</Kbd>
            <span>{props.escapeLabel ?? "Close"}</span>
          </KbdGroup>
        </div>
        {props.footerTrailing}
      </CommandFooter>
    </>
  );
}

export function PaletteBackButton(props: { onClick: () => void }) {
  return (
    <button
      type="button"
      class="flex cursor-pointer items-center"
      aria-label="Back"
      onClick={() => props.onClick()}
    >
      <ArrowLeft />
    </button>
  );
}

/** The input's trailing submit button for the add-project, clone and new-project views. */
export function PaletteSubmitButton(props: {
  id: string;
  label: string;
  shortcutLabel: string;
  ariaLabel: string;
  disabled: boolean;
  onSubmit: () => void;
}) {
  return (
    <Button
      id={props.id}
      variant="outline"
      size="xs"
      class="absolute inset-e-2.5 top-1/2 -translate-y-1/2"
      aria-label={props.ariaLabel}
      data-tip={props.ariaLabel}
      data-tip-side="top"
      disabled={props.disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => props.onSubmit()}
    >
      <span>{props.label}</span>
      <KbdGroup class="pointer-events-none -me-0.5">
        <Kbd>{props.shortcutLabel}</Kbd>
      </KbdGroup>
    </Button>
  );
}

export function PaletteEmptyState(props: { message: string }) {
  return <div class="py-10 text-center text-sm text-muted-foreground">{props.message}</div>;
}

/** A row title in its own text's direction; `children` shows it marked up. */
export function PaletteTitle(props: { text: string; children?: JSX.Element }) {
  return (
    <span class="truncate" dir={textDirection(props.text)}>
      {props.children ?? props.text}
    </span>
  );
}

/** "New thread in <name>": the name truncates first, isolated in its own direction. */
export function PrefixedTitle(props: {
  prefix: string;
  name: string;
  prefixContent?: JSX.Element;
  nameContent?: JSX.Element;
}) {
  return (
    <span class="flex min-w-0" dir={textDirection(props.prefix)}>
      <span class="max-w-full shrink-0 truncate whitespace-pre">
        {props.prefixContent ?? props.prefix}
      </span>
      <bdi class="truncate" dir={textDirection(props.name)}>
        {props.nameContent ?? props.name}
      </bdi>
    </span>
  );
}

/** A result row: an icon, a title over an optional detail line, then its trailing parts. */
export function PaletteResultRow(props: {
  id: string;
  index: number;
  active: boolean;
  icon: JSX.Element;
  /** A `PaletteTitle` or `PrefixedTitle`. */
  title: JSX.Element;
  titleLeading?: JSX.Element;
  detail?: JSX.Element;
  /** At the row's far edge. */
  trailing?: JSX.Element;
  timestamp?: string | undefined;
  shortcut?: string | null;
  submenu?: boolean;
  tip?: string | undefined;
  onHover: () => void;
  onChoose: () => void;
}) {
  return (
    <CommandItem
      id={props.id}
      active={props.active}
      data-row={props.index}
      data-tip={props.tip}
      onMouseDown={(event) => event.preventDefault()}
      onPointerMove={() => {
        if (!props.active) props.onHover();
      }}
      onClick={() => props.onChoose()}
    >
      <PickerRowContent
        variant="palette"
        icon={props.icon}
        title={
          <>
            {props.titleLeading}
            {props.title}
          </>
        }
        description={props.detail}
      />
      {props.trailing}
      <Show when={props.timestamp}>
        <span class="min-w-12 shrink-0 text-right text-xs tabular-nums text-muted-foreground/70">
          {props.timestamp}
        </span>
      </Show>
      <Show when={props.shortcut}>{(label) => <CommandShortcut>{label()}</CommandShortcut>}</Show>
      <Show when={props.submenu}>
        <ChevronRight class="-me-0.5 ms-auto size-4 shrink-0 text-muted-foreground/70" />
      </Show>
    </CommandItem>
  );
}
