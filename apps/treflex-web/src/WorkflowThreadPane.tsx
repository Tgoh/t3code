import { Match, Switch } from "solid-js";
import { useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { ArrowLeft, Maximize2 } from "./icons";
import { useNavigation } from "./navigation";
import { EmbeddedThread } from "./ThreadView";
import { Button } from "./ui/Button";
import { Kbd } from "./ui/Kbd";
import WorkflowsPage from "./WorkflowsPage";

// Follows WorkflowThreadPane.tsx, and LinkedViewer in WorkflowInbox.tsx, in
// apps/web/src/components/workflows.
/** An agent's thread over its run or question, message box included, with the way back above it. */
export function WorkflowThreadPane(props: {
  threadId: string;
  /** What it covers, which Back returns to. */
  backTo: "run" | "question";
  /** Takes focus, so the thread can be read and tabbed through. */
  scrollRef: (element: HTMLDivElement) => void;
  onBack: () => void;
}) {
  const environmentState = useEntity(useProvider(Environment));
  const pageState = useEntity(useProvider(WorkflowsPage));
  const navigation = useNavigation();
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
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Open on its own page"
          data-tip="Open on its own page"
          onClick={() => navigation.goToThread(props.threadId)}
        >
          <Maximize2 />
        </Button>
      </div>
      <div
        ref={(element) => props.scrollRef(element)}
        role="region"
        tabindex={-1}
        aria-label="Linked item"
        class="flex min-h-0 flex-1 flex-col outline-none"
      >
        <Switch
          fallback={
            <p class="p-3 text-xs text-muted-foreground" role="status">
              Loading the thread…
            </p>
          }
        >
          <Match when={pageState().LostPane === props.threadId}>
            <p class="p-3 text-xs text-muted-foreground" role="status">
              This thread is no longer there.
            </p>
          </Match>
          <Match when={environmentState().Replica.OpenThreads[props.threadId]} keyed>
            {(thread) => <EmbeddedThread state={thread} />}
          </Match>
        </Switch>
      </div>
    </div>
  );
}
