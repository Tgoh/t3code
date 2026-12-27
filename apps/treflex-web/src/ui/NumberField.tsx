import type { JSX } from "@solidjs/web";
import { omit } from "solid-js";

import { Minus, Plus } from "../icons";

const GROUP =
  "relative flex w-full justify-between rounded-lg border border-input bg-background not-dark:bg-clip-padding text-base text-foreground shadow-xs/5 ring-ring/24 transition-shadow before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-lg)-1px)] not-data-disabled:not-focus-within:not-aria-invalid:before:shadow-[0_1px_--theme(--color-black/4%)] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-inset has-aria-invalid:border-destructive/36 has-autofill:bg-foreground/4 focus-within:has-aria-invalid:border-destructive/64 focus-within:has-aria-invalid:ring-destructive/48 sm:text-sm dark:bg-input/32 dark:has-autofill:bg-foreground/8 dark:has-aria-invalid:ring-destructive/24 dark:not-data-disabled:not-focus-within:not-aria-invalid:before:shadow-[0_-1px_--theme(--color-white/6%)] sm:[&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='size-'])]:size-4.5 [&_svg]:pointer-events-none [&_svg]:shrink-0 [:focus-within,[aria-invalid=true]]:shadow-none";

const STEP =
  "relative flex shrink-0 cursor-pointer items-center justify-center px-[calc(--spacing(2.5)-1px)] transition-colors hover:bg-accent pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11";
const STEP_CORNERS = {
  decrement: "rounded-s-[calc(var(--radius-lg)-1px)]",
  increment: "rounded-e-[calc(var(--radius-lg)-1px)]",
};

const INPUT =
  "h-7.5 min-w-0 bg-transparent px-[calc(--spacing(2.5)-1px)] leading-7.5 tabular-nums outline-none [transition:background-color_5000000s_ease-in-out_0s] sm:h-6.5 sm:leading-6.5";
const INPUT_WIDTHS = {
  /** Fills the group, its number centred. */
  fill: "w-full grow text-center",
  /** As wide as its `size`, its number against the unit that follows. */
  size: "w-auto grow-0 text-right",
};

/** The small number field's look. The caller owns its text, steps and commits. */
export function NumberFieldGroup(props: { children: JSX.Element }) {
  return (
    <div class={GROUP} data-slot="number-field-group" role="group">
      {props.children}
    </div>
  );
}

export function NumberFieldStep(props: {
  direction: "decrement" | "increment";
  label: string;
  onStep: (button: HTMLButtonElement) => void;
}) {
  return (
    <button
      type="button"
      tabindex={-1}
      data-slot={`number-field-${props.direction}`}
      aria-label={props.label}
      class={`${STEP} ${STEP_CORNERS[props.direction]}`}
      // Pressing a step leaves focus in the field, so the field doesn't commit on its blur.
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => props.onStep(event.currentTarget)}
    >
      {props.direction === "decrement" ? <Minus /> : <Plus />}
    </button>
  );
}

export function NumberFieldInput(
  props: Omit<JSX.InputHTMLAttributes<HTMLInputElement>, "class" | "type" | "width"> & {
    width?: keyof typeof INPUT_WIDTHS;
  },
) {
  const rest = omit(props, "size", "width");
  return (
    <input
      type="text"
      inputmode="numeric"
      autocomplete="off"
      data-slot="number-field-input"
      {...rest}
      size={props.size ?? 5}
      class={`${INPUT} ${INPUT_WIDTHS[props.width ?? "size"]}`}
    />
  );
}
