import type { JSX } from "@solidjs/web";

import { AgentElapsed } from "./AgentElapsed";
import { cleanupRef } from "./ui/cleanupRef";

// Follows ThreadNowLine in apps/web/src/components/chat/ThreadNow.tsx.
/** One line of what the thread is doing now: icon, text, then a timer and buttons. */
export function ThreadNowLine(props: {
  kind: string;
  icon: JSX.Element;
  children: JSX.Element;
  actions: JSX.Element;
  since: string | null;
  /** Announces the text when the line appears, for what needs the user. */
  alert?: boolean;
  open?: boolean;
  onCutOff?: (cutOff: boolean) => void;
}) {
  const measure = cleanupRef((text: HTMLSpanElement) => {
    const observer = new ResizeObserver(() =>
      props.onCutOff?.(text.scrollWidth > text.clientWidth),
    );
    observer.observe(text);
    return () => observer.disconnect();
  });
  return (
    <div
      class="flex w-full min-w-0 items-baseline gap-1.5 px-1 pb-2 text-xs text-muted-foreground data-open:pb-0.5 [&_svg]:size-3.5 [&_svg]:shrink-0 pointer-coarse:[&_[data-slot=inline-button]]:relative pointer-coarse:[&_[data-slot=inline-button]]:after:absolute pointer-coarse:[&_[data-slot=inline-button]]:after:-inset-x-1.5 pointer-coarse:[&_[data-slot=inline-button]]:after:-inset-y-3.5"
      data-thread-now={props.kind}
      data-open={props.open ? "" : undefined}
    >
      <span aria-hidden="true" class="flex size-3.5 shrink-0 items-center self-center">
        {props.icon}
      </span>
      {/* The timer stays outside the alert, or every tick would be announced. */}
      <span
        role={props.alert ? "alert" : undefined}
        dir="auto"
        class="min-w-0 truncate"
        ref={measure}
      >
        {props.children}
      </span>
      <span class="ms-1.5 flex shrink-0 items-baseline gap-2.5">
        {props.since === null ? null : (
          <span class="tabular-nums">
            <AgentElapsed
              agent={{ Status: "running", StartedAt: props.since, CompletedAt: null }}
              full
            />
          </span>
        )}
        {props.actions}
      </span>
    </div>
  );
}

export function ThreadNowDetail(props: { children: JSX.Element }) {
  return (
    <>
      {" "}
      <span class="ms-0.5 text-muted-foreground/60 light:text-muted-foreground/80">
        {props.children}
      </span>
    </>
  );
}
