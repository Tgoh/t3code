import { createSignal, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { undoArchive } from "./ArchiveUndo";
import Environment from "./Environment";
import { Undo2 } from "./icons";
import { useNavigation } from "./navigation";
import { InlineButton } from "./ui/Button";
import { SidebarMenuItem } from "./ui/Sidebar";

const threads = (count: number) => `${count} ${count === 1 ? "thread" : "threads"}`;

// Follows SidebarThreadUndoNotice in apps/web/src/components/sidebar/SidebarThreadUndoNotice.tsx.
/** Fills the free space in the footer's row, so it never moves or covers the list. */
export function ArchiveUndoNotice() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const navigation = useNavigation();
  const count = () => environmentState().Local.ArchiveUndo.Entries.length;
  const label = () => {
    const shortcut = navigation.shortcut("thread.undo");
    return shortcut === null ? "Undo" : `${shortcut} to undo`;
  };
  const spoken = () => {
    const undone = environmentState().Local.ArchiveUndo.Undone;
    if (count() > 0) return `Archived ${threads(count())}, ${label()}`;
    return undone > 0 ? `Undid archive of ${threads(undone)}` : "";
  };
  // Keeps the last text while it fades out, until the transition clears it.
  const [shown, setShown] = createSignal<number>((held = 0) => (count() > 0 ? count() : held));
  return (
    <SidebarMenuItem class="@container flex min-w-0 flex-1">
      <span role="status" class="sr-only">
        {spoken()}
      </span>
      <Show when={shown() > 0}>
        <div
          aria-hidden={count() === 0 ? "true" : undefined}
          inert={count() === 0}
          onTransitionEnd={(event) => {
            if (count() === 0 && event.target === event.currentTarget) setShown(0);
          }}
          // The reversed wrap drops a summary that doesn't fit beside the button to a second line,
          // which the overflow hides, rather than cutting it mid-word.
          class={[
            "flex h-6 min-w-0 flex-1 flex-row-reverse flex-wrap gap-x-1 overflow-hidden text-2xs leading-6 whitespace-nowrap text-sidebar-muted-foreground transition-opacity duration-200 ease-out starting:opacity-0",
            { "opacity-0": count() === 0 },
          ]}
        >
          <InlineButton
            class="min-w-0 shrink!"
            onClick={() => void dispatch(undoArchive, environment)}
          >
            {/* The icon sits in clipped space beside the label, and shows once the label wraps away. */}
            <span class="flex h-6 min-w-0 flex-wrap justify-end overflow-hidden">
              <Undo2 class="-ml-4 h-6 w-4 @max-[1rem]:invisible" />
              <span>{label()}</span>
            </span>
          </InlineButton>
          <span>{shown() === 1 ? "Archived," : `Archived ${shown()},`}</span>
        </div>
      </Show>
    </SidebarMenuItem>
  );
}
