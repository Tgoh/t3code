import { type JSX, Portal } from "@solidjs/web";
import { createRenderEffect, createSignal, For, Show, untrack } from "solid-js";

import { canCopyPng, copyHtml, copyPng, copyText } from "./clipboard";
import { Check, Copy } from "./icons";
import { drawMath } from "./markdownMath";
import { renderTablePng } from "./stockFiles";
import {
  serializeTableElementForChat as tableForChat,
  serializeTableElementToCsv as tableToCsv,
  serializeTableElementToHtml as tableToHtml,
  serializeTableElementToMarkdown as tableToMarkdown,
} from "@t3tools/shared/markdownClipboard";
import { Button } from "./ui/Button";
import { MenuItem, MenuPopup, openMenuFromKeys } from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { ScrollArea } from "./ui/ScrollArea";

const COPIED_MS = 1_200;

type ITableCopyFormat = "markdown" | "csv" | "html" | "chat" | "png";

// Follows MarkdownTable in apps/web/src/components/chat/MarkdownTable.tsx.
export function TableCopyMenu(props: { table: () => HTMLTableElement | undefined }) {
  const [button, setButton] = createSignal<HTMLButtonElement>();
  const [open, setOpen] = createSignal(false);
  const [copied, setCopied] = createSignal(false);
  const label = () => (copied() ? "Copied" : "Copy table");
  const write = async (format: ITableCopyFormat, table: HTMLTableElement) => {
    if (format === "markdown") return copyText(tableToMarkdown(table));
    if (format === "csv") return copyText(tableToCsv(table));
    if (format === "png") return copyPng(() => renderTablePng(table));
    if (format === "chat") {
      const { text, html } = tableForChat(table);
      return (await copyHtml(text, html)) || copyText(text);
    }
    // Plain-text targets get the markup; rich targets (mail, docs, wikis) paste a real table.
    const html = tableToHtml(table);
    return copyHtml(html, `<meta charset="utf-8">${html}`);
  };
  const copy = async (format: ITableCopyFormat) => {
    const table = props.table();
    if (table === undefined || !(await write(format, table))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), COPIED_MS);
  };
  return (
    <div class="mt-0.5 -mx-1 flex items-center justify-end select-none">
      <Button
        variant="ghost-muted"
        size="icon-xs"
        ref={setButton}
        aria-label={label()}
        aria-haspopup="menu"
        aria-expanded="false"
        data-tip={label()}
        onClick={() => setOpen((held) => !held)}
        onKeyDown={(event) => openMenuFromKeys(event, () => setOpen(true))}
      >
        <Show when={copied()} fallback={<Copy class="size-3" />}>
          <Check class="size-3" />
        </Show>
      </Button>
      <Presence when={open() && button()}>
        {(anchor) => (
          <MenuPopup anchor={anchor()} align="end" onClose={() => setOpen(false)}>
            <MenuItem closeOnClick onClick={() => void copy("markdown")}>
              Copy as Markdown
            </MenuItem>
            <MenuItem closeOnClick onClick={() => void copy("csv")}>
              Copy as CSV
            </MenuItem>
            <MenuItem closeOnClick onClick={() => void copy("html")}>
              Copy as HTML
            </MenuItem>
            <MenuItem closeOnClick onClick={() => void copy("chat")}>
              Copy for chat apps
            </MenuItem>
            <Show when={canCopyPng()}>
              <MenuItem closeOnClick onClick={() => void copy("png")}>
                Copy as PNG
              </MenuItem>
            </Show>
          </MenuPopup>
        )}
      </Presence>
    </div>
  );
}

const TABLE_SCROLLER =
  "w-full max-w-full [&>[data-slot=scroll-area-scrollbar][data-orientation=horizontal]]:opacity-100 [&>[data-slot=scroll-area-scrollbar][data-orientation=horizontal]]:[--app-scrollbar-thumb:color-mix(in_srgb,var(--muted-foreground)_60%,transparent)] [&>[data-slot=scroll-area-scrollbar][data-orientation=horizontal]]:[--app-scrollbar-thumb-hover:color-mix(in_srgb,var(--muted-foreground)_80%,transparent)]";

/** The scroller round a Markdown table, whose scrollbar always shows while it's too wide. */
export function TableScroller(props: { children: JSX.Element }) {
  return (
    <ScrollArea
      radius="none"
      overlayScrollbars
      chainVerticalScroll
      scrollFade
      class={TABLE_SCROLLER}
    >
      {props.children}
    </ScrollArea>
  );
}

interface ITableMount {
  table: HTMLTableElement;
  scroller: HTMLElement;
  menu: HTMLElement;
}

function wrapTables(container: HTMLElement): ITableMount[] {
  return Array.from(container.querySelectorAll("table"), (table) => {
    const wrapper = document.createElement("div");
    wrapper.className = "chat-markdown-table-container";
    const scroller = document.createElement("div");
    const menu = document.createElement("div");
    table.replaceWith(wrapper);
    wrapper.append(scroller, menu);
    return { table, scroller, menu };
  });
}

/** An element that may name a file, taken out of the page for `Place` to hold its link. */
export interface IFileLinkMount {
  Source: HTMLElement;
  Place: HTMLElement;
}

const FILE_LINKS = "a[data-file-href], code[data-file-code], span[data-file-path]";

function takeFileLinks(container: HTMLElement): IFileLinkMount[] {
  const found = [...container.querySelectorAll<HTMLElement>(FILE_LINKS)].filter(
    (source) => source.parentElement?.closest("a") == null,
  );
  return found.map((source) => {
    const place = document.createElement("span");
    // A `#…` link can lead to an anchor that is a file link too.
    for (const name of ["id", "data-fragment"]) {
      const value = source.getAttribute(name);
      if (value === null) continue;
      place.setAttribute(name, value);
      source.removeAttribute(name);
    }
    source.replaceWith(place);
    return { Source: source, Place: place };
  });
}

interface IImageMount {
  Source: HTMLElement;
  Place: HTMLElement;
  /** Nothing else is in its paragraph. */
  Standalone: boolean;
  Key: string;
}

const isAlone = (image: Element, container: Element) => {
  const block = image.closest("p, div, li, td, th, figure") ?? container;
  return block.querySelectorAll("img").length === 1 && !block.textContent?.trim();
};

/**
 * Takes the images out of the page for `Place` to hold. One that `held` already
 * has keeps its place, so a reply being written doesn't load it again with every word.
 */
function takeImages(container: HTMLElement, held: readonly IImageMount[]): IImageMount[] {
  const kept = [...held];
  const found = Array.from(
    container.querySelectorAll<HTMLElement>("img[data-image-src]"),
    (image) => ({ image, standalone: isAlone(image, container) }),
  );
  return found.map(({ image, standalone }) => {
    const key = `${standalone} ${image.outerHTML}`;
    const at = kept.findIndex((mount) => mount.Key === key);
    const [mount] = at < 0 ? [] : kept.splice(at, 1);
    if (mount !== undefined) {
      image.replaceWith(mount.Place);
      return mount;
    }
    const place = document.createElement("span");
    for (const name of ["id", "data-fragment"]) {
      const value = image.getAttribute(name);
      if (value !== null) place.setAttribute(name, value);
    }
    image.replaceWith(place);
    return { Source: image, Place: place, Standalone: standalone, Key: key };
  });
}

const INPUT = /<input\b[^>]*>/g;
const CHECKED = ' checked=""';

/** Shows each checkbox as `markup` has it, or answers false when more than that differs. */
function syncCheckboxes(container: HTMLElement, from: string, markup: string): boolean {
  const unchecked = (html: string) => html.replace(INPUT, (input) => input.replace(CHECKED, ""));
  if (unchecked(from) !== unchecked(markup)) return false;
  const inputs = container.querySelectorAll("input");
  for (const [index, [input]] of [...markup.matchAll(INPUT)].entries())
    if (inputs[index] !== undefined) inputs[index].checked = input.includes(CHECKED);
  return true;
}

/** Sanitized HTML markup, whose tables get the copy menu that stock's rehype-raw tables have. */
export function RawHtml(props: {
  markup: string;
  class: string;
  fileLink: (source: HTMLElement) => JSX.Element;
  image: (source: HTMLElement, standalone: boolean) => JSX.Element;
  onClick?: JSX.EventHandler<HTMLDivElement, MouseEvent>;
  onContextMenu?: JSX.EventHandler<HTMLDivElement, MouseEvent>;
  onKeyDown?: JSX.EventHandler<HTMLDivElement, KeyboardEvent>;
  /**
   * Makes the checkboxes with a `data-task` work, told that number. Fixed for the mount. False
   * leaves the box as it was.
   */
  onTask?: ((task: number, checked: boolean) => boolean) | undefined;
}) {
  const editsTasks = untrack(() => props.onTask) !== undefined;
  let drawn: string | null = null;
  const [element, setElement] = createSignal<HTMLDivElement>();
  const [tables, setTables] = createSignal<ITableMount[]>([]);
  const [links, setLinks] = createSignal<IFileLinkMount[]>([]);
  const [images, setImages] = createSignal<IImageMount[]>([]);
  let heldImages: IImageMount[] = [];
  createRenderEffect(
    () => {
      const container = element();
      return container === undefined ? undefined : ([container, props.markup] as const);
    },
    (held) => {
      if (held === undefined) return;
      const [container, markup] = held;
      const before = drawn;
      drawn = markup;
      // New elements would close the <details> a ticked box is in, and drop the box's focus.
      if (before !== null && syncCheckboxes(container, before, markup)) return;
      container.innerHTML = markup;
      drawMath(container);
      if (editsTasks)
        for (const input of container.querySelectorAll<HTMLInputElement>("input[data-task]")) {
          input.disabled = false;
          input.name = "markdown-task";
          input.setAttribute("aria-label", "Toggle task");
        }
      // While the tables are still in the container, and before a link takes its images out of it.
      heldImages = takeImages(container, heldImages);
      setImages(heldImages);
      setLinks(takeFileLinks(container));
      setTables(wrapTables(container));
    },
  );
  const onChange = (event: Event) => {
    const input = event.target as HTMLInputElement;
    if (props.onTask?.(Number(input.dataset.task), input.checked) !== true)
      input.checked = !input.checked;
  };
  // Solid sends an event in a portal on from where the portal is written, past the element below.
  const EventTarget = (held: { children: JSX.Element }) => (
    <div
      class="contents"
      onClick={(event) => props.onClick?.(event)}
      onContextMenu={(event) => props.onContextMenu?.(event)}
      onKeyDown={(event) => props.onKeyDown?.(event)}
    >
      {held.children}
    </div>
  );
  return (
    <>
      <div
        ref={setElement}
        class={props.class}
        onClick={(event) => props.onClick?.(event)}
        onContextMenu={(event) => props.onContextMenu?.(event)}
        onKeyDown={(event) => props.onKeyDown?.(event)}
        onChange={onChange}
      />
      <For each={tables()}>
        {(mount) => (
          <>
            <Portal mount={mount.scroller}>
              <EventTarget>
                <TableScroller>{mount.table}</TableScroller>
              </EventTarget>
            </Portal>
            <Portal mount={mount.menu}>
              <TableCopyMenu table={() => mount.table} />
            </Portal>
          </>
        )}
      </For>
      <For each={links()}>
        {(mount) => <Portal mount={mount.Place}>{props.fileLink(mount.Source)}</Portal>}
      </For>
      <For each={images()}>
        {(mount) => (
          <Portal mount={mount.Place}>
            <EventTarget>{props.image(mount.Source, mount.Standalone)}</EventTarget>
          </Portal>
        )}
      </For>
    </>
  );
}
