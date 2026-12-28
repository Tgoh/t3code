import type { Marker } from "@pierre/diffs/edit";
import type { WorkflowDefinitionProblem } from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { SourceView } from "./fileSurface";
import { FileCodeCorner, Plus } from "./icons";
import { isSaveChord } from "./stockWorkflows";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { useDefinitions } from "./WorkflowDefinitionHeader";
import { dropDefinition, writeDefinition } from "./WorkflowDefinitions";
import { WorkflowsEmpty } from "./WorkflowParts";
import WorkflowsPage from "./WorkflowsPage";

// Follows apps/web/src/components/workflows/WorkflowDefinitionEditor.tsx.

const markersOf = (problems: readonly WorkflowDefinitionProblem[]): Marker[] =>
  problems.flatMap(({ line, message }) =>
    line === undefined
      ? []
      : [
          {
            start: { line: line - 1, character: 0 },
            end: { line: line - 1, character: Number.MAX_SAFE_INTEGER },
            severity: "error" as const,
            message,
            source: "workflows",
          },
        ],
  );

function ProblemList(props: { title: string; problems: readonly WorkflowDefinitionProblem[] }) {
  return (
    <div role="alert" class="shrink-0 border-b border-border bg-destructive/4 px-4 py-2 text-xs">
      <p class="font-medium text-destructive-foreground">{props.title}</p>
      <ul class="mt-1 max-h-32 space-y-1 overflow-auto text-muted-foreground">
        <For each={props.problems}>
          {(problem) => (
            <li class="wrap-anywhere whitespace-pre-wrap">
              <Show when={problem.line}>
                {(line) => <span class="font-mono text-foreground">Line {line()}: </span>}
              </Show>
              {problem.message}
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}

function DefinitionEditor(props: { name: string; path: string }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const definitions = useDefinitions();
  const shown = definitions.shown;
  const editable = createMemo(() => definitions.canChange() || shown().Edited);
  const problems = createMemo(() => shown().Problems);
  const markers = createMemo(() => markersOf(problems()));
  const editor = (onEdit?: (text: string) => Promise<void>) => (
    <SourceView
      name={props.path}
      text={shown().Text}
      wrap={false}
      revealLine={null}
      revealId={0}
      revealedId={null}
      onRevealed={() => {}}
      positionKey={`workflow:${props.path}`}
      onEdit={onEdit}
      markers={markers()}
    />
  );
  return (
    <div
      class="flex min-h-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.isComposing) return;
        if (!isSaveChord(event, isMacPlatform(navigator.platform))) return;
        event.preventDefault();
        if (!event.repeat) definitions.save();
      }}
    >
      <Show when={shown().Stale}>
        <div
          role="status"
          class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border px-4 py-2 text-xs"
        >
          <span class="min-w-48 flex-1 text-muted-foreground">
            The file changed on disk while you were editing. Saving replaces that change.
          </span>
          <Button
            size="xs"
            variant="outline"
            disabled={shown().Saving}
            onClick={() => void dispatch(dropDefinition, environment, props.name)}
          >
            Load the file and drop my changes
          </Button>
        </div>
      </Show>
      <Show when={shown().OnDisk.length > 0 && problems().length === 0}>
        <ProblemList
          title="The file on disk does not load. The last version that did keeps running."
          problems={shown().OnDisk}
        />
      </Show>
      <Show when={problems().length > 0}>
        <ProblemList
          title={
            shown().Written
              ? "Saved, but it does not run yet."
              : "Not saved. Nothing changed on the server."
          }
          problems={problems()}
        />
      </Show>
      <Show when={shown().Failure}>
        {(message) => <ProblemList title="Could not save" problems={[{ message: message() }]} />}
      </Show>
      <div class="flex min-h-0 flex-1 flex-col bg-code">
        <Show when={editable()} fallback={editor()}>
          {editor((text) =>
            dispatch(writeDefinition, environment, props.name, text, shown().Start),
          )}
        </Show>
      </div>
    </div>
  );
}

function NewFile(props: { onCreate: (name: string) => void }) {
  const [naming, setNaming] = createSignal<string | null>(null);
  return (
    <Show
      when={naming() !== null}
      fallback={
        <Button size="sm" variant="outline" onClick={() => setNaming("")}>
          <Plus />
          New file
        </Button>
      }
    >
      <form
        class="flex items-center gap-1 in-[.sidebar-sheet]:grow"
        onSubmit={(event) => {
          event.preventDefault();
          const wanted = naming()?.trim() ?? "";
          if (wanted === "") return;
          setNaming(null);
          props.onCreate(/\.(ts|mts|js|mjs)$/.test(wanted) ? wanted : `${wanted}.ts`);
        }}
      >
        <Input
          ref={(element: HTMLInputElement) => queueMicrotask(() => element.focus())}
          dir="ltr"
          size="sm"
          aria-label="File name"
          placeholder="release.ts"
          autocapitalize="off"
          autocomplete="off"
          spellcheck={false}
          value={naming() ?? ""}
          onInput={(event) => setNaming(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setNaming(null);
          }}
        />
        <Button size="sm" type="submit" variant="outline">
          Create
        </Button>
      </form>
    </Show>
  );
}

function DefinitionList() {
  const environmentState = useEntity(useProvider(Environment));
  const pageState = useEntity(useProvider(WorkflowsPage));
  const definitions = useDefinitions();
  const data = () => pageState().Files.Data;
  const unsaved = (name: string) => {
    const edit = environmentState().Local.WorkflowDrafts[name];
    return edit !== undefined && edit.Text !== null;
  };
  const rows = createMemo(() => {
    const files = (data()?.files ?? []).map(({ name, workflows, problems }) => ({
      Name: name,
      Detail:
        workflows.length === 0
          ? "Defines no workflows"
          : workflows.map((tag) => tag.replace(/@\d+$/, "")).join(", "),
      Broken: problems.length > 0,
    }));
    const missing = Object.keys(environmentState().Local.WorkflowDrafts)
      .filter((name) => unsaved(name) && !files.some((file) => file.Name === name))
      .map((name) => ({ Name: name, Detail: "Not on the server", Broken: false }));
    return [...files, ...missing];
  });
  return (
    <div class="min-h-0 flex-1 overflow-auto">
      <div class="mx-auto w-full max-w-3xl space-y-3 p-4 sm:p-6">
        <div class="flex flex-wrap items-start gap-3">
          <p class="min-w-48 flex-1text-xs wrap-anywhere text-muted-foreground">
            Every file in <code class="font-mono text-foreground">{data()?.directory}</code> defines
            workflows. A change to one is picked up without a restart.
          </p>
          <Show when={data()?.single === false && definitions.canChange()}>
            <NewFile onCreate={definitions.open} />
          </Show>
        </div>
        <Show
          when={rows().length > 0}
          fallback={
            <p class="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              No workflows yet. Make the first file here, or ask an agent to write one in that
              folder.
            </p>
          }
        >
          <ul class="divide-y divide-border rounded-lg border border-border">
            <For each={rows()} keyed={(row) => row.Name}>
              {(row) => (
                <li>
                  <button
                    type="button"
                    class="flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-start hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none"
                    onClick={() => definitions.open(row().Name)}
                  >
                    <FileCodeCorner class="size-4 shrink-0 text-muted-foreground" />
                    <span class="min-w-0 flex-1">
                      <span class="block truncate font-mono text-sm">{row().Name}</span>
                      <span class="block truncate text-xs text-muted-foreground">
                        {row().Detail}
                      </span>
                    </span>
                    <Show when={unsaved(row().Name)}>
                      <span class="shrink-0 text-xs text-muted-foreground">Unsaved changes</span>
                    </Show>
                    <Show when={row().Broken}>
                      <span class="shrink-0 text-xs font-medium text-destructive-foreground">
                        Does not load
                      </span>
                    </Show>
                  </button>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </div>
    </div>
  );
}

/** The files that define the server's workflows: the list of them, or the open one in an editor. */
export default function WorkflowDefinitionsView() {
  const pageState = useEntity(useProvider(WorkflowsPage));
  const definitions = useDefinitions();
  const refusal = () => pageState().Refusal;
  const problems = () => refusal()?.Problems ?? pageState().Files.Data?.problems ?? [];
  const path = () => {
    const directory = pageState().Files.Data?.directory;
    const name = definitions.name();
    return directory === undefined || name === null
      ? null
      : { Name: name, Path: `${directory}/${name}` };
  };
  const pathKey = createMemo(() => path()?.Path);
  return (
    <Show
      when={pageState().Files.Data !== null}
      fallback={
        <Switch
          fallback={
            <p class="p-6 text-sm text-muted-foreground" role="status">
              Loading the workflow files…
            </p>
          }
        >
          <Match when={pageState().Files.Error}>
            {(message) => (
              <WorkflowsEmpty title="Could not read the workflow files">{message()}</WorkflowsEmpty>
            )}
          </Match>
        </Switch>
      }
    >
      <div class="flex min-h-0 flex-1 flex-col">
        <Show when={definitions.offline()}>
          <div
            role="status"
            class="shrink-0 border-b border-border px-4 py-2 text-xs text-muted-foreground"
          >
            The server is not connected. What you write here stays, and can be saved once it is
            back.
          </div>
        </Show>
        <Show when={!definitions.offline() && pageState().Files.Error}>
          {(message) => (
            <ProblemList
              title="Could not read the workflow files"
              problems={[{ message: message() }]}
            />
          )}
        </Show>
        <Show when={problems().length > 0}>
          <ProblemList
            title={
              refusal() === null
                ? "These files do not fit together. What ran before keeps running."
                : refusal()?.Deleted
                  ? "Deleted, but what runs has not caught up yet."
                  : "Not deleted. Nothing changed on the server."
            }
            problems={problems()}
          />
        </Show>
        <Show when={pathKey()} keyed fallback={<DefinitionList />}>
          {(held) => <DefinitionEditor name={definitions.name()!} path={held} />}
        </Show>
      </div>
    </Show>
  );
}
