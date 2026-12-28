import { formatFilePathForClipboard } from "@t3tools/client-runtime/media-actions";
import { AuthTerminalOperateScope, sessionGrantsScope } from "@t3tools/contracts";
import { createSignal, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useResource } from "treflex-solid";

import { copyText } from "./clipboard";
import Environment from "./Environment";
import { ArrowLeft, Undo2 } from "./icons";
import { definitionsView, workflowsView } from "./Infrastructure/address";
import { OpenFileItems } from "./OpenFileItems";
import { openView } from "./Settings";
import { rowConnection } from "./Shell";
import { newWorkflow } from "./stockWorkflows";
import { Button } from "./ui/Button";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { MenuItem, MenuPopup } from "./ui/Menu";
import { BREADCRUMB, CRUMB_SEPARATOR, CRUMB_TITLE } from "./ui/PageHeader";
import { Presence } from "./ui/Presence";
import { toastManager } from "./ui/toastStore";
import {
  definitionShown,
  deleteDefinition,
  dropDefinition,
  saveDefinition,
} from "./WorkflowDefinitions";
import WorkflowsPage from "./WorkflowsPage";

// Follows the breadcrumb in apps/web/src/components/workflows/WorkflowsPage.tsx, and what
// WorkflowDefinitionEditor.tsx puts in that header.

/** The workflow files' place in the address, and the open one as the editor has it. */
export function useDefinitions() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const pageState = useEntity(useProvider(WorkflowsPage));
  const stream = useResource(() => environmentState().Replica.Shell, "Shell/Stream");
  const dispatch = useDispatch();
  const view = () => {
    const held = environmentState().Local.View;
    return held?.Kind === "workflows" ? held : workflowsView();
  };
  const name = () => view().File;
  const canChange = () => sessionGrantsScope(environmentState().Session, AuthTerminalOperateScope);
  const offline = () =>
    stream.status().state !== "pending" && rowConnection(stream.status()) !== "connected";
  const shown = () => {
    const data = pageState().Files.Data;
    return definitionShown(
      data?.files.find((file) => file.name === name()),
      environmentState().Local.WorkflowDrafts[name() ?? ""],
      newWorkflow,
      data?.revision ?? null,
    );
  };
  const deleting = () => pageState().Deleting === name();
  const canSave = () =>
    pageState().Files.Data !== null &&
    canChange() &&
    !offline() &&
    !deleting() &&
    shown().Dirty &&
    !shown().Saving;
  const status = () => {
    if (pageState().Files.Data === null) return null;
    if (offline()) return "Not connected";
    if (!canChange()) return "Read-only";
    if (shown().Saving) return "Checking…";
    if (shown().Dirty) return "Unsaved changes";
    return shown().Running ? "Saved and running" : null;
  };
  return {
    view,
    name,
    status,
    canChange,
    offline,
    shown,
    deleting,
    canSave,
    open: (file: string | null) =>
      void dispatch(openView, environment, definitionsView(view(), file)),
    save: () => {
      const file = name();
      if (file !== null && canSave())
        void dispatch(saveDefinition, environment, file, shown().Start);
    },
  };
}

const CRUMB_BUTTON =
  "min-w-0 cursor-pointer truncate rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";
const SEPARATOR = `${CRUMB_SEPARATOR} in-[.sidebar-sheet]:mx-0`;
/** Left out on a phone while a file is open, so its name has the room. */
const WIDE = "in-[.sidebar-sheet]:hidden";

export function DefinitionsBreadcrumb() {
  const environment = useProvider(Environment);
  const pageState = useEntity(useProvider(WorkflowsPage));
  const dispatch = useDispatch();
  const definitions = useDefinitions();
  const [menu, setMenu] = createSignal<{ X: number; Y: number } | null>(null);
  const path = () => {
    const directory = pageState().Files.Data?.directory;
    return directory === undefined ? null : `${directory}/${definitions.name()}`;
  };
  const copyPath = (held: string) =>
    void copyText(formatFilePathForClipboard(held)).then((copied) => {
      if (copied) return;
      toastManager.add({
        type: "error",
        title: "Failed to copy path",
        description: "The browser refused the copy.",
      });
    });
  return (
    <nav aria-label="Workflows breadcrumb" class={BREADCRUMB}>
      <button
        type="button"
        class={`${CRUMB_BUTTON} ${definitions.name() === null ? "" : WIDE}`}
        onClick={() => {
          const { Run, Env } = definitions.view();
          void dispatch(openView, environment, workflowsView({ Run, Env }));
        }}
      >
        Workflows
      </button>
      <span class={`${SEPARATOR} ${definitions.name() === null ? "" : WIDE}`}>/</span>
      <Show when={definitions.name()} fallback={<h1 class={CRUMB_TITLE}>Definitions</h1>}>
        {(name) => (
          <>
            <button
              type="button"
              class={`${CRUMB_BUTTON} ${WIDE}`}
              onClick={() => definitions.open(null)}
            >
              Definitions
            </button>
            <span class={`${SEPARATOR} ${WIDE}`}>/</span>
            <span class="hidden in-[.sidebar-sheet]:block">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Back to definitions"
                onClick={() => definitions.open(null)}
              >
                <ArrowLeft />
              </Button>
            </span>
            <h1
              class={`${CRUMB_TITLE} min-w-10 flex-1`}
              onContextMenu={(event) => {
                if (path() === null) return;
                event.preventDefault();
                setMenu({ X: event.clientX, Y: event.clientY });
              }}
            >
              <span class="font-mono" dir="ltr" data-tip={name()}>
                {name()}
              </span>
              <span
                class="hidden truncate text-2xs leading-3 font-normal text-muted-foreground in-[.sidebar-sheet]:block"
                aria-hidden="true"
              >
                {definitions.status() === "Unsaved changes" ? "Unsaved" : definitions.status()}
              </span>
            </h1>
          </>
        )}
      </Show>
      <Presence when={menu()} keyed>
        {(at) => (
          <MenuPopup
            anchor={at()}
            side="bottom"
            align="start"
            sideOffset={0}
            label="File actions"
            onClose={() => setMenu(null)}
          >
            <Show when={path()}>
              {(held) => (
                <>
                  <MenuItem onClick={() => copyPath(held())}>Copy path</MenuItem>
                  <OpenFileItems path={held()} />
                </>
              )}
            </Show>
          </MenuPopup>
        )}
      </Presence>
    </nav>
  );
}

/** The open file's state, and what can be done with it. */
export function DefinitionActions() {
  const environment = useProvider(Environment);
  const pageState = useEntity(useProvider(WorkflowsPage));
  const dispatch = useDispatch();
  const definitions = useDefinitions();
  const [asking, setAsking] = createSignal<{ Drop: boolean; Name: string } | null>(null);
  const busy = () =>
    definitions.offline() || definitions.shown().Saving || pageState().Deleting !== null;
  const ask = (Drop: boolean) => {
    const Name = definitions.name();
    if (Name !== null) setAsking({ Drop, Name });
  };
  return (
    <Show when={definitions.name() !== null && pageState().Files.Data}>
      {(data) => (
        <>
          <span
            class="shrink-0 text-xs text-muted-foreground in-[.sidebar-sheet]:sr-only"
            role="status"
          >
            {definitions.status()}
          </span>
          <Show when={definitions.shown().Edited}>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Discard changes"
              data-tip="Discard changes"
              disabled={definitions.shown().Saving || definitions.deleting()}
              onClick={() => ask(true)}
            >
              <Undo2 />
            </Button>
          </Show>
          <Show when={definitions.canChange()}>
            <Show when={!data().single && !definitions.shown().Start.New}>
              <Button size="sm" variant="ghost" disabled={busy()} onClick={() => ask(false)}>
                Delete
              </Button>
            </Show>
            <Button size="sm" disabled={!definitions.canSave()} onClick={definitions.save}>
              Save
            </Button>
          </Show>
          <Presence when={asking()}>
            {(held) => (
              <ConfirmDialog
                question={
                  held().Drop
                    ? `Discard your changes to ${held().Name}?`
                    : `Delete ${held().Name}? The workflows it defines can no longer be started.`
                }
                action={held().Drop ? "Discard" : "Delete"}
                onConfirm={() =>
                  void dispatch(
                    held().Drop ? dropDefinition : deleteDefinition,
                    environment,
                    held().Name,
                  )
                }
                onClose={() => setAsking(null)}
              />
            )}
          </Presence>
        </>
      )}
    </Show>
  );
}
