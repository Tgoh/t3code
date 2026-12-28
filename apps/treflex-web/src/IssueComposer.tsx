// Follows apps/web/src/components/issue/IssueCommentComposer.tsx.
import type { IssueCommentAudience, IssueDetail } from "@t3tools/contracts";
import { markdownProseDirection } from "@t3tools/shared/textDirection";
import { createSignal, flush, For, Show } from "solid-js";
import { useDispatch } from "treflex-solid";

import { COMPOSER_SURFACE } from "./Composer";
import { FieldDictation, hasWords, sendDictated, usePanelVoice } from "./FieldDictation";
import { ArrowUp, ChevronDown } from "./icons";
import type { IIssuePanel } from "./Issue";
import { postIssueComment, writeOnIssue } from "./IssueWriting";
import { isSendShortcut } from "./PullRequestField";
import { Button } from "./ui/Button";
import { MenuPopup, MenuRadioGroup, MenuRadioItem, openMenuFromKeys } from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { Spinner } from "./ui/Spinner";

const AUDIENCES: Record<IssueCommentAudience, string> = {
  internal: "Internal note",
  public: "Reply to customer",
};

// On a phone the card moves when its field loses the focus, out from under the press.
const keepFocus = (event: MouseEvent) => event.preventDefault();

function AudienceMenu(props: { panel: IIssuePanel; disabled: boolean }) {
  const dispatch = useDispatch();
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  return (
    <>
      <Button
        size="xs"
        variant="ghost"
        class="mr-auto"
        disabled={props.disabled}
        onPointerDown={keepFocus}
        onMouseDown={keepFocus}
        aria-haspopup="menu"
        aria-expanded={anchor() === null ? "false" : "true"}
        onClick={(event) => setAnchor(event.currentTarget as HTMLElement)}
        onKeyDown={(event) => {
          const trigger = event.currentTarget as HTMLElement;
          openMenuFromKeys(event, () => setAnchor(trigger));
        }}
      >
        {AUDIENCES[props.panel.Written.Audience]}
        <ChevronDown aria-hidden="true" class="size-3" />
      </Button>
      <Presence when={anchor()}>
        {(held) => (
          <MenuPopup anchor={held()} align="start" side="top" onClose={() => setAnchor(null)}>
            <MenuRadioGroup
              value={props.panel.Written.Audience}
              onValueChange={(picked) =>
                void dispatch(writeOnIssue, props.panel.$Id, {
                  Audience: picked as IssueCommentAudience,
                })
              }
            >
              <For each={Object.entries(AUDIENCES)}>
                {([value, label]) => (
                  <MenuRadioItem value={value} closeOnClick>
                    {label}
                  </MenuRadioItem>
                )}
              </For>
            </MenuRadioGroup>
          </MenuPopup>
        )}
      </Presence>
    </>
  );
}

/** The card over the foot of an issue that a comment is written in. */
export function IssueComposer(props: {
  panel: IIssuePanel;
  detail: IssueDetail;
  /** Why the viewer can't comment here, or null when they can. */
  refusal: string | null;
}) {
  const dispatch = useDispatch();
  let form: HTMLFormElement | undefined;
  let field: HTMLTextAreaElement | undefined;
  const text = () => props.panel.Written.Comment;
  const audiences = () => props.detail.commentAudiences === true;
  const locked = () => props.refusal !== null || props.panel.Posting;
  const voice = usePanelVoice(() => ({
    Kind: "issueComment",
    PanelId: props.panel.$Id,
    Part: "",
    ProjectId: props.panel.Reference.ProjectId,
    Title: props.detail.title,
  }));
  const blocked = () => locked() || !hasWords(voice, text().trim() !== "");
  const submit = () => {
    if (!blocked()) sendDictated(voice, { Kind: "issueComment" }, post);
  };
  const post = () => {
    // The field is off while it posts, which would drop the focus out of the panel.
    if (form?.contains(document.activeElement)) form.focus({ preventScroll: true });
    void dispatch(postIssueComment, props.panel.$Id).then(() => {
      flush();
      if (form !== undefined && document.activeElement === form)
        field?.focus({ preventScroll: true });
    });
  };
  return (
    <div class="pointer-events-none absolute inset-x-0 bottom-0 z-20 px-3 pb-[calc(var(--composer-gap,21px)+var(--safe-bottom))]">
      <div
        class={`${COMPOSER_SURFACE} pointer-events-auto mx-auto max-w-(--chat-content-max-width)`}
      >
        <form
          ref={(element) => {
            form = element;
          }}
          tabindex={-1}
          class={`flex flex-col rounded-[inherit] outline-none ${audiences() && props.panel.Written.Audience === "internal" ? "bg-warning-surface" : ""}`}
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <textarea
            ref={(element) => {
              field = element;
            }}
            dir={markdownProseDirection(text()) ?? "auto"}
            rows={2}
            class={`field-sizing-content max-h-64 w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-base text-foreground outline-none wrap-anywhere placeholder:text-muted-foreground/70 disabled:opacity-64 sm:text-sm ${audiences() ? "min-h-[calc(2lh+1rem)]" : "min-h-[2lh]"}`}
            aria-label="Add a comment"
            placeholder={props.refusal ?? "Leave a comment"}
            value={text()}
            disabled={locked()}
            readonly={voice.busy()}
            data-dictates={voice.offered() ? "" : undefined}
            onInput={(event) =>
              void dispatch(writeOnIssue, props.panel.$Id, { Comment: event.currentTarget.value })
            }
            onKeyDown={(event) => {
              if (!isSendShortcut(event)) return;
              event.preventDefault();
              event.stopPropagation();
              if (!event.repeat) submit();
            }}
          />
          <div class="flex flex-wrap items-center justify-end gap-2 px-2.5 pb-2.5">
            <Show when={audiences()}>
              <AudienceMenu panel={props.panel} disabled={locked()} />
            </Show>
            <FieldDictation voice={voice} box={() => field!} disabled={locked()} />
            <button
              type="submit"
              class="flex size-8 items-center justify-center rounded-full bg-message-action text-message-action-foreground shadow-xs transition-all duration-150 enabled:cursor-pointer hover:scale-105 hover:bg-message-action-hover disabled:pointer-events-none disabled:bg-foreground/12 disabled:text-muted-foreground disabled:shadow-none"
              disabled={blocked()}
              onPointerDown={keepFocus}
              onMouseDown={keepFocus}
              aria-label={props.panel.Posting ? "Posting comment" : "Comment"}
            >
              <Show
                when={props.panel.Posting}
                fallback={<ArrowUp aria-hidden="true" class="size-4" />}
              >
                <Spinner size="sm" aria-hidden="true" />
              </Show>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
