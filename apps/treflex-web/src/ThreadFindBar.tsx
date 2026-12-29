import { onSettled, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import { SIDE_PANE } from "./Composer";
import { FOCUS_OPEN_COMPOSER_EVENT } from "./composerFocus";
import { ChevronDown, ChevronUp, X } from "./icons";
import { COMPOSER_SELECTOR } from "./navigation";
import { formatThreadFindCount } from "./stockFiles";
import { type IThreadFind, loadingMatch, retryFind, searchFind, stepFind } from "./threadFind";
import ThreadSession from "./ThreadSession";
import { Button } from "./ui/Button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/InputGroup";
import { ON_SCREEN_KEYBOARD_QUERY } from "./viewport";

// Follows apps/web/src/components/chat/ThreadFindBar.tsx.

const LABEL = "Find in thread";

/**
 * Focuses the message box of the conversation `lane` is in, as find closes. Not where that raises
 * an on-screen keyboard, which would move the page off the match.
 */
export function focusAfterFind(lane: Element): void {
  if (window.matchMedia(ON_SCREEN_KEYBOARD_QUERY).matches) return;
  if (lane.closest(SIDE_PANE) === null) window.dispatchEvent(new Event(FOCUS_OPEN_COMPOSER_EVENT));
  else lane.querySelector<HTMLElement>(COMPOSER_SELECTOR)?.focus();
}

export function ThreadFindBar(props: {
  find: IThreadFind;
  field: (element: HTMLInputElement) => void;
  onQuery: (query: string) => void;
  onClose: () => void;
}) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const dispatch = useDispatch();
  let field!: HTMLInputElement;
  onSettled(() => {
    field.focus({ preventScroll: true });
    field.select();
  });
  // A search in the background leaves the results up, so only the first one for a query shows.
  const busy = useInFlight(searchFind, () => sessionState());
  const asked = () => props.find.Query.trim() !== "";
  const searching = () => asked() && busy() && props.find.Found === null;
  const loading = useSelect(loadingMatch, session);
  const none = () => props.find.Found?.Total === 0;
  const label = () => {
    if (!asked()) return "";
    if (searching()) return "Searching…";
    if (loading()) return "Loading…";
    const found = props.find.Found;
    if (props.find.Failed) return found === null ? "Search failed" : "Load failed";
    return found === null ? "" : formatThreadFindCount(found.Index, found.Total);
  };
  const cannotStep = () => (props.find.Found?.Total ?? 0) === 0;
  const step = (delta: 1 | -1) => {
    if (!cannotStep()) void dispatch(stepFind, session, delta);
  };
  return (
    <div class="absolute top-3 right-3 z-40 w-[min(var(--thread-details-panel-width),calc(100%-1.5rem))]">
      <InputGroup
        variant="popover"
        size="lg"
        role="search"
        aria-label={LABEL}
        aria-busy={searching() || loading() ? "true" : undefined}
        class="w-full"
      >
        <InputGroupInput
          ref={(element: HTMLInputElement) => {
            field = element;
            props.field(element);
          }}
          size="sm"
          type="text"
          role="searchbox"
          data-thread-find
          aria-label={LABEL}
          placeholder={LABEL}
          maxlength={200}
          spellcheck={false}
          autocomplete="off"
          value={props.find.Query}
          onInput={(event) => props.onQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            event.stopPropagation();
            step(event.shiftKey ? -1 : 1);
          }}
        />
        <InputGroupAddon align="inline-end" inset="pill">
          <span
            role="status"
            class={[
              "min-w-10 text-center text-xs tabular-nums",
              none() ? "text-destructive" : "text-muted-foreground",
            ]}
          >
            {label()}
          </span>
          <Show when={props.find.Failed && !searching() && !loading()}>
            <Button size="xs" variant="ghost" onClick={() => void dispatch(retryFind, session)}>
              Retry
            </Button>
          </Show>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Previous match"
            disabled={cannotStep()}
            onClick={() => step(-1)}
          >
            <ChevronUp />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Next match"
            disabled={cannotStep()}
            onClick={() => step(1)}
          >
            <ChevronDown />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Close find"
            onClick={() => props.onClose()}
          >
            <X />
          </Button>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}
