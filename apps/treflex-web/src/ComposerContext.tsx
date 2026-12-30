import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";
import { useEntity, useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import { draftWorkspace } from "./newThreadWorkspace";
import ThreadDetails from "./ThreadDetails";
import { createBranchPicker } from "./ThreadDetailsBranches";
import { WorkspaceControl } from "./ThreadDetailsWorkspace";
import ThreadSession from "./ThreadSession";
import { raisesKeyboard } from "./ui/touch";

const CONTROL_BASE =
  "inline-flex h-6 min-w-0 items-center gap-1.5 rounded-md border-0 bg-transparent px-2 py-0 text-[0.75rem] [&>svg]:size-3.5 [&>svg]:flex-none";
// The picture is small, so a finger gets a target around it.
const TOUCH_TARGET =
  "pointer-coarse:after:absolute pointer-coarse:after:top-1/2 pointer-coarse:after:left-1/2 pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 pointer-coarse:after:-translate-1/2";
const CONTROL = `${CONTROL_BASE} ${TOUCH_TARGET} relative cursor-pointer text-muted-foreground hover:not-disabled:bg-foreground/9 hover:not-disabled:text-foreground aria-expanded:bg-foreground/9 aria-expanded:text-foreground disabled:cursor-default disabled:opacity-64`;
const INERT_CONTROL = `${CONTROL_BASE} cursor-default text-muted-foreground/70`;
const LABEL = "min-w-0 max-w-60 truncate @max-lg:hidden";

type IStripShortcut = "composer.workspace" | "composer.branch";
const shortcut = (command: IStripShortcut) => ({ "data-composer-shortcut": command });

/**
 * Presses the strip's control for a shortcut, if it has one that can be pressed. Follows
 * openControl in apps/web/src/components/chat/ChatComposer.tsx.
 */
export function pressStripControl(
  lane: ParentNode | null,
  command: IStripShortcut,
  closePopups: () => void,
): void {
  const trigger = lane?.querySelector<HTMLButtonElement>(
    `[data-composer-shortcut="${command}"] button:not(:disabled)`,
  );
  if (trigger == null || trigger.closest("[inert]") !== null || !trigger.checkVisibility()) return;
  if (trigger.getAttribute("aria-expanded") !== "true") closePopups();
  trigger.focus({ preventScroll: true });
  trigger.click();
}

/**
 * The strip under the message box that says where the thread runs and on which branch. Follows
 * shouldShowComposerContextStrip in apps/web/src/components/BranchToolbar.logic.ts.
 */
export function ComposerContext(props: {
  running: boolean;
  /** Keeps a press on the strip from taking the prompt's focus. */
  onPress: (event: MouseEvent) => void;
  onLeave: () => void;
  focusPrompt: () => void;
  /** A new thread's permissions, which a started one shows inside the message box. */
  permissions: JSX.Element;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const isDraft = () => sessionState().NewThreadProjectId !== null;
  const persists = () =>
    environmentState().Local.ClientSettings?.persistComposerContextStrip === true;
  // Events in the menus reach the strip too: Solid sends them through the portal to its owner.
  const fromStrip = (event: Event & { currentTarget: HTMLElement }) =>
    event.target instanceof Node && event.currentTarget.contains(event.target);
  let typing = false;
  const press = (event: MouseEvent & { currentTarget: HTMLElement }) => {
    if (!fromStrip(event)) return;
    typing = document.activeElement?.matches("[data-composer-editor]") === true;
    props.onPress(event);
  };
  // A pick puts the caret back, but raises the keyboard only if it was up when the menu opened.
  const resume = () => {
    if (typing || !raisesKeyboard()) props.focusPrompt();
  };
  return (
    <Show when={isDraft() || persists()}>
      <div
        class={`@container in-data-hero:order-2 flex w-full items-center gap-1 overflow-x-clip px-2 pt-2 empty:hidden pointer-coarse:gap-4 ${isDraft() ? "" : "surface-glass in-data-side-pane:hidden"}`}
        data-composer-context=""
        onPointerDown={press}
        onMouseDown={press}
        onFocusOut={(event) => {
          if (fromStrip(event)) props.onLeave();
        }}
      >
        <Show when={sessionState().Details} keyed>
          {(details) => (
            <ThreadDetails value={details}>
              <Pickers running={props.running} onPick={resume} />
            </ThreadDetails>
          )}
        </Show>
        <Show when={isDraft()}>
          <span class="ml-auto flex flex-none pointer-coarse:[&>button]:relative pointer-coarse:[&>button]:after:absolute pointer-coarse:[&>button]:after:top-1/2 pointer-coarse:[&>button]:after:left-1/2 pointer-coarse:[&>button]:after:size-full pointer-coarse:[&>button]:after:min-h-11 pointer-coarse:[&>button]:after:min-w-11 pointer-coarse:[&>button]:after:-translate-1/2 @max-lg:[&>button>span]:hidden">
            {props.permissions}
          </span>
        </Show>
      </div>
    </Show>
  );
}

function Pickers(props: { running: boolean; onPick: () => void }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const draft = useSelect(draftWorkspace, session);
  const branch = () => {
    const { ThreadId: threadId, NewThreadProjectId: newProject, Workspace } = sessionState();
    if (newProject !== null) return Workspace?.Branch ?? null;
    return environmentState().Replica.OpenThreads[threadId ?? ""]?.Thread?.branch ?? null;
  };
  const branches = createBranchPicker({ branch, running: () => props.running });
  return (
    <Show when={draft()?.OffersModes ?? branches.isRepo()}>
      <div class="flex min-w-0 flex-1 items-center gap-1 pointer-coarse:gap-4">
        <span class="contents" {...shortcut("composer.workspace")}>
          <WorkspaceControl
            class={CONTROL}
            inertClass={INERT_CONTROL}
            labelClass={LABEL}
            menuClass={(previous) => (previous ? "w-[min(21rem,calc(100vw-2rem))]" : "")}
            side="top"
            onPick={props.onPick}
          />
        </span>
        <Show when={branches.isRepo()}>
          <span class="flex min-w-0 @lg:ml-auto" {...shortcut("composer.branch")}>
            <branches.Trigger class={CONTROL} labelClass={LABEL} />
          </span>
          <branches.Menus class="w-80" side="top" align="end" onPick={props.onPick} />
        </Show>
      </div>
    </Show>
  );
}
