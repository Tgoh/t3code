// Follows ThreadWorkspaceDialog in apps/web/src/components/chat/ThreadWorkspaceDialog.tsx.
import { textDirection } from "@t3tools/shared/textDirection";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, createUniqueId, For, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import { ProjectBadge } from "./brand";
import Environment from "./Environment";
import { MessageSquareDashed, Search } from "./icons";
import type { IWireThreadShell } from "./Infrastructure/wire";
import { isScratch, moveDestinations, moveThread } from "./moveThread";
import { Button } from "./ui/Button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  focusInput,
} from "./ui/Dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/InputGroup";
import { Radio, RadioGroup, RadioMark } from "./ui/RadioGroup";

const CARD =
  "flex w-full cursor-pointer items-center gap-3 rounded-lg border border-border p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-64";
const NO_PROJECT = "scratch";

function DestinationCard(props: {
  checked: boolean;
  disabled: boolean;
  onPick: () => void;
  children: JSX.Element;
}) {
  return (
    <Radio class={CARD} checked={props.checked} disabled={props.disabled} onPick={props.onPick}>
      <RadioMark checked={props.checked} />
      {props.children}
    </Radio>
  );
}

export function MoveThreadDialog(props: {
  thread: IWireThreadShell;
  /** The project picked at first, such as the folder the thread was dropped on. */
  projectId: string | null;
  onClose: () => void;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const moving = useInFlight(moveThread, () => environmentState());
  const formId = createUniqueId();
  const [search, setSearch] = createSignal("");
  const [picked, setPicked] = createSignal(untrack(() => props.projectId));
  const [error, setError] = createSignal<string | null>(null);
  const config = () => environmentState().Replica.Config;
  const projects = () => environmentState().Replica.Shell.Projects;
  const current = () => projects()[props.thread.projectId];
  const source = () => props.thread.worktreePath ?? current()?.workspaceRoot;
  const shown = createMemo(() => moveDestinations(config(), projects(), props.thread, search()));
  const showsNoProject = () => search().trim() === "" && !isScratch(config(), current());
  const destination = () => {
    if (picked() === NO_PROJECT) return showsNoProject() ? { ProjectId: null } : null;
    const project = shown().find((candidate) => candidate.id === picked());
    return project === undefined ? null : { ProjectId: project.id };
  };
  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    const target = destination();
    if (target === null || moving()) return;
    setError(null);
    const refusal = await dispatch(moveThread, environment, props.thread.id, target);
    if (typeof refusal === "string") setError(refusal);
    else props.onClose();
  };
  return (
    <Dialog
      onClose={() => {
        if (!moving()) props.onClose();
      }}
    >
      <DialogPopup class="max-h-[min(36rem,80dvh)]" initialFocus={focusInput}>
        <DialogHeader>
          <DialogTitle>Move thread to project</DialogTitle>
          <DialogDescription>
            The conversation stays with the thread. Files stay in their current folder. The next
            message and any scheduled tasks run in the new project.
          </DialogDescription>
          <InputGroup>
            <InputGroupAddon>
              <Search aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              type="text"
              role="searchbox"
              enterkeyhint="search"
              aria-label="Search projects"
              placeholder="Search projects"
              value={search()}
              disabled={moving()}
              onInput={(event) => setSearch(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || search() === "" || event.isComposing) return;
                event.preventDefault();
                event.stopPropagation();
                setSearch("");
              }}
            />
          </InputGroup>
        </DialogHeader>
        <DialogPanel>
          <form id={formId} class="flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
            <Show when={source()}>
              {(folder) => (
                <div class="flex flex-col gap-1 text-sm">
                  <div class="font-medium">Current folder</div>
                  <code class="block text-xs break-all text-muted-foreground">{folder()}</code>
                </div>
              )}
            </Show>
            <Show
              when={shown().length > 0 || showsNoProject()}
              fallback={
                <p role="status" class="text-sm text-muted-foreground">
                  No matching projects.
                </p>
              }
            >
              <RadioGroup aria-label="Destination project" class="flex flex-col gap-3">
                <For each={shown()}>
                  {(project) => (
                    <DestinationCard
                      checked={picked() === project.id}
                      disabled={moving()}
                      onPick={() => setPicked(project.id)}
                    >
                      <span class="min-w-0">
                        <span class="flex items-center gap-1.5 text-sm font-medium">
                          <ProjectBadge project={project} size={16} />
                          <span dir={textDirection(project.title)}>{project.title}</span>
                        </span>
                        <span class="block font-mono text-xs break-all text-muted-foreground">
                          {project.workspaceRoot}
                        </span>
                      </span>
                    </DestinationCard>
                  )}
                </For>
                <Show when={showsNoProject()}>
                  <DestinationCard
                    checked={picked() === NO_PROJECT}
                    disabled={moving()}
                    onPick={() => setPicked(NO_PROJECT)}
                  >
                    <span class="flex items-center gap-1.5 text-sm font-medium">
                      <MessageSquareDashed
                        aria-hidden="true"
                        class="size-4 shrink-0 text-icon-muted"
                      />
                      No project
                    </span>
                  </DestinationCard>
                </Show>
              </RadioGroup>
            </Show>
            <Show when={error()}>
              {(message) => (
                <p role="alert" class="text-sm text-destructive">
                  {message()}
                </p>
              )}
            </Show>
          </form>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={moving()} onClick={() => props.onClose()}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={moving() || destination() === null}>
            {moving() ? "Saving…" : "Move thread"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
