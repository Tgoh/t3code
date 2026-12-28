import type { JSX } from "@solidjs/web";

import { ArrowLeft } from "./icons";
import { Button } from "./ui/Button";
import { Kbd } from "./ui/Kbd";

export interface ILinkedLayer {
  /** What it covers, which Back returns to. */
  backTo: "run" | "question";
  /** Takes focus, so the item can be read and tabbed through. */
  scrollRef: (element: HTMLDivElement) => void;
  onBack: () => void;
}

// Follows LinkedViewer in apps/web/src/components/workflows/WorkflowInbox.tsx.
/** Something of a run's over the run or its question, with the way back above it. */
export function WorkflowLinkedLayer(
  props: ILinkedLayer & {
    /** Buttons that open the item elsewhere. */
    actions: JSX.Element;
    children: JSX.Element;
  },
) {
  return (
    <div
      data-linked-layer
      data-side-pane
      class="absolute inset-0 isolate z-20 flex flex-col bg-background"
    >
      <div class="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2">
        <Button size="compact" variant="ghost" onClick={() => props.onBack()}>
          <ArrowLeft aria-hidden="true" />
          {props.backTo === "run" ? "Back to run" : "Back to question"}
          <Kbd>Esc</Kbd>
        </Button>
        <span class="flex-1" />
        {props.actions}
      </div>
      <div
        ref={(element) => props.scrollRef(element)}
        role="region"
        tabindex={-1}
        aria-label="Linked item"
        class="flex min-h-0 flex-1 flex-col outline-none"
      >
        {props.children}
      </div>
    </div>
  );
}
