import type { ProviderSkillSourceKind } from "@t3tools/client-runtime/providerSkills";
import { isTriggerAtPromptStart } from "@t3tools/shared/composerTrigger";
import {
  useProvider,
  useEntity,
  useSelect,
  createProvider,
  useDispatch,
  useInFlight,
} from "treflex-solid";
import { Dynamic } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, Show, untrack } from "solid-js";

import { ProviderIcon } from "./brand";
import {
  fileItems,
  type IFileSearch,
  type IMenuItem,
  type IMenuTrigger,
  MENU_EMPTY,
  menuTrigger,
  searchFiles,
  SKILL_PREFIX,
  skillItems,
  slashItems,
} from "./composerMenu";
import { mentionItems, mentionThreads } from "./composerMentions";
import Environment from "./Environment";
import { FolderSkillsProvider, useFolderTarget, useOffered } from "./FolderCatalog";
import { scanFolder } from "./folderSkills";
import { Blocks, Folder, MessagesSquare, Package, Settings, UserRound } from "./icons";
import { stepHighlight } from "./listNavigation";
import { FileIcon } from "./Markdown";
import { useOlderThreadSearch } from "./messageSearch";
import { slashOffers } from "./slashCommands";
import ThreadSession from "./ThreadSession";
import { clockNow } from "./timestamps";
import { Badge } from "./ui/Badge";
import { cleanupRef } from "./ui/cleanupRef";
import { CommandGroup, CommandItem, CommandList } from "./ui/Command";
import { HeldTooltip, type IHeldTip } from "./ui/Tooltip";
import { fileSearchRoot, menuCatalog } from "./ThreadSession";

const ICONS = {
  file: null,
  directory: { Icon: Folder, Class: "size-4 shrink-0 text-icon-muted" },
  thread: { Icon: MessagesSquare, Class: "size-4 shrink-0 text-secondary-label" },
  model: null,
  command: null,
  skill: null,
};

/**
 * The `@`, `/` and `$` menu state for one composer, driven by its text and caret, which is null
 * where no menu may open.
 */
export function useComposerMenu(text: () => string, cursor: () => number | null) {
  const environmentState = useEntity(useProvider(Environment));
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const sessionMenuCatalog = useSelect(menuCatalog, session);
  const sessionFileSearchRoot = useSelect(fileSearchRoot, session);
  const trigger = createMemo(
    () => {
      const caret = cursor();
      return caret === null ? null : menuTrigger(text(), caret);
    },
    {
      equals: (left, right) =>
        left?.kind === right?.kind &&
        left?.query === right?.query &&
        left?.rangeStart === right?.rangeStart &&
        left?.rangeEnd === right?.rangeEnd,
    },
  );
  const [dismissedAt, setDismissedAt] = createSignal<number | null>(null);
  const [highlight, setHighlight] = createSignal(0);
  const open = () => {
    const held = trigger();
    return held !== null && dismissedAt() !== held.rangeStart ? held : null;
  };
  createEffect(trigger, (held) => {
    setHighlight(0);
    if (held === null || held.rangeStart !== untrack(dismissedAt)) setDismissedAt(null);
  });
  const files = useProvider(FileSearchProvider, () => ({ Query: null, Root: null, Entries: [] }));
  const dispatch = useDispatch();
  const filesState = useEntity(files);
  const searchOlderThreads = useOlderThreadSearch();
  const folder = useProvider(FolderSkillsProvider);
  const folderState = useEntity(folder);
  const scanning = useInFlight(scanFolder, () => folderState());
  const offers = useSelect(slashOffers, session);
  const scanTarget = useFolderTarget();
  const scan = () => {
    const target = scanTarget();
    if (target !== null) void dispatch(scanFolder, folder, target, clockNow());
  };
  const offered = useOffered();
  const searching = () => {
    const held = open();
    if (held === null) return false;
    return held.kind === "path" ? filesState().Query !== held.query : scanning();
  };
  // Follows stock in ranking threads by how recent they were when the composer mounted.
  const mountedAt = clockNow();
  const listsMentions = createMemo(() => open()?.kind === "path");
  // Reads every field of every thread, so it stays out of the memo that runs on each key.
  const threads = createMemo(() =>
    listsMentions()
      ? mentionThreads(
          Object.values(environmentState().Replica.Shell.Threads),
          sessionState().EnvironmentId,
        )
      : [],
  );
  const mentions = createMemo(
    (): IMenuItem[] => {
      const held = open();
      if (held?.kind !== "path") return [];
      return mentionItems({
        threads: threads(),
        projects: Object.values(environmentState().Replica.Shell.Projects),
        providers: environmentState().Replica.Config?.providers ?? [],
        offered: environmentState().Replica.Providers,
        environmentId: sessionState().EnvironmentId,
        threadId: sessionState().ThreadId,
        query: held.query,
        now: mountedAt,
      });
    },
    // A running thread's updates would otherwise redraw the rows under the pointer.
    { equals: (left, right) => JSON.stringify(left) === JSON.stringify(right) },
  );
  const items = createMemo((): IMenuItem[] => {
    const held = open();
    if (held === null) return [];
    if (held.kind === "path") return [...mentions(), ...fileItems(filesState().Entries)];
    const catalog = offered();
    return held.kind === "skill"
      ? skillItems(catalog.Skills, held.query)
      : slashItems(
          catalog.Commands,
          catalog.Skills,
          sessionMenuCatalog().Driver,
          held.query,
          isTriggerAtPromptStart(text(), held),
          sessionMenuCatalog().ShowSkills,
          {
            ...offers(),
            // With text after it, `/compact` would go out as an ordinary message.
            Compact: offers().Compact && text().slice(held.rangeEnd).trim() === "",
          },
        );
  });
  return {
    open,
    scan,
    skills: () => offered().Skills,
    items,
    searching,
    highlight,
    highlightAt: (index: number) => setHighlight(index),
    move: (direction: 1 | -1) =>
      setHighlight((index) => stepHighlight(index, items().length, direction) ?? 0),
    highlighted: () => items()[Math.min(highlight(), items().length - 1)],
    dismiss: () => setDismissedAt(trigger()?.rangeStart ?? null),
    /** Finds what the menu at the caret lists, for the handler that changed the text or caret. */
    search: (text: string, caret: number) => {
      const held = menuTrigger(text, caret);
      if (held === null || held.rangeStart === dismissedAt()) return;
      if (held.kind !== "path") {
        scan();
        return;
      }
      void dispatch(
        searchFiles,
        files,
        sessionState().EnvironmentId,
        sessionFileSearchRoot(),
        held.query,
      );
      searchOlderThreads(held.query);
    },
  };
}

const FileSearchProvider = createProvider<IFileSearch>("FileSearch", { component: true });

// Follows SkillSourceBadge in apps/web/src/components/chat/ComposerCommandMenu.tsx.
const SOURCES: Record<ProviderSkillSourceKind, { Icon: typeof Folder; Label: string }> = {
  app: { Icon: Blocks, Label: "App" },
  repo: { Icon: Folder, Label: "Repo" },
  project: { Icon: Folder, Label: "Project" },
  personal: { Icon: UserRound, Label: "Personal" },
  system: { Icon: Settings, Label: "System" },
  other: { Icon: Package, Label: "Provider" },
};

export type IComposerMenu = ReturnType<typeof useComposerMenu>;

const LISTBOX_LABEL: Record<IMenuTrigger["kind"], string> = {
  path: "Files and folders",
  "slash-command": "Commands",
  skill: "Skills",
};

const SCROLLER = '[data-slot="scroll-area-viewport"]';

export function ComposerCommandMenu(props: {
  menu: IComposerMenu;
  trigger: IMenuTrigger;
  onPick: (item: IMenuItem) => void;
}) {
  // The highlighted row's description, while it is cut off.
  const [tip, setTip] = createSignal<IHeldTip | null>(null, {
    equals: (left, right) => left?.Trigger === right?.Trigger && left?.Text === right?.Text,
  });
  const [tipDismissed, setTipDismissed] = createSignal(false);
  // Where the list stood once the highlighted row was brought into view.
  let highlightedAt: number | null = null;
  const watchScroll = cleanupRef((list: HTMLDivElement) => {
    const scrolled = (event: Event) => {
      if (event.target instanceof HTMLElement && event.target.scrollTop !== highlightedAt)
        setTipDismissed(true);
    };
    list.addEventListener("scroll", scrolled, true);
    return () => list.removeEventListener("scroll", scrolled, true);
  });
  return (
    <div
      ref={watchScroll}
      class="absolute inset-x-0 bottom-[calc(100%+4px)] z-40 flex max-h-[min(18rem,40dvh)] min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-popover text-foreground shadow-[0_10px_25px_-5px_rgb(0_0_0/20%)] **:data-[slot=command-item]:rounded-lg"
    >
      <HeldTooltip tip={tipDismissed() ? null : tip()} onLost={() => setTip(null)} />
      <Show
        when={props.menu.items().length > 0}
        fallback={
          <div class="px-5 pt-3.5 pb-7">
            <p class="text-secondary-label text-xs">
              {props.menu.searching()
                ? props.trigger.kind === "path"
                  ? "Searching workspace files..."
                  : "Searching workspace skills..."
                : MENU_EMPTY[props.trigger.kind]}
            </p>
          </div>
        }
      >
        <CommandList
          aria-label={LISTBOX_LABEL[props.trigger.kind]}
          class="max-h-72 min-h-0 scroll-pb-6"
        >
          <CommandGroup>
            <For each={props.menu.items()} keyed={(item) => item.Id}>
              {(item, index) => {
                const active = () => index() === props.menu.highlight();
                let row: HTMLElement | undefined;
                createEffect(
                  // A new query keeps the first row when it still matches, but starts from the top.
                  () => (active() ? props.trigger.query : null),
                  (query) => {
                    if (query === null || row === undefined) return;
                    row.scrollIntoView({ block: "nearest" });
                    highlightedAt = row.closest(SCROLLER)?.scrollTop ?? null;
                  },
                );
                let description: HTMLElement | undefined;
                createEffect(active, (highlighted) => {
                  const held = description;
                  if (!highlighted || held === undefined) return;
                  setTipDismissed(false);
                  const resized = new ResizeObserver(() =>
                    setTip(
                      held.scrollWidth > held.clientWidth
                        ? { Trigger: held, Text: held.textContent }
                        : null,
                    ),
                  );
                  resized.observe(held);
                  return () => {
                    resized.disconnect();
                    setTip(null);
                  };
                });
                return (
                  <CommandItem
                    active={active()}
                    aria-selected={active() ? "true" : "false"}
                    ref={(element) => (row = element)}
                    onMouseMove={() => {
                      if (!active()) props.menu.highlightAt(index());
                    }}
                    onMouseEnter={() => {
                      if (active()) setTipDismissed(false);
                    }}
                    onMouseLeave={() => {
                      if (active()) setTipDismissed(true);
                    }}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => props.onPick(item())}
                  >
                    <Show when={ICONS[item().Kind]}>
                      {(shown) => (
                        <Dynamic
                          component={shown().Icon}
                          aria-hidden="true"
                          class={shown().Class}
                        />
                      )}
                    </Show>
                    <Show when={item().Driver}>
                      {(driver) => <ProviderIcon driver={driver()} />}
                    </Show>
                    <Show when={item().Path}>
                      {(path) => <FileIcon path={path()} class="size-4 shrink-0" />}
                    </Show>
                    <span class="flex min-w-0 flex-1 items-center gap-2">
                      <span class="min-w-0 max-w-[45%] shrink-0 truncate font-sans text-xs font-medium">
                        <Show
                          when={item().Kind === "skill" && item().Label.startsWith(SKILL_PREFIX)}
                          fallback={item().Label}
                        >
                          <span class="text-secondary-label">{SKILL_PREFIX}</span>
                          {item().Label.slice(SKILL_PREFIX.length)}
                        </Show>
                      </span>
                      <span
                        ref={(element) => (description = element)}
                        class="min-w-0 flex-1 truncate text-left text-secondary-label text-xs"
                      >
                        {item().Description}
                      </span>
                      <Show when={item().Source}>
                        {(source) => (
                          <Badge class="ms-auto" variant="secondary">
                            <Dynamic
                              component={SOURCES[source()].Icon}
                              aria-hidden="true"
                              class="text-current"
                            />
                            {SOURCES[source()].Label}
                            {props.trigger.kind === "skill" ? " Skill" : ""}
                          </Badge>
                        )}
                      </Show>
                    </span>
                  </CommandItem>
                );
              }}
            </For>
          </CommandGroup>
        </CommandList>
      </Show>
    </div>
  );
}
