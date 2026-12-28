import type { JSX } from "@solidjs/web";
import { omit } from "solid-js";

const BASE =
  "flex flex-none items-center gap-3 bg-background pl-5 in-[.sidebar-collapsed]:pl-(--workspace-controls-left) in-[.sidebar-sheet]:gap-1 in-[.sidebar-sheet]:pr-[calc(8px+env(safe-area-inset-right))] in-[.sidebar-sheet]:pl-(--workspace-controls-left)";

const VARIANTS = {
  thread: "h-(--workspace-topbar-height) pr-[calc(13px+env(safe-area-inset-right))]",
  page: "h-12 border-b border-border pr-[calc(0.5rem+env(safe-area-inset-right))]",
};

/** The bar across the top of the main column: a thread's, or a page's such as settings or usage. */
export function PageHeader(
  props: JSX.HTMLAttributes<HTMLElement> & { variant?: keyof typeof VARIANTS },
) {
  const rest = omit(props, "variant", "class");
  return (
    <header
      data-chat-header={props.variant === "page" ? undefined : ""}
      {...rest}
      class={`${BASE} ${VARIANTS[props.variant ?? "thread"]}${props.class ? ` ${props.class}` : ""}`}
    />
  );
}

export const BREADCRUMB =
  "flex min-w-0 flex-1 items-center gap-1.5 text-[0.875rem] leading-5 font-medium";
export const CRUMB_TITLE = "m-0 min-w-0 truncate [font:inherit]";
export const CRUMB_MUTED =
  "max-w-40 flex-none truncate text-muted-foreground in-[.sidebar-sheet]:max-w-24";
export const CRUMB_SEPARATOR = "mx-1.5 font-normal text-muted-foreground";
