import { createSignal, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { Undo2 } from "./icons";
import { useNavigation } from "./navigation";
import { type IUndoAction, type IUndoGroup, undoGroup, undoLatest } from "./ThreadUndo";
import { InlineButton } from "./ui/Button";
import { SidebarMenuItem } from "./ui/Sidebar";
import { COARSE_POINTER_QUERY } from "./viewport";

const WORDS: Record<IUndoAction, { Done: string; Undone: string; Noun: string }> = {
  archive: { Done: "Archived", Undone: "Undid archive of", Noun: "thread" },
  discard: { Done: "Discarded", Undone: "Undid discard of", Noun: "draft" },
  settle: { Done: "Settled", Undone: "Undid settle of", Noun: "thread" },
  snooze: { Done: "Snoozed", Undone: "Undid snooze of", Noun: "thread" },
  unpin: { Done: "Unpinned", Undone: "Undid unpin of", Noun: "thread" },
};

const counted = ({ Action: action, Count: count }: IUndoGroup) =>
  `${count} ${WORDS[action].Noun}${count === 1 ? "" : "s"}`;

// Follows SidebarThreadUndoNotice in apps/web/src/components/sidebar/SidebarThreadUndoNotice.tsx.
/** Fills the free space in the footer's row, so it never moves or covers the list. */
export function ThreadUndoNotice() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const navigation = useNavigation();
  const offered = (): IUndoGroup | null => {
    const group = undoGroup(environmentState().Local.ThreadUndo);
    return group.length === 0 ? null : { Action: group[0]!.Action, Count: group.length };
  };
  const label = () => {
    const shortcut = navigation.shortcut("thread.undo");
    return shortcut === null || window.matchMedia(COARSE_POINTER_QUERY).matches
      ? "Undo"
      : `${shortcut} to undo`;
  };
  const spoken = () => {
    const held = offered();
    if (held !== null) return `${WORDS[held.Action].Done} ${counted(held)}, ${label()}`;
    const undone = environmentState().Local.ThreadUndo.Undone;
    return undone === null ? "" : `${WORDS[undone.Action].Undone} ${counted(undone)}`;
  };
  const summary = () => {
    const held = offered();
    if (held === null) return null;
    const { Done: done } = WORDS[held.Action];
    return held.Count === 1 ? `${done},` : `${done} ${held.Count},`;
  };
  // Keeps the last text while it fades out, until the transition clears it.
  const [shown, setShown] = createSignal<string | null>((held = null) => summary() ?? held);
  return (
    <SidebarMenuItem class="@container flex min-w-0 flex-1">
      <span role="status" class="sr-only">
        {spoken()}
      </span>
      <Show when={shown()}>
        {(text) => (
          <div
            aria-hidden={summary() === null ? "true" : undefined}
            inert={summary() === null}
            onTransitionEnd={(event) => {
              if (summary() === null && event.target === event.currentTarget) setShown(null);
            }}
            // The reversed wrap drops a summary that doesn't fit beside the button to a second line,
            // which the overflow hides, rather than cutting it mid-word.
            class={[
              "flex h-6 min-w-0 flex-1 flex-row-reverse flex-wrap gap-x-1 overflow-hidden text-2xs leading-6 whitespace-nowrap text-sidebar-muted-foreground transition-opacity duration-200 ease-out starting:opacity-0 pointer-coarse:h-8 pointer-coarse:gap-x-0 pointer-coarse:leading-8",
              { "opacity-0": summary() === null },
            ]}
          >
            <InlineButton
              class="min-w-0 shrink! pointer-coarse:px-2"
              onClick={() => void dispatch(undoLatest, environment)}
            >
              {/* The icon sits in clipped space beside the label, and shows once the label wraps away. */}
              <span class="flex h-6 min-w-0 flex-wrap justify-end overflow-hidden pointer-coarse:h-8">
                <Undo2 class="-ml-4 h-6 w-4 pointer-coarse:h-8 @max-[1rem]:invisible" />
                <span>{label()}</span>
              </span>
            </InlineButton>
            <span>{text()}</span>
          </div>
        )}
      </Show>
    </SidebarMenuItem>
  );
}
