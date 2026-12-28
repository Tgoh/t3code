import type { JSX } from "@solidjs/web";
import { createContext, omit, Show, useContext } from "solid-js";

import { createRoving } from "./roving";

const Group = createContext<ReturnType<typeof createRoving>>();

/** One tab stop, whose arrow keys pick as they move, as Base UI's radio group. */
export function RadioGroup(
  props: Omit<
    JSX.HTMLAttributes<HTMLDivElement>,
    "role" | "onFocusIn" | "onKeyDown" | "children"
  > & {
    children: JSX.Element;
  },
) {
  const rest = omit(props, "children");
  const roving = createRoving({ orientation: () => "both", homeEnd: false });
  return (
    <div
      {...rest}
      role="radiogroup"
      onFocusIn={roving.onFocusIn}
      onKeyDown={(event) => {
        roving.onKeyDown(event);
        const { activeElement } = document;
        if (event.defaultPrevented && activeElement instanceof HTMLElement) activeElement.click();
      }}
    >
      <Group value={roving}>{props.children}</Group>
    </div>
  );
}

/** The circle a `Radio` with other content shows. */
export function RadioMark(props: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      class={`relative inline-flex size-4.5 shrink-0 items-center justify-center rounded-full border border-foreground/55 bg-background not-dark:bg-clip-padding sm:size-4 dark:bg-input/32 ${props.checked ? "shadow-none" : "shadow-xs/5"}`}
    >
      <Show when={props.checked}>
        <span class="-inset-px absolute flex items-center justify-center rounded-full bg-primary before:size-2 before:rounded-full before:bg-primary-foreground sm:before:size-1.5" />
      </Show>
    </span>
  );
}

export function Radio(props: {
  checked: boolean;
  disabled?: boolean;
  class: string;
  onPick: () => void;
  children: JSX.Element;
}) {
  const { attach, tabIndex } = useContext(Group).register({
    active: () => props.checked,
    disabled: () => props.disabled === true,
  });
  return (
    <button
      type="button"
      role="radio"
      ref={attach}
      tabindex={tabIndex()}
      aria-checked={props.checked ? "true" : "false"}
      disabled={props.disabled}
      class={props.class}
      onClick={() => props.onPick()}
    >
      {props.children}
    </button>
  );
}
