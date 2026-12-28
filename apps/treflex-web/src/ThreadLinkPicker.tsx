// Follows apps/web/src/components/ThreadLinkPicker.tsx.
import {
  threadLinkCandidates,
  threadLinkMatcher,
  threadLinkPickerNotice,
} from "@t3tools/client-runtime/thread-link-picker";
import { filterSearchableThreads } from "@t3tools/client-runtime/state/thread-search";
import { textDirection } from "@t3tools/shared/textDirection";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Show,
  untrack,
} from "solid-js";
import { useEntity, useProvider } from "treflex-solid";

import {
  CommandPaletteContent,
  ITEM_ICON_CLASS,
  PaletteEmptyState,
  PaletteTitle,
} from "./CommandPaletteContent";
import Environment from "./Environment";
import { Check, MessageSquare } from "./icons";
import type { IWireThreadShell } from "./Infrastructure/wire";
import { arrowStep, stepHighlight } from "./listNavigation";
import { useMessageSearch } from "./messageSearch";
import { searchShell } from "./threadSearch";
import { CommandDialog, CommandDialogPopup, CommandItem, CommandList } from "./ui/Command";
import { PickerRowContent } from "./ui/PickerRowContent";

const NOTICES = {
  searching: "Searching…",
  failed: "Search failed",
  elsewhere: "No active threads found.",
  none: "No active threads found.",
};

/** Finds a thread that isn't archived, to link something to. */
export function ThreadLinkPicker(props: {
  /** Names the dialog. */
  label: string;
  pending: boolean;
  isLinked: (thread: IWireThreadShell) => boolean;
  onSelect: (threadId: string) => void;
  onClose: () => void;
}) {
  const environmentState = useEntity(useProvider(Environment));
  const listId = createUniqueId();
  const [query, setQuery] = createSignal("");
  const [highlighted, setHighlighted] = createSignal<string | null>(null);
  const [list, setList] = createSignal<HTMLElement>();
  // Brings older settled threads the shell leaves out into it.
  const older = useMessageSearch(query);
  const projectName = (thread: IWireThreadShell) =>
    environmentState().Replica.Shell.Projects[thread.projectId]?.title ?? "";
  const rows = createMemo(() => {
    const { EnvironmentId, Replica } = environmentState();
    const threads = Replica.Shell.Threads;
    const matches = threadLinkMatcher(query());
    const { candidates } = threadLinkCandidates(
      filterSearchableThreads(
        Object.values(threads).map((thread) => searchShell(thread, EnvironmentId)) as never,
      ) as unknown as Parameters<typeof threadLinkCandidates>[0],
      EnvironmentId as Parameters<typeof threadLinkCandidates>[1],
      (held) => {
        const thread = held as unknown as IWireThreadShell;
        return matches(`${thread.title} ${projectName(thread)}`);
      },
    );
    return candidates.map((held) => threads[(held as unknown as IWireThreadShell).id]!);
  });
  const notice = () =>
    NOTICES[
      threadLinkPickerNotice({
        localPending: older.pending(),
        localFailed: older.failed(),
        otherPending: false,
        matchesElsewhere: false,
      })
    ];
  const activeIndex = () =>
    rows().length === 0
      ? null
      : Math.max(
          0,
          rows().findIndex((thread) => thread.id === highlighted()),
        );
  createEffect(activeIndex, (index) => {
    if (index !== null)
      untrack(list)?.querySelector(`[data-row="${index}"]`)?.scrollIntoView({ block: "nearest" });
  });
  const choose = (thread: IWireThreadShell | undefined) => {
    if (thread !== undefined && !props.pending && !props.isLinked(thread))
      props.onSelect(thread.id);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing || event.keyCode === 229) return;
    const step = arrowStep(event.key);
    const index = activeIndex();
    if (step !== null) {
      event.preventDefault();
      if (index !== null)
        setHighlighted(rows()[stepHighlight(index, rows().length, step) ?? 0]!.id);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (index !== null) choose(rows()[index]);
    }
  };
  const rowId = (index: number) => `${listId}-${index}`;
  return (
    <CommandDialog onClose={() => props.onClose()}>
      <CommandDialogPopup aria-label={props.label} class="overflow-hidden">
        <CommandPaletteContent
          inputProps={{
            "aria-label": "Choose a thread",
            placeholder: "Search threads or projects...",
            "aria-controls": rows().length > 0 ? listId : undefined,
            "aria-activedescendant": activeIndex() === null ? undefined : rowId(activeIndex()!),
            value: query(),
            readonly: props.pending,
            onInput: (event) => {
              const next = event.currentTarget.value;
              setHighlighted(null);
              setQuery(next);
              older.search(next);
            },
            onKeyDown,
          }}
          footerActionLabel="Link thread"
          showBackHint={false}
        >
          <Show when={rows().length > 0} fallback={<PaletteEmptyState message={notice()} />}>
            <CommandList id={listId} ref={setList}>
              <For each={rows()} keyed={(thread) => thread.id}>
                {(thread, index) => {
                  const linked = () => props.isLinked(thread());
                  return (
                    <CommandItem
                      id={rowId(index())}
                      active={activeIndex() === index()}
                      data-row={index()}
                      data-disabled={props.pending || linked() ? "" : undefined}
                      aria-disabled={props.pending || linked() ? "true" : undefined}
                      onMouseDown={(event) => event.preventDefault()}
                      onPointerMove={() => setHighlighted(thread().id)}
                      onClick={() => choose(thread())}
                    >
                      <PickerRowContent
                        icon={<MessageSquare aria-hidden="true" class={ITEM_ICON_CLASS} />}
                        title={<PaletteTitle text={thread().title || "Untitled thread"} />}
                        description={
                          <Show when={projectName(thread())}>
                            {(name) => (
                              <span
                                class="truncate text-xs text-muted-foreground"
                                dir={textDirection(name())}
                              >
                                {name()}
                              </span>
                            )}
                          </Show>
                        }
                      />
                      <Show when={linked()}>
                        <Check aria-hidden="true" class="size-3.5" />
                        <span class="text-xs text-muted-foreground">Linked</span>
                      </Show>
                    </CommandItem>
                  );
                }}
              </For>
            </CommandList>
          </Show>
        </CommandPaletteContent>
      </CommandDialogPopup>
    </CommandDialog>
  );
}
