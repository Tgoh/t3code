import { Portal } from "@solidjs/web";
import { createEffect, createSignal, Show, untrack } from "solid-js";

import { MessageCircle, Quote } from "./icons";
import {
  isSelectionRectVisible,
  observeSelectionActions,
  resolveSelectionToolbarMaxWidth,
  resolveSelectionToolbarPosition,
} from "./stockFiles";
import { Button } from "./ui/Button";

// Follows apps/web/src/components/files/FileSelectionToolbar.tsx.

export type ISelectionPlacement = Pick<
  Parameters<typeof resolveSelectionToolbarPosition>[0],
  "bounds" | "selection" | "anchorLeft"
>;

/** Where a selection drawn as `rects` shows inside `bounds`, or null when none of it does. */
export function visiblePlacement(
  bounds: DOMRect,
  rects: readonly DOMRect[],
): ISelectionPlacement | null {
  const visible = rects.filter(
    (rect) => (rect.width > 0 || rect.height > 0) && isSelectionRectVisible(rect, [bounds]),
  );
  if (visible.length === 0) return null;
  return {
    bounds,
    selection: {
      top: Math.min(...visible.map((rect) => rect.top)),
      bottom: Math.max(...visible.map((rect) => rect.bottom)),
    },
    anchorLeft: Math.max(bounds.left, Math.min(...visible.map((rect) => rect.left))),
  };
}

/** Whether an event is in the toolbar, which is drawn outside the view its selection is in. */
export const inSelectionToolbar = (event: Event): boolean =>
  event.target instanceof Element && event.target.closest("[data-selection-toolbar]") !== null;

/** Quote and Comment, floating beside what's selected in `container`. */
export function SelectionToolbar<T>(props: {
  container: HTMLElement | null | undefined;
  disabled?: boolean | undefined;
  /** A new value hides the toolbar until the next selection. */
  resetKey?: string | number | undefined;
  /** For an editor that moves its own selection, with no `selectionchange` from the page. */
  watchKeyboard?: boolean | undefined;
  /** Reads what's selected now, and where. */
  resolve: () => { Selected: T; Placement: ISelectionPlacement } | null;
  onQuote?: ((selected: T) => void) | undefined;
  onComment?: ((selected: T) => void) | undefined;
}) {
  const [placement, setPlacement] = createSignal<ISelectionPlacement | null>(null);
  const [toolbar, setToolbar] = createSignal<HTMLDivElement>();
  const shown = () =>
    placement() !== null && (props.onQuote !== undefined || props.onComment !== undefined);
  let actions: ReturnType<typeof observeSelectionActions> | undefined;

  createEffect(
    () =>
      [
        props.disabled === true ? null : props.container,
        props.watchKeyboard === true,
        props.resetKey,
      ] as const,
    ([container, watchKeyboard]) => {
      if (container == null) return;
      const hide = () => {
        setPlacement(null);
      };
      const element = () => untrack(() => (shown() ? (toolbar() ?? null) : null));
      const observed = observeSelectionActions({
        element: container,
        getActionElement: element,
        restoreAfterScroll: true,
        immediateMultiClick: true,
        onSelection: () => {
          setPlacement(untrack(() => props.resolve())?.Placement ?? null);
        },
        onDismiss: hide,
      });
      actions = observed;
      const onKey = (event: KeyboardEvent) => {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key !== "Escape") {
          observed.selectionChanged();
          return;
        }
        observed.cancel();
        hide();
      };
      if (watchKeyboard) {
        container.addEventListener("keydown", onKey);
        container.addEventListener("keyup", onKey);
      }
      document.addEventListener("selectionchange", observed.selectionChanged);
      return () => {
        document.removeEventListener("selectionchange", observed.selectionChanged);
        container.removeEventListener("keydown", onKey);
        container.removeEventListener("keyup", onKey);
        observed.dispose();
        actions = undefined;
        hide();
      };
    },
  );

  createEffect(
    () => [toolbar(), placement()] as const,
    ([element, place]) => {
      if (element === undefined || place === null) return;
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      // Measured from the left edge, since a place near the right one would wrap the buttons.
      element.style.left = "0px";
      element.style.maxWidth = `${resolveSelectionToolbarMaxWidth({ bounds: place.bounds, viewport })}px`;
      const at = resolveSelectionToolbarPosition({
        ...place,
        size: { width: element.offsetWidth, height: element.offsetHeight },
        viewport,
      });
      element.style.left = `${at.x}px`;
      element.style.top = `${at.y}px`;
    },
  );

  const dismiss = () => {
    actions?.cancel();
    setPlacement(null);
  };
  const act = (use: ((selected: T) => void) | undefined) => {
    // Read again: a key can have changed the selection since the toolbar was placed.
    const selected = props.resolve();
    dismiss();
    if (selected !== null) use?.(selected.Selected);
  };
  return (
    <Show when={shown()}>
      <Portal>
        <div
          ref={setToolbar}
          role="toolbar"
          data-selection-toolbar
          aria-label="Selection actions"
          class="fixed z-50 flex flex-wrap gap-0.5 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
          // Keeps the selection, which a press elsewhere drops.
          onPointerDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key !== "Escape" || event.isComposing) return;
            event.preventDefault();
            dismiss();
          }}
        >
          <Show when={props.onQuote}>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Quote selection in composer"
              onClick={() => act(props.onQuote)}
            >
              <Quote />
              Quote
            </Button>
          </Show>
          <Show when={props.onComment}>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Comment on selection"
              onClick={() => act(props.onComment)}
            >
              <MessageCircle />
              Comment
            </Button>
          </Show>
        </div>
      </Portal>
    </Show>
  );
}
