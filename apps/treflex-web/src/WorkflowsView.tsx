import { Show, Switch, Match } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import { X } from "./icons";
import type { IAddressView } from "./Infrastructure/address";
import { openView, workflowsOn } from "./Settings";
import { SidebarToggle } from "./Sidebar";
import { Button } from "./ui/Button";
import { BREADCRUMB, CRUMB_TITLE, PageHeader } from "./ui/PageHeader";
import { Toggle, ToggleGroup } from "./ui/ToggleGroup";
import { DefinitionProblem, WorkflowInboxView } from "./WorkflowInboxView";
import { WorkflowsEmpty } from "./WorkflowParts";
import WorkflowsPage, { type IWorkflowsPage, workflowInbox } from "./WorkflowsPage";

// Follows apps/web/src/components/workflows/WorkflowsPage.tsx, without its definitions.

const GUIDE_URL = "https://github.com/pingdotgg/t3code/blob/main/docs/user/workflows.md";
const LINK = "cursor-pointer underline underline-offset-2 hover:text-foreground";

const runsView = (queue: boolean): IAddressView => ({
  Kind: "workflows",
  Queue: queue,
  Run: null,
  Detail: false,
  Env: null,
});

function WorkflowsViewBody() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const page = useProvider(WorkflowsPage);
  const pageState = useEntity(page);
  const inbox = useSelect(workflowInbox, page);
  const on = useSelect(workflowsOn, environment);
  const dispatch = useDispatch();
  const show = (view: IAddressView | null) => void dispatch(openView, environment, view);
  const away = () => {
    const view = environmentState().Local.View;
    const env = view?.Kind === "workflows" ? view.Env : null;
    return env === environmentState().EnvironmentId ? null : env;
  };
  const runs = () => away() === null && on() === true;
  const nothingYet = () => {
    const { Snapshot, NamedMissing } = inbox();
    return (
      !NamedMissing &&
      Snapshot !== null &&
      Snapshot.runs.length === 0 &&
      Snapshot.workflows.length === 0
    );
  };
  return (
    <div class="flex h-full min-h-0 min-w-0 flex-col bg-background">
      <PageHeader variant="page">
        <SidebarToggle />
        <div class={BREADCRUMB}>
          <h1 class={CRUMB_TITLE}>Workflows</h1>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <Show when={runs()}>
            <ToggleGroup
              aria-label="How to show workflows"
              value={[pageState().Queue ? "queue" : "all"]}
              onValueChange={([next]) => {
                if (next !== undefined && (next === "queue") !== pageState().Queue)
                  show(runsView(next === "queue"));
              }}
            >
              <Toggle value="queue">Needs you</Toggle>
              <Toggle value="all">All runs</Toggle>
            </ToggleGroup>
          </Show>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close workflows"
            data-tip="Close"
            onClick={() => show(null)}
          >
            <X />
          </Button>
        </div>
      </PageHeader>
      <Switch fallback={<WorkflowInboxView />}>
        <Match when={away()}>
          {(name) => (
            <WorkflowsEmpty title={`${name()} is not connected`}>
              This link is to a run on another server.{" "}
              <button type="button" class={LINK} onClick={() => show(runsView(false))}>
                Show this server's runs
              </button>
            </WorkflowsEmpty>
          )}
        </Match>
        <Match when={on() === null}>
          <p class="p-6 text-sm text-muted-foreground" role="status">
            Loading workflow runs…
          </p>
        </Match>
        <Match when={on() === false}>
          <WorkflowsEmpty title="Workflows are off">
            Turn them on for this server in{" "}
            <button
              type="button"
              class={LINK}
              onClick={() => show({ Kind: "settings", Page: "labs" })}
            >
              Settings → Labs
            </button>
            .
          </WorkflowsEmpty>
        </Match>
        <Match when={pageState().Error}>
          {(message) => (
            <WorkflowsEmpty title="Could not load workflow runs">{message()}</WorkflowsEmpty>
          )}
        </Match>
        <Match when={nothingYet()}>
          <div class="flex min-h-0 min-w-0 flex-1 flex-col">
            <DefinitionProblem />
            <WorkflowsEmpty title="No workflow runs yet">
              A workflow ties agents, code, schedules and questions to you into one run that
              survives restarts. Ask an agent to write one.{" "}
              <a href={GUIDE_URL} target="_blank" rel="noreferrer" class={LINK}>
                Read the guide
              </a>
            </WorkflowsEmpty>
          </div>
        </Match>
      </Switch>
    </div>
  );
}

export const WorkflowsView = (props: { state: IWorkflowsPage }) => (
  <WorkflowsPage value={props.state}>
    <WorkflowsViewBody />
  </WorkflowsPage>
);
