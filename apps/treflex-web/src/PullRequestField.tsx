// Follows PullRequestMarkdownTextarea.tsx, PullRequestMarkdownEditor.tsx and
// PullRequestEditButton.tsx in apps/web/src/components/pullRequest.
import type { PullRequestReferenceCandidate } from "@t3tools/contracts";
import {
  detectPullRequestComposerTrigger,
  insertPullRequestCompletion,
  type PullRequestCompletion,
  pullRequestCompletions,
} from "@t3tools/shared/pullRequestComposerTrigger";
import { markdownProseDirection, textDirection } from "@t3tools/shared/textDirection";
import { type JSX, Portal } from "@solidjs/web";
import { createMemo, createSignal, createUniqueId, For, onSettled, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { forgetOnEscape, type IFieldVoice } from "./FieldDictation";
import { CircleCheck, CircleDot, Pencil } from "./icons";
import { PullRequestMarkdown } from "./PullRequestBody";
import { ActorAvatar, lookLabel, lookTone, PullRequestGlyph } from "./pullRequestLook";
import type { IHostMarkdown } from "./pullRequestMarkdown";
import {
  foundMentions,
  getDefaultPullRequestMentions,
  type ICompletions,
  PullRequestMentions,
  searchMentions,
} from "./pullRequestMentions";
import { Button } from "./ui/Button";
import { createPopup, type ISide } from "./ui/floating";
import { Presence } from "./ui/Presence";
import { rootFontSize } from "./ui/rootFontSize";
import { Textarea } from "./ui/Textarea";
import { Toggle, ToggleGroup } from "./ui/ToggleGroup";

const LIMIT = 8;
/** About a full list, which the side it opens on is picked for. */
const LIST_HEIGHT_REM = 20;

const isComposing = (event: KeyboardEvent) => event.isComposing || event.keyCode === 229;

const isPlain = (event: KeyboardEvent) =>
  !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;

export const isSendShortcut = (event: KeyboardEvent) =>
  !isComposing(event) &&
  event.key === "Enter" &&
  (event.metaKey || event.ctrlKey) &&
  !event.shiftKey &&
  !event.altKey;

const SAYS = {
  mention: {
    Label: "Mention a user",
    Pending: "Searching users...",
    Failed: "Couldn't search users on the host",
    None: "No matching users",
  },
  reference: {
    Label: "Reference an issue or change request",
    Pending: "Searching...",
    Failed: "Couldn't search the host",
    None: "No matching issues or change requests",
  },
};

function ReferenceIcon(props: { candidate: PullRequestReferenceCandidate }) {
  const open = () => props.candidate.state === "open";
  const look = () => (props.candidate.state === "closed" ? "closed" : props.candidate.state);
  return (
    <Show
      when={props.candidate.kind === "change-request"}
      fallback={
        <span
          role="img"
          aria-label={open() ? "Open issue" : "Closed issue"}
          class={`inline-flex shrink-0 ${lookTone(open() ? "open" : "merged")}`}
        >
          <Show when={open()} fallback={<CircleCheck class="size-4" />}>
            <CircleDot class="size-4" />
          </Show>
        </span>
      }
    >
      <span
        role="img"
        aria-label={lookLabel(look())}
        class={`inline-flex shrink-0 ${lookTone(look())}`}
      >
        <PullRequestGlyph look={look()} class="size-4" />
      </span>
    </Show>
  );
}

function SuggestionRow(props: { completion: PullRequestCompletion }) {
  const person = () => (props.completion.kind === "mention" ? props.completion.actor : null);
  const reference = () =>
    props.completion.kind === "reference" ? props.completion.candidate : null;
  return (
    <>
      <Show when={person()}>
        {(actor) => (
          <>
            <ActorAvatar actor={actor()} size="size-5" />
            <span class="truncate font-medium">{actor().login}</span>
            <Show when={actor().name && actor().name !== actor().login}>
              <span dir="auto" class="min-w-0 truncate text-muted-foreground">
                {actor().name}
              </span>
            </Show>
          </>
        )}
      </Show>
      <Show when={reference()}>
        {(candidate) => (
          <>
            <ReferenceIcon candidate={candidate()} />
            <span class="shrink-0 font-medium tabular-nums">{candidate().reference}</span>
            <span
              class="min-w-0 truncate text-muted-foreground"
              dir={textDirection(candidate().title)}
            >
              {candidate().title}
            </span>
          </>
        )}
      </Show>
    </>
  );
}

/** A list under the text field, which keeps the focus and the caret. */
function SuggestionPopup(props: {
  anchor: HTMLTextAreaElement;
  wide: boolean;
  onClose: () => void;
  children: JSX.Element;
}) {
  const anchor = untrack(() => props.anchor);
  const box = anchor.getBoundingClientRect();
  const below = window.innerHeight - box.bottom;
  const side: ISide =
    below < LIST_HEIGHT_REM * rootFontSize() && box.top > below ? "top" : "bottom";
  const popup = createPopup({
    anchor,
    trigger: anchor,
    nested: true,
    placement: () => ({ side, align: "start", sideOffset: 4, alignOffset: 0 }),
    onClose: () => props.onClose(),
    initialFocus: () => {},
  });
  return (
    <Portal mount={anchor.closest("dialog") ?? document.body}>
      <div
        ref={(held) => popup.positioner(held)}
        class="z-[130] max-w-(--available-width)"
        style={{ position: "fixed", left: "0px", top: "0px" }}
      >
        <div
          ref={(held) => popup.popup(held)}
          class={`dropdown-glass max-h-[min(20rem,var(--available-height))] max-w-[calc(100vw-2rem)] origin-(--transform-origin) overflow-y-auto rounded-lg p-1.5 text-popover-foreground shadow-lg/5 transition-[scale,opacity] data-ending-style:scale-98 data-ending-style:opacity-0 data-starting-style:scale-98 data-starting-style:opacity-0 ${props.wide ? "w-80" : "w-64"}`}
          // Keeps the focus, and the caret, in the text.
          onMouseDown={(event) => event.preventDefault()}
        >
          {props.children}
        </div>
      </div>
    </Portal>
  );
}

/** A text field for a host's Markdown, which completes `@name`, `#123` and `!123`. */
export function PullRequestField(props: {
  /** Null for a plain text field. Its project is read once. */
  completions: ICompletions | null;
  value: string;
  onValueChange: (value: string) => void;
  label: string;
  placeholder?: string | undefined;
  rows: number;
  disabled?: boolean;
  /** Lets it be dictated into, which takes no typing meanwhile. Read once. */
  voice?: IFieldVoice | undefined;
  onKeyDown?: (event: KeyboardEvent) => void;
  ref?: (element: HTMLTextAreaElement) => void;
}) {
  const dispatch = useDispatch();
  const mentions = useProvider(PullRequestMentions, () =>
    untrack(() =>
      getDefaultPullRequestMentions(
        props.completions?.EnvironmentId ?? "",
        props.completions?.ProjectId ?? "",
      ),
    ),
  );
  const mentionsState = useEntity(mentions);
  const listId = createUniqueId();
  const [element, setElement] = createSignal<HTMLTextAreaElement>();
  const [caret, setCaret] = createSignal<number | null>(null);
  const [dismissedAt, setDismissedAt] = createSignal<number | null>(null);
  const [highlight, setHighlight] = createSignal({ Query: "", Index: 0 });
  const support = () => {
    if (props.completions === null) return null;
    const { mentions: people, referenceSigils } = props.completions.Support;
    return people === true || (referenceSigils?.length ?? 0) > 0
      ? { mentions: people, referenceSigils }
      : null;
  };
  const triggerAt = (text: string, at: number | null) => {
    const held = support();
    return held === null || at === null ? null : detectPullRequestComposerTrigger(text, at, held);
  };
  const voice = untrack(() => props.voice);
  const dictating = () => voice?.busy() === true;
  const trigger = createMemo(() => {
    if (dictating()) return null;
    const held = triggerAt(props.value, caret());
    return held === null || held.rangeStart === dismissedAt() ? null : held;
  });
  const found = createMemo(() => {
    const held = trigger();
    return held === null ? null : foundMentions(mentionsState(), held);
  });
  const rows = createMemo(() => {
    const held = found();
    return held === null ? [] : pullRequestCompletions(trigger(), held.Options, LIMIT);
  });
  const highlighted = () =>
    highlight().Query === trigger()?.query ? Math.min(highlight().Index, rows().length - 1) : 0;
  const optionId = (index: number) => `${listId}-${index}`;
  const says = () => SAYS[trigger()?.kind ?? "mention"];
  const moveCaret = (target: HTMLTextAreaElement, typed: boolean) => {
    const at = target.selectionStart === target.selectionEnd ? target.selectionStart : null;
    setCaret(at);
    const held = triggerAt(target.value, at);
    if (held !== null && (typed || held.rangeStart !== dismissedAt()))
      void dispatch(searchMentions, mentions, held);
  };
  const pick = (completion: PullRequestCompletion) => {
    const held = trigger();
    const target = element();
    if (held === null || target === undefined) return;
    const next = insertPullRequestCompletion(props.value, held, completion.token);
    // The caret can only go past the new text once the field holds it.
    target.value = next.text;
    target.setSelectionRange(next.cursor, next.cursor);
    props.onValueChange(next.text);
    setCaret(next.cursor);
    if (next.stillTriggers) setDismissedAt(held.rangeStart);
  };
  const dismiss = () => setDismissedAt(trigger()?.rangeStart ?? null);
  const steer = (event: KeyboardEvent): boolean => {
    const held = trigger();
    if (held === null || isComposing(event)) return false;
    if (event.key === "Escape") {
      dismiss();
      return true;
    }
    const count = rows().length;
    if (count === 0 || !isPlain(event)) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const step = event.key === "ArrowDown" ? 1 : -1;
      setHighlight({ Query: held.query, Index: (highlighted() + step + count) % count });
      return true;
    }
    if (event.key !== "Enter" && event.key !== "Tab") return false;
    pick(rows()[highlighted()]!);
    return true;
  };
  return (
    <>
      <Textarea
        ref={(held: HTMLTextAreaElement) => {
          setElement(held);
          props.ref?.(held);
        }}
        dir={markdownProseDirection(props.value) ?? "auto"}
        rows={props.rows}
        value={props.value}
        disabled={props.disabled}
        readonly={dictating()}
        data-dictates={voice?.offered() ? "" : undefined}
        placeholder={props.placeholder}
        aria-label={props.label}
        role={support() === null ? undefined : "combobox"}
        aria-autocomplete={support() === null ? undefined : "list"}
        aria-expanded={support() === null ? undefined : trigger() === null ? "false" : "true"}
        aria-controls={rows().length > 0 ? listId : undefined}
        aria-activedescendant={rows().length > 0 ? optionId(highlighted()) : undefined}
        onInput={(event: InputEvent & { currentTarget: HTMLTextAreaElement }) => {
          setDismissedAt(null);
          props.onValueChange(event.currentTarget.value);
          moveCaret(event.currentTarget, true);
        }}
        onSelect={(event: Event & { currentTarget: HTMLTextAreaElement }) =>
          moveCaret(event.currentTarget, false)
        }
        onBlur={() => setCaret(null)}
        onKeyDown={(event: KeyboardEvent) => {
          if (!steer(event)) {
            if (voice === undefined || !forgetOnEscape(voice, event)) props.onKeyDown?.(event);
            return;
          }
          event.preventDefault();
          event.stopPropagation();
        }}
      />
      <Presence when={trigger() === null ? null : element()}>
        {(anchor) => (
          <SuggestionPopup
            anchor={anchor()}
            wide={trigger()?.kind === "reference"}
            onClose={dismiss}
          >
            <Show
              when={rows().length > 0}
              fallback={
                <p class="px-1.5 py-0.5 text-xs text-muted-foreground">
                  {found()?.Pending
                    ? says().Pending
                    : found()?.Failed
                      ? says().Failed
                      : says().None}
                </p>
              }
            >
              <div id={listId} role="listbox" aria-label={says().Label}>
                <For each={rows()} keyed={(row) => row.token}>
                  {(row, index) => (
                    <div
                      id={optionId(index())}
                      role="option"
                      aria-selected={index() === highlighted() ? "true" : "false"}
                      class={`flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm ${index() === highlighted() ? "bg-accent text-accent-foreground" : ""}`}
                      onMouseMove={() => {
                        const query = trigger()?.query;
                        if (query !== undefined && index() !== highlighted())
                          setHighlight({ Query: query, Index: index() });
                      }}
                      onClick={() => pick(row())}
                    >
                      <SuggestionRow completion={row()} />
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </SuggestionPopup>
        )}
      </Presence>
    </>
  );
}

/** Text being changed, with a preview, over Save and Cancel. */
export function PullRequestEditor(props: {
  host: IHostMarkdown;
  completions: ICompletions | null;
  text: string;
  label: string;
  placeholder?: string;
  saving: boolean;
  allowEmpty?: boolean;
  /** Read once: whether it was just opened, and takes the focus. */
  focused: boolean;
  class?: string;
  onChange: (text: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const [preview, setPreview] = createSignal(false);
  const empty = () => props.text.trim() === "";
  const blocked = () => props.saving || (empty() && props.allowEmpty !== true);
  let field: HTMLTextAreaElement | undefined;
  onSettled(() => {
    if (untrack(() => props.focused)) field?.focus({ preventScroll: true });
  });
  return (
    <div
      class={`space-y-2 ${props.class ?? ""}`}
      onKeyDown={(event) => {
        if (isComposing(event)) return;
        if (isSendShortcut(event)) {
          event.preventDefault();
          event.stopPropagation();
          if (!blocked() && !event.repeat) props.onSave();
          return;
        }
        if (event.key !== "Escape" || props.saving) return;
        event.preventDefault();
        event.stopPropagation();
        props.onCancel();
      }}
    >
      <ToggleGroup
        aria-label="Markdown editor mode"
        value={[preview() ? "preview" : "write"]}
        onValueChange={([mode]) => {
          if (mode !== undefined) setPreview(mode === "preview");
        }}
      >
        <Toggle value="write" disabled={props.saving}>
          Write
        </Toggle>
        <Toggle value="preview" disabled={props.saving}>
          Preview
        </Toggle>
      </ToggleGroup>
      <Show
        when={preview()}
        fallback={
          <PullRequestField
            ref={(element) => {
              field = element;
            }}
            completions={props.completions}
            rows={6}
            value={props.text}
            label={props.label}
            placeholder={props.placeholder}
            disabled={props.saving}
            onValueChange={(text) => props.onChange(text)}
          />
        }
      >
        <div class="rounded-lg border border-border/60 px-3 py-2">
          <Show
            when={!empty()}
            fallback={<p class="text-xs text-muted-foreground">Nothing to preview.</p>}
          >
            <PullRequestMarkdown text={props.text} host={props.host} />
          </Show>
        </div>
      </Show>
      <div class="flex justify-end gap-2">
        <Button size="xs" variant="ghost" disabled={props.saving} onClick={() => props.onCancel()}>
          Cancel
        </Button>
        <Button size="xs" variant="outline" disabled={blocked()} onClick={() => props.onSave()}>
          {props.saving ? "Saving..." : "Save"}
        </Button>
      </div>
    </div>
  );
}

/** Shows as its `group` is hovered or focused, and always on a touch screen. */
export const PullRequestEditButton = (props: {
  label: string;
  ref?: (element: HTMLButtonElement) => void;
  onClick: () => void;
}) => (
  <span class="flex shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 focus-within:opacity-100 motion-reduce:transition-none pointer-coarse:opacity-100">
    <Button
      ref={(element: HTMLButtonElement) => props.ref?.(element)}
      size="icon-xs"
      variant="ghost-muted"
      aria-label={props.label}
      onClick={() => props.onClick()}
    >
      <Pencil aria-hidden="true" class="size-3" />
    </Button>
  </span>
);
