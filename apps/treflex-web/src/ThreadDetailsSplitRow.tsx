import type { JSX } from "@solidjs/web";

import { ChevronDown } from "./icons";
import { ACTION, LABEL, ROW_BASE } from "./threadDetailsStyles";
import { openMenuFromKeys } from "./ui/Menu";

export interface IMenuAnchor {
  /** The row the menu opens under, as wide as it. */
  Row: HTMLElement;
  Trigger: HTMLElement;
}

/** A row that runs its action, with a button at its end for the others. */
export function SplitRow(props: {
  label: string;
  icon: JSX.Element;
  disabled?: boolean;
  tip?: string | undefined;
  menuLabel: string;
  menuDisabled?: boolean;
  onRun: (anchor: IMenuAnchor) => void;
  onMenu: (anchor: IMenuAnchor) => void;
}) {
  let group!: HTMLDivElement;
  return (
    <div
      class="group/split flex w-full items-center rounded-[8px] hover:bg-[color-mix(in_srgb,var(--foreground)_3.5%,transparent)]"
      role="group"
      ref={group}
    >
      <button
        class={`${ROW_BASE} ${ACTION} w-full flex-1 rounded-[8px_0_0_8px] px-2.5 py-0`}
        aria-disabled={props.disabled === true ? "true" : undefined}
        data-tip={props.tip}
        onClick={(event) => {
          if (props.disabled !== true) props.onRun({ Row: group, Trigger: event.currentTarget });
        }}
      >
        {props.icon}
        <span class={LABEL}>{props.label}</span>
      </button>
      <span
        class="h-4 w-px flex-none bg-transparent group-hover/split:bg-[color-mix(in_srgb,var(--border)_65%,transparent)] group-has-[[data-popup-open]]/split:bg-[color-mix(in_srgb,var(--border)_65%,transparent)]"
        aria-hidden="true"
      />
      <button
        class={`${ROW_BASE} ${ACTION} w-8 justify-center rounded-[0_8px_8px_0] p-0`}
        aria-label={props.menuLabel}
        aria-haspopup="menu"
        aria-expanded="false"
        disabled={props.menuDisabled === true}
        onClick={(event) => props.onMenu({ Row: group, Trigger: event.currentTarget })}
        onKeyDown={(event) => {
          const trigger = event.currentTarget;
          openMenuFromKeys(event, () => props.onMenu({ Row: group, Trigger: trigger }));
        }}
      >
        <ChevronDown />
      </button>
    </div>
  );
}
