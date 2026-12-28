import { useEntity, useProvider, useSelect } from "treflex-solid";
import { createEffect, createSignal, For, Show } from "solid-js";

import Environment from "./Environment";
import { Bookmark, File as FileIcon, FileText, X } from "./icons";
import { minute } from "./Infrastructure/clock";
import { arrowStep, stepHighlight } from "./listNavigation";
import { useNavigation } from "./navigation";
import { useOverlay } from "./overlays";
import { missingImages, stashSnippet } from "./Stash";
import { relativeTime } from "./timestamps";
import { Button } from "./ui/Button";
import { ScrollArea } from "./ui/ScrollArea";

const TOGGLE = "[data-stash-toggle]";

const keepFocus = (event: MouseEvent) => event.preventDefault();

/** One composer's stash drawer: whether it's open, the highlighted entry, and its keys. */
export function useStashDrawer(on: {
  restore: (entryId: string) => void;
  remove: (entryId: string) => void;
}) {
  const environmentState = useEntity(useProvider(Environment));
  const entries = () => environmentState().Local.Stash;
  const [open, setOpen] = createSignal(false);
  const [highlight, setHighlight] = createSignal(0);
  // The key that closed the drawer, whose repeats would otherwise send or erase in the box.
  let spent: string | null = null;
  const highlighted = () => Math.min(highlight(), entries().length - 1);
  const close = () => setOpen(false);
  const restore = (entryId: string) => {
    close();
    on.restore(entryId);
  };
  const remove = (entryId: string) => {
    if (entries().length === 1) close();
    on.remove(entryId);
  };
  return {
    entries,
    open,
    close,
    toggle: () => {
      setHighlight(0);
      setOpen((held) => !held);
    },
    highlighted,
    highlightAt: (index: number) => setHighlight(index),
    restore,
    remove,
    /** Follows handleKeyDown in apps/web/src/components/chat/ComposerStashMenu.tsx. */
    onKey: (event: KeyboardEvent): boolean => {
      if (event.isComposing || event.keyCode === 229) return false;
      if (spent !== null) {
        if (event.repeat && event.key === spent) return true;
        spent = null;
      }
      if (!open()) return false;
      const plain = !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey;
      const step = arrowStep(event.key);
      if (step !== null && plain) {
        setHighlight(stepHighlight(highlighted(), entries().length, step) ?? 0);
        return true;
      }
      const removes =
        event.key === "Backspace" &&
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey;
      if (!removes && !(event.key === "Enter" && plain)) return false;
      const entry = entries()[highlighted()];
      if (event.repeat || entry === undefined) return true;
      spent = event.key;
      if (removes) remove(entry.Id);
      else restore(entry.Id);
      return true;
    },
  };
}

export type IStashDrawer = ReturnType<typeof useStashDrawer>;

// Follows apps/web/src/components/chat/ComposerStashBadge.tsx, in the toolbar rather than on a tab
// above the composer.
export function StashButton(props: { drawer: IStashDrawer; onToggle: () => void }) {
  const navigation = useNavigation();
  const count = () => props.drawer.entries().length;
  const tip = () => {
    const shortcut = navigation.shortcut("composer.stash");
    return shortcut === null ? "Stashed messages" : `Stashed messages (${shortcut})`;
  };
  return (
    <Button
      variant="ghost"
      size="compact"
      class="tabular-nums"
      data-stash-toggle=""
      aria-label={`Stashed messages: ${count()}. ${props.drawer.open() ? "Close" : "Open"} stash.`}
      aria-expanded={props.drawer.open() ? "true" : "false"}
      data-tip={tip()}
      onPointerDown={keepFocus}
      onMouseDown={keepFocus}
      onClick={() => props.onToggle()}
    >
      <Bookmark />
      {count()}
    </Button>
  );
}

// Follows apps/web/src/components/chat/ComposerStashMenu.tsx.
export function StashDrawer(props: { drawer: IStashDrawer }) {
  const navigation = useNavigation();
  const now = useSelect(minute, useProvider(Environment));
  let root!: HTMLDivElement;
  useOverlay({
    close: () => props.drawer.close(),
    contains: (node) =>
      root.contains(node) || (node instanceof Element && node.closest(TOGGLE) !== null),
  });
  return (
    <div
      ref={(element) => (root = element)}
      data-stash-drawer=""
      class="absolute inset-x-0 bottom-[calc(100%+4px)] z-40 flex max-h-[min(24rem,40dvh)] min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-popover text-xs text-foreground shadow-[0_10px_25px_-5px_rgb(0_0_0/20%)]"
      onPointerDown={keepFocus}
      onMouseDown={keepFocus}
    >
      <div class="flex h-8 flex-none items-center gap-2 px-3 text-secondary-label">
        <Bookmark class="size-3.5 flex-none" />
        <span class="flex-1">Stash</span>
        <span class="tabular-nums">{props.drawer.entries().length}</span>
      </div>
      <Show
        when={props.drawer.entries().length > 0}
        fallback={
          <p class="m-0 px-3 pb-3 text-secondary-label">
            Nothing stashed yet.
            <Show when={navigation.shortcut("composer.stash")}>
              {(shortcut) => ` Press ${shortcut()} with a message in the composer to stash it.`}
            </Show>
          </p>
        }
      >
        <ScrollArea
          radius="none"
          scrollFade
          overlayScrollbars
          class="max-h-[calc(min(24rem,40dvh)-2rem-2px)]"
        >
          <ul aria-label="Stashed messages" class="list-none p-1 pt-0">
            <For each={props.drawer.entries()} keyed={(entry) => entry.Id}>
              {(entry, index) => {
                const active = () => index() === props.drawer.highlighted();
                const images = () => entry().Files.filter((file) => file.DataUrl !== undefined);
                const files = () => entry().Files.length - images().length;
                let row: HTMLElement | undefined;
                createEffect(active, (isActive) => {
                  if (isActive) row?.scrollIntoView({ block: "nearest" });
                });
                return (
                  <li
                    ref={(element) => (row = element)}
                    data-active={active() ? "" : undefined}
                    class="relative flex min-h-8 items-center gap-2 rounded-lg pr-1 pl-2 data-active:bg-accent data-active:text-accent-foreground pointer-coarse:min-h-11"
                    onMouseMove={() => {
                      if (!active()) props.drawer.highlightAt(index());
                    }}
                  >
                    <FileText class="size-3.5 flex-none text-secondary-label" />
                    <button
                      type="button"
                      dir="auto"
                      class="min-w-0 flex-1 cursor-pointer truncate border-0 bg-transparent p-0 text-start text-inherit outline-none before:absolute before:inset-0 before:rounded-lg focus-visible:before:ring-2 focus-visible:before:ring-ring focus-visible:before:ring-inset"
                      aria-label={`Restore stashed message: ${stashSnippet(entry())}`}
                      onClick={() => props.drawer.restore(entry().Id)}
                    >
                      {stashSnippet(entry())}
                    </button>
                    <Show when={missingImages(entry()) > 0}>
                      <span class="flex-none text-warning-foreground">
                        {missingImages(entry())}{" "}
                        {missingImages(entry()) === 1 ? "image dropped" : "images dropped"}
                      </span>
                    </Show>
                    <Show when={images().length > 0}>
                      <span class="flex flex-none items-center -space-x-1.5">
                        <For each={images().slice(0, 3)}>
                          {(image) => (
                            <img
                              src={image.DataUrl}
                              alt=""
                              class="size-4 rounded border border-border/70 object-cover"
                            />
                          )}
                        </For>
                      </span>
                    </Show>
                    <Show when={files() > 0}>
                      <span class="flex flex-none items-center gap-1 text-secondary-label">
                        <FileIcon class="size-3" />
                        {files()}
                      </span>
                    </Show>
                    <time
                      datetime={entry().CreatedAt}
                      class="flex-none text-secondary-label tabular-nums max-sm:hidden"
                    >
                      {relativeTime(entry().CreatedAt, now())}
                    </time>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      class="z-10"
                      aria-label="Delete stashed message"
                      data-tip="Delete"
                      onClick={() => props.drawer.remove(entry().Id)}
                    >
                      <X />
                    </Button>
                  </li>
                );
              }}
            </For>
          </ul>
        </ScrollArea>
      </Show>
    </div>
  );
}
