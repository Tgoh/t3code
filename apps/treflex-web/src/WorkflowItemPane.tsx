import { omit, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import { ExternalLink, Maximize2 } from "./icons";
import type { IAddressView } from "./Infrastructure/address";
import { IssuePanel } from "./IssuePanel";
import { PullRequestPanel } from "./PullRequestPanel";
import { Threadless } from "./PullRequestParts";
import { openView } from "./Settings";
import { Button, buttonVariants } from "./ui/Button";
import { type ILinkedLayer, WorkflowLinkedLayer } from "./WorkflowLinkedLayer";
import { type IRunPane, runPaneOf, samePane } from "./workflowPane";
import { isWebUrl } from "./WorkflowParts";
import WorkflowsPage, { workflowInbox, workflowLinks } from "./WorkflowsPage";

// Follows WorkflowReferencePanel in apps/web/src/components/workflows/WorkflowReferences.tsx, and
// the reasons of WorkflowInbox.tsx.
/** A pull request or issue the run touched, over the run or its question. */
export function WorkflowItemPane(
  props: ILinkedLayer & { pane: Exclude<IRunPane, { ThreadId: string }> },
) {
  const page = useProvider(WorkflowsPage);
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const pageState = useEntity(page);
  const inbox = useSelect(workflowInbox, page);
  const links = useSelect(workflowLinks, page);
  const reference = () =>
    links().inApp.find((held) => samePane(runPaneOf(held), props.pane)) ?? null;
  const url = () => {
    const held = reference()?.url ?? null;
    return isWebUrl(held) ? held : null;
  };
  const ownPage = (): IAddressView | null => {
    const { Issue, PullRequest } = pageState();
    if ("Issue" in props.pane) return Issue && { Kind: "issues", Selected: { ...Issue.Reference } };
    return PullRequest && { Kind: "pulls", Selected: { ...PullRequest.Reference } };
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
  const waiting = () => (
    <p class="p-4 text-xs text-muted-foreground" role="status">
      {absent() ?? "Loading…"}
    </p>
  );
  return (
    <WorkflowLinkedLayer
      {...omit(props, "pane")}
      actions={
        <>
          <Show when={ownPage()}>
            {(view) => (
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Open on its own page"
                data-tip="Open on its own page"
                onClick={() => void dispatch(openView, environment, view())}
              >
                <Maximize2 />
              </Button>
            )}
          </Show>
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
        </>
      }
    >
      <Threadless value={true}>
        <Show
          when={"Issue" in props.pane}
          fallback={
            <Show when={pageState().PullRequest} keyed fallback={waiting()}>
              {(panel) => <PullRequestPanel panel={panel} />}
            </Show>
          }
        >
          <Show when={pageState().Issue} keyed fallback={waiting()}>
            {(panel) => <IssuePanel panel={panel} />}
          </Show>
        </Show>
      </Threadless>
    </WorkflowLinkedLayer>
  );
}
