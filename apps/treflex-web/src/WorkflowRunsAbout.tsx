import {
  allWorkflowRunNodes,
  groupWorkflowRuns,
  readWorkflowQuestion,
  workflowRunsAboutPullRequest,
} from "@t3tools/client-runtime/workflows";
import type {
  ProjectId as IProjectId,
  WorkflowRunsAbout as IRunsAbout,
  WorkflowRunsAboutInput,
} from "@t3tools/contracts";
import { createMemo, For, onSettled, Show, untrack } from "solid-js";
import { action, attempt, type Entity, open, type OpenGenerator } from "treflex";
import { createProvider, useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import { viewHref, workflowsView } from "./Infrastructure/address";
import type { IPullRequestReference } from "./Infrastructure/pullRequests";
import { ServerError } from "./Infrastructure/serverError";
import { workflowRunsAboutEffect } from "./Infrastructure/workflows";
import { isPlainClick } from "./Markdown";
import { openView, workflowsOn } from "./Settings";
import { WorkflowChip, WorkflowStateWord } from "./WorkflowParts";

interface IItemRuns extends Entity<IItemRuns> {
  EnvironmentId: string;
  Item: WorkflowRunsAboutInput;
  Runs: IRunsAbout | null;
}

const ItemRuns = createProvider<IItemRuns>("WorkflowItemRuns", { component: true });

const readRuns = action(function* readRuns(draft: IItemRuns): OpenGenerator {
  const [failure, runs] = yield* attempt(
    open(workflowRunsAboutEffect({ EnvironmentId: draft.EnvironmentId, Item: { ...draft.Item } })),
    ServerError,
  );
  if (!failure) draft.Runs = runs;
});

// Follows apps/web/src/components/workflows/WorkflowRunsAbout.tsx.
/** The workflow runs about a pull request or that touched it, on its own view. */
export const WorkflowRunsAbout = (props: { reference: IPullRequestReference; url: string }) => (
  <WorkflowRunsAboutItem
    item={workflowRunsAboutPullRequest(
      {
        projectId: props.reference.ProjectId as IProjectId,
        host: props.reference.Host,
        repository: props.reference.Repository,
        number: props.reference.Number,
      },
      props.url,
    )}
  />
);

/** The workflow runs about a pull request or issue, or that touched it. */
export function WorkflowRunsAboutItem(props: { item: WorkflowRunsAboutInput }) {
  const on = useSelect(workflowsOn, useProvider(Environment));
  return (
    <Show when={on() === true}>
      <Runs item={props.item} />
    </Show>
  );
}

function Runs(props: { item: WorkflowRunsAboutInput }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const held = useProvider(ItemRuns, () =>
    untrack(() => ({
      EnvironmentId: environmentState().EnvironmentId,
      Item: props.item,
      Runs: null,
    })),
  );
  const heldState = useEntity(held);
  onSettled(() => void dispatch(readRuns, held));
  const nodes = createMemo(() => {
    const runs = heldState().Runs;
    return runs === null
      ? []
      : allWorkflowRunNodes(groupWorkflowRuns([], runs.runs, runs.questions));
  });
  return (
    <Show when={nodes().length > 0}>
      <section class="mt-3 space-y-1">
        <h3 class="text-xs font-medium text-muted-foreground">Workflow runs</h3>
        <ul class="space-y-0.5">
          <For each={nodes()} keyed={(node) => node.run.runId}>
            {(node) => {
              const view = () => workflowsView({ Run: node().run.runId });
              return (
                <li>
                  <a
                    href={viewHref(view())}
                    class="flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-xs hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset focus-visible:outline-none"
                    onClick={(event) => {
                      if (!isPlainClick(event)) return;
                      event.preventDefault();
                      void dispatch(openView, environment, view());
                    }}
                  >
                    <WorkflowChip name={node().run.workflow} />
                    <span dir="auto" class="min-w-0 flex-1 truncate text-foreground">
                      {node().run.title}
                    </span>
                    <Show when={node().questions[0]}>
                      {(question) => (
                        <span dir="auto" class="max-w-1/2 min-w-0 truncate text-muted-foreground">
                          {readWorkflowQuestion(question()).title}
                        </span>
                      )}
                    </Show>
                    <WorkflowStateWord node={node()} />
                  </a>
                </li>
              );
            }}
          </For>
        </ul>
      </section>
    </Show>
  );
}
