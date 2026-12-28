import { Match, omit, Switch } from "solid-js";
import { useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { Maximize2 } from "./icons";
import { useNavigation } from "./navigation";
import { EmbeddedThread } from "./ThreadView";
import { Button } from "./ui/Button";
import { type ILinkedLayer, WorkflowLinkedLayer } from "./WorkflowLinkedLayer";
import WorkflowsPage from "./WorkflowsPage";

// Follows apps/web/src/components/workflows/WorkflowThreadPane.tsx.
/** An agent's thread over its run or question, message box included. */
export function WorkflowThreadPane(props: ILinkedLayer & { threadId: string }) {
  const environmentState = useEntity(useProvider(Environment));
  const pageState = useEntity(useProvider(WorkflowsPage));
  const navigation = useNavigation();
  return (
    <WorkflowLinkedLayer
      {...omit(props, "threadId")}
      actions={
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Open on its own page"
          data-tip="Open on its own page"
          onClick={() => navigation.goToThread(props.threadId)}
        >
          <Maximize2 />
        </Button>
      }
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
    </WorkflowLinkedLayer>
  );
}
