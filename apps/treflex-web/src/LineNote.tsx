import { isMacPlatform } from "@t3tools/shared/keybindings";
import type { JSX } from "@solidjs/web";
import { onSettled, Show, untrack } from "solid-js";

import type { IFieldSubmit } from "./Dictation";
import { FieldDictation, type IFieldVoice } from "./FieldDictation";
import { MessageCircle, Quote, Trash2 } from "./icons";
import { isCommentSubmitShortcut } from "./stockFiles";
import { Button } from "./ui/Button";
import { cleanupRef } from "./ui/cleanupRef";
import { Textarea } from "./ui/Textarea";

// Follows apps/web/src/components/diffs/DiffCommentAnnotation.tsx.

const SUBMIT_HINT = `${isMacPlatform(navigator.platform) ? "⌘" : "Ctrl"} + Enter to send`;

const stop = (event: Event) => event.stopPropagation();

const isComposing = (event: KeyboardEvent) => event.isComposing || event.keyCode === 229;

function scrollerOf(element: Element): Element | null {
  for (let above = element.parentElement; above !== null; above = above.parentElement)
    if (/auto|scroll/.test(getComputedStyle(above).overflowY)) return above;
  return null;
}

/** Keeps the card in view as an on-screen keyboard takes the bottom of what it scrolls in. */
export const staysInView = () =>
  cleanupRef((card: HTMLElement) => {
    let observer: ResizeObserver | undefined;
    // The card has no scroller until the next frame, by when it's in the page.
    const frame = requestAnimationFrame(() => {
      const scroller = scrollerOf(card);
      if (scroller === null) return;
      let height = scroller.clientHeight;
      observer = new ResizeObserver(() => {
        const shrank = scroller.clientHeight < height;
        height = scroller.clientHeight;
        if (shrank && card.contains(document.activeElement))
          card.scrollIntoView({ block: "nearest" });
      });
      observer.observe(scroller);
    });
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  });

/** A note being written on some lines, drawn under them. */
export function LineNoteDraft(props: {
  /** The lines, for the text box's name: `L3 to L5`. */
  rangeLabel: string;
  /** Held by the caller, since the card can be drawn again as its lines scroll in and out. */
  text: string;
  onTextChange: (text: string) => void;
  /** Told the trimmed note, which is never empty. */
  onComment: (text: string) => void;
  /** Told the trimmed note, which can be empty. Without it there's no Quote button. */
  onQuote?: ((text: string) => void) | undefined;
  onCancel: () => void;
  /** Read once, as the card is drawn. False leaves the focus where it is; it's taken otherwise. */
  focusOnMount?: boolean | undefined;
  /** Lets the note be dictated. Read once, as the card is drawn. */
  voice?: IFieldVoice | undefined;
  /** What `voice` needs to put the note in the message, by either button. */
  submitting?: (() => IFieldSubmit) | undefined;
}) {
  let box!: HTMLTextAreaElement;
  const voice = untrack(() => props.voice);
  const dictating = () => voice?.busy() === true;
  const starting = () => voice?.held()?.Phase === "preparing";
  /** Finishes with the note, or once what's being said is in it. */
  const finish = (put: (text: string) => void, allowEmpty: boolean) => {
    if (dictating()) {
      if (!starting() && props.submitting !== undefined) voice!.submit(props.submitting());
      return;
    }
    const note = props.text.trim();
    if (note === "" && !allowEmpty) return;
    voice?.forget();
    put(note);
  };
  onSettled(() => {
    if (untrack(() => props.focusOnMount) === false) return;
    const frame = requestAnimationFrame(() => {
      box.focus({ preventScroll: true });
      box.setSelectionRange(box.value.length, box.value.length);
      box.closest("[data-line-note]")?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  });
  const comment = () => finish(props.onComment, false);
  const cancel = () => {
    voice?.forget();
    props.onCancel();
  };
  const cancelOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    // An input method's own Escape would otherwise close the sheet the card is in.
    event.stopPropagation();
    if (event.defaultPrevented || isComposing(event)) return;
    event.preventDefault();
    if (voice != null && voice.held() !== null) voice.forget();
    else props.onCancel();
  };
  const submitOnShortcut = (event: KeyboardEvent) => {
    if (isComposing(event) || !isCommentSubmitShortcut(event, props.text, false, dictating()))
      return;
    event.preventDefault();
    comment();
  };
  return (
    <div
      ref={staysInView()}
      data-line-note
      data-dictates={voice?.offered() ? "" : undefined}
      class="px-3 py-2 font-sans text-foreground caret-foreground selection:bg-primary selection:text-primary-foreground"
      contenteditable={false}
      onPointerDown={stop}
      onKeyDown={cancelOnEscape}
    >
      <Textarea
        ref={(element: HTMLTextAreaElement) => {
          box = element;
        }}
        size="sm"
        value={props.text}
        readonly={dictating()}
        placeholder="Add a comment…"
        aria-label={`Comment on lines ${props.rangeLabel}`}
        onInput={(event: InputEvent & { currentTarget: HTMLTextAreaElement }) =>
          props.onTextChange(event.currentTarget.value)
        }
        onKeyDown={submitOnShortcut}
      />
      <div class="mt-1.5 flex flex-wrap items-center justify-end gap-1">
        <span class="mr-auto text-3xs text-muted-foreground/70 pointer-coarse:hidden">
          {SUBMIT_HINT}
        </span>
        <Show when={voice}>{(held) => <FieldDictation voice={held()} box={() => box} />}</Show>
        <Button variant="ghost-muted" size="xs" onClick={cancel}>
          Cancel
        </Button>
        <Show when={props.onQuote}>
          {(quote) => (
            <Button
              size="xs"
              variant="outline"
              disabled={starting()}
              onClick={() => finish(quote(), true)}
            >
              <Quote class="size-3" />
              Quote
            </Button>
          )}
        </Show>
        <Button
          size="xs"
          disabled={starting() || (!dictating() && props.text.trim() === "")}
          onClick={comment}
        >
          Comment
        </Button>
      </div>
    </div>
  );
}

/** A note that's in the message box, under the lines it's on. */
export function LineNote(props: {
  text: string;
  onDelete?: (() => void) | undefined;
}): JSX.Element {
  return (
    <div
      data-line-note
      class="group/note flex min-w-0 items-start gap-2.5 border-s-2 border-primary/55 bg-primary/[0.045] px-3 py-2.5 font-sans text-foreground selection:bg-primary selection:text-primary-foreground"
      contenteditable={false}
      onPointerDown={stop}
    >
      <MessageCircle class="h-5 w-3.5 shrink-0 text-primary/70" />
      <p class="m-0 min-w-0 flex-1 text-sm leading-5 wrap-anywhere whitespace-pre-wrap" dir="auto">
        {props.text}
      </p>
      <Show when={props.onDelete}>
        {(remove) => (
          <span class="-my-1 -mr-1 flex shrink-0 opacity-0 transition-opacity group-hover/note:opacity-100 focus-within:opacity-100 max-sm:opacity-100 pointer-coarse:opacity-100">
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label="Delete comment"
              onClick={() => remove()()}
            >
              <Trash2 class="size-3" />
            </Button>
          </span>
        )}
      </Show>
    </div>
  );
}
