import { omit, Show } from "solid-js";
import { useEntity, useProvider, useSelect } from "treflex-solid";

import { ExternalLink } from "./icons";
import { PullRequestPanel } from "./PullRequestPanel";
import { Threadless } from "./PullRequestParts";
import { buttonVariants } from "./ui/Button";
import { type ILinkedLayer, WorkflowLinkedLayer } from "./WorkflowLinkedLayer";
import { runPaneOf, samePane } from "./workflowPane";
import { isWebUrl } from "./WorkflowParts";
import WorkflowsPage, { workflowInbox, workflowLinks } from "./WorkflowsPage";

// Follows WorkflowReferencePanel in apps/web/src/components/workflows/WorkflowReferences.tsx, and
// the reasons of WorkflowInbox.tsx.
/** A pull request the run touched, over the run or its question. */
export function WorkflowPullRequestPane(props: ILinkedLayer & { pullRequest: string }) {
  const page = useProvider(WorkflowsPage);
  const pageState = useEntity(page);
  const inbox = useSelect(workflowInbox, page);
  const links = useSelect(workflowLinks, page);
  const reference = () =>
    links().inApp.find((held) => samePane(runPaneOf(held), { PullRequest: props.pullRequest })) ??
    null;
  const url = () => {
    const held = reference()?.url ?? null;
    return isWebUrl(held) ? held : null;
  };
  const absent = () => {
    if (reference() !== null) return null;
    const runs = inbox().DetailRunIds.map((runId) => pageState().Details[runId]);
    const failed = runs.find((held) => held?.Error != null);
    if (failed !== undefined) return failed.Error;
    return runs.every((held) => held !== undefined && (held.Data !== null || held.Missing))
      ? "This run no longer lists it."
      : null;
  };
  return (
    <WorkflowLinkedLayer
      {...omit(props, "pullRequest")}
      actions={
        <Show when={url()}>
          {(href) => (
            <a
              href={href()}
              target="_blank"
              rel="noreferrer"
              aria-label="Open on the web"
              data-tip="Open on the web"
              class={buttonVariants({ size: "icon-xs", variant: "ghost" })}
            >
              <ExternalLink />
            </a>
          )}
        </Show>
      }
    >
      <Show
        when={pageState().PullRequest}
        keyed
        fallback={
          <p class="p-4 text-xs text-muted-foreground" role="status">
            {absent() ?? "Loading…"}
          </p>
        }
      >
        {(panel) => (
          <Threadless value={true}>
            <PullRequestPanel panel={panel} />
          </Threadless>
        )}
      </Show>
    </WorkflowLinkedLayer>
  );
}
