// Follows PullRequestComposer.tsx, PullRequestCommentForm.tsx and PullRequestReviewForm.tsx in
// apps/web/src/components/pullRequest.
import { canPerformPullRequestAction } from "@t3tools/client-runtime/pull-request-actions";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { PullRequestDetail, PullRequestReviewVerdict } from "@t3tools/contracts";
import { Dynamic } from "@solidjs/web";
import { createSignal, For, Show } from "solid-js";
import { useDispatch } from "treflex-solid";

import { FieldDictation, hasWords, sendDictated, usePanelVoice } from "./FieldDictation";
import {
  Check,
  CircleX,
  GitPullRequestArrow,
  GitPullRequestClosed,
  MessageSquare,
  Send,
  X,
} from "./icons";
import { APPROVAL_NOTE } from "./PullRequestControls";
import { isSendShortcut, PullRequestField } from "./PullRequestField";
import { changeRequestTerms } from "./pullRequestLook";
import { usePage } from "./PullRequestParts";
import { canSubmitReview } from "./pullRequestRules";
import {
  openComposer,
  pickVerdict,
  postComment,
  submitReview,
  writeOnPullRequest,
} from "./PullRequestWriting";
import { Button } from "./ui/Button";
import { useInlineConfirm } from "./ui/inlineConfirm";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";
import { Select, SelectItem, SelectPopup, SelectTrigger } from "./ui/Select";
import { Toggle, ToggleGroup } from "./ui/ToggleGroup";

const VERDICTS: Record<PullRequestReviewVerdict, { Label: string; Icon: typeof Check }> = {
  comment: { Label: "Comment", Icon: MessageSquare },
  approve: { Label: "Approve", Icon: Check },
  "request-changes": { Label: "Request changes", Icon: CircleX },
};

/** The kinds of review the viewer can give, in the order they're offered. */
export const offeredVerdicts = (detail: PullRequestDetail): PullRequestReviewVerdict[] =>
  (Object.keys(VERDICTS) as PullRequestReviewVerdict[]).filter(
    (verdict) =>
      detail.capabilities.review.verdicts.includes(verdict) &&
      detail.viewerPermissions.verdicts.includes(verdict),
  );

function CommentForm() {
  const { panel, detail, completions } = usePage();
  const dispatch = useDispatch();
  const confirm = useInlineConfirm();
  const body = () => panel().Written.Comment;
  const locked = () => panel().Posting !== null || panel().Acting !== null;
  const voice = usePanelVoice(() => ({
    Kind: "pullComment",
    PanelId: panel().$Id,
    Part: "",
    ProjectId: detail().projectId,
    Title: detail().title,
  }));
  let field: HTMLTextAreaElement | undefined;
  const blocked = () => locked() || !hasWords(voice, body().trim() !== "");
  const after = (): "close" | "reopen" | null => {
    if (canPerformPullRequestAction(detail(), "close")) return "close";
    return canPerformPullRequestAction(detail(), "reopen") ? "reopen" : null;
  };
  const post = (then: "close" | "reopen" | null) =>
    sendDictated(
      voice,
      { Kind: "pullComment", After: then },
      () => void dispatch(postComment, panel().$Id, then),
    );
  return (
    <div class="space-y-2">
      <PullRequestField
        ref={(element) => {
          field = element;
        }}
        voice={voice}
        completions={completions()}
        rows={3}
        value={body()}
        disabled={locked()}
        placeholder="Leave a comment"
        label={`Comment on this ${changeRequestTerms(detail().url).singular}`}
        onValueChange={(text) => void dispatch(writeOnPullRequest, panel().$Id, { Comment: text })}
        onKeyDown={(event) => {
          if (!isSendShortcut(event)) return;
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat && !blocked()) post(null);
        }}
      />
      <div class="flex flex-wrap items-center justify-end gap-2">
        <FieldDictation voice={voice} box={() => field!} disabled={locked()} />
        <Show when={after() === "close"}>
          <Button
            size="xs"
            variant="destructive-outline"
            disabled={blocked()}
            onBlur={confirm.disarm}
            onClick={(event) => confirm.press(event, () => post("close"))}
          >
            <GitPullRequestClosed aria-hidden="true" class="size-3.5" />
            <span class="inline-grid">
              <span aria-hidden="true" class="invisible col-start-1 row-start-1">
                Close with comment
              </span>
              <span class="col-start-1 row-start-1">
                {panel().Posting === "close"
                  ? "Closing..."
                  : confirm.armed()
                    ? "Confirm close?"
                    : "Close with comment"}
              </span>
            </span>
          </Button>
        </Show>
        <Show when={after() === "reopen"}>
          <Button size="xs" variant="outline" disabled={blocked()} onClick={() => post("reopen")}>
            <GitPullRequestArrow aria-hidden="true" class="size-3.5" />
            {panel().Posting === "reopen" ? "Reopening..." : "Reopen with comment"}
          </Button>
        </Show>
        <Button size="xs" variant="outline" disabled={blocked()} onClick={() => post(null)}>
          <Send aria-hidden="true" class="size-3.5" />
          {panel().Posting === "comment" ? "Posting..." : "Comment"}
        </Button>
      </div>
    </div>
  );
}

function VerdictLabel(props: { verdict: PullRequestReviewVerdict }) {
  return (
    <span class="flex items-center gap-1.5">
      <Dynamic component={VERDICTS[props.verdict].Icon} class="size-3" />
      {VERDICTS[props.verdict].Label}
    </span>
  );
}

function ReviewForm() {
  const { panel, detail, completions } = usePage();
  const dispatch = useDispatch();
  const summary = () => panel().Written.Review;
  const offered = () => offeredVerdicts(detail());
  const verdict = () =>
    offered().includes(panel().Verdict) ? panel().Verdict : (offered()[0] ?? "comment");
  const summaryRequired = () =>
    sourceControlClients.get(detail().provider).reviewSummaryRequired("request-changes");
  const says = (text: string) =>
    canSubmitReview(verdict(), text, panel().Written.Lines.length, summaryRequired());
  const voice = usePanelVoice(() => ({
    Kind: "pullReview",
    PanelId: panel().$Id,
    Part: "",
    ProjectId: detail().projectId,
    Title: detail().title,
  }));
  let field: HTMLTextAreaElement | undefined;
  const blocked = () => panel().Reviewing || !hasWords(voice, says(summary()));
  const submit = () => {
    if (blocked()) return;
    const Verdict = verdict();
    sendDictated(
      voice,
      { Kind: "pullReview", Verdict },
      () => void dispatch(submitReview, panel().$Id, Verdict),
    );
  };
  const placeholder = () => {
    if (says("")) return "Summarize your review (optional)";
    if (verdict() === "request-changes" && summaryRequired())
      return "Summarize your review (required to request changes)";
    return detail().capabilities.diff && detail().capabilities.review.inlineComment
      ? "Summarize your review or add line comments"
      : "Summarize your review";
  };
  return (
    <>
      <PullRequestField
        ref={(element) => {
          field = element;
        }}
        voice={voice}
        completions={completions()}
        rows={3}
        value={summary()}
        placeholder={placeholder()}
        label="Review summary"
        onValueChange={(text) => void dispatch(writeOnPullRequest, panel().$Id, { Review: text })}
        onKeyDown={(event) => {
          if (!isSendShortcut(event) || event.repeat) return;
          event.preventDefault();
          event.stopPropagation();
          submit();
        }}
      />
      <Show when={verdict() === "approve" && detail().viewerPermissions.approvalAdvisory === true}>
        <p class="mt-2 text-xs text-muted-foreground">{APPROVAL_NOTE}</p>
      </Show>
      <div class="mt-2 flex flex-wrap items-center justify-end gap-2">
        <FieldDictation voice={voice} box={() => field!} disabled={panel().Reviewing} />
        <Show when={offered().length > 1}>
          <Select
            value={verdict()}
            disabled={panel().Reviewing}
            onValueChange={(picked) =>
              void dispatch(pickVerdict, panel().$Id, picked as PullRequestReviewVerdict)
            }
          >
            <SelectTrigger size="xs" class="w-auto min-w-0" aria-label="Review verdict">
              <VerdictLabel verdict={verdict()} />
            </SelectTrigger>
            <SelectPopup side="top" alignItemWithTrigger={false}>
              <For each={offered()}>
                {(held) => (
                  <SelectItem value={held}>
                    <VerdictLabel verdict={held} />
                  </SelectItem>
                )}
              </For>
            </SelectPopup>
          </Select>
        </Show>
        <Button size="xs" disabled={blocked()} onClick={submit}>
          {panel().Reviewing ? "Submitting..." : "Submit review"}
        </Button>
      </div>
    </>
  );
}

/** The round button over the tabs, which opens a comment or a review to write. */
export function PullRequestComposer() {
  const { panel, detail, allowed } = usePage();
  const dispatch = useDispatch();
  const [trigger, setTrigger] = createSignal<HTMLElement>();
  const comments = () => detail().capabilities.comment && detail().viewerPermissions.comment;
  const reviews = () => offeredVerdicts(detail()).length > 0;
  const pending = () => panel().Written.Lines.length;
  const started = () => pending() > 0 || panel().Written.Review.trim() !== "";
  const formOf = (asked: "comment" | "review") => {
    if (!comments()) return "review";
    return reviews() ? asked : "comment";
  };
  const term = () => changeRequestTerms(detail().url).singular;
  const label = () => {
    if (pending() > 0)
      return `Review ${term()}, ${pending()} ${pending() === 1 ? "comment" : "comments"} pending`;
    return started() || !comments() ? `Review ${term()}` : `Comment on ${term()}`;
  };
  const show = (next: "comment" | "review" | null) =>
    void dispatch(openComposer, panel().$Id, next);
  return (
    <Show when={allowed() && (comments() || reviews())}>
      <div class="absolute right-4 bottom-3 z-20">
        <Button
          ref={(element: HTMLButtonElement) => setTrigger(element)}
          size="icon"
          variant="glass"
          aria-label={label()}
          aria-haspopup="dialog"
          aria-expanded={panel().Composer === null ? "false" : "true"}
          onClick={() => {
            if (panel().Composer === null) show(started() ? "review" : "comment");
            else show(null);
          }}
        >
          <MessageSquare class="size-4" />
          <Show when={pending() > 0}>
            <span
              aria-hidden="true"
              class="absolute -top-1 -right-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-info px-1 text-3xs font-semibold text-white tabular-nums"
            >
              {pending()}
            </span>
          </Show>
        </Button>
        <Presence when={panel().Composer}>
          {(asked) => (
            <PopoverPopup
              anchor={trigger()!}
              side="top"
              align="end"
              sideOffset={8}
              width="lg"
              label={`${term().charAt(0).toUpperCase()}${term().slice(1)} composer`}
              initialFocus={(popup) => popup.querySelector("textarea")}
              onClose={() => show(null)}
            >
              <div class="mb-3 flex items-center justify-between gap-2">
                <Show
                  when={comments() && reviews()}
                  fallback={
                    <h2 class="text-sm font-medium">
                      {formOf(asked()) === "review" ? `Review ${term()}` : `Comment on ${term()}`}
                    </h2>
                  }
                >
                  <ToggleGroup
                    aria-label="Composer mode"
                    value={[formOf(asked())]}
                    onValueChange={([next]) => {
                      if (next === "comment" || next === "review") show(next);
                    }}
                  >
                    <Toggle value="comment">Comment</Toggle>
                    <Toggle value="review">
                      {pending() > 0 ? `Review (${pending()})` : "Review"}
                    </Toggle>
                  </ToggleGroup>
                </Show>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Close composer"
                  onClick={() => show(null)}
                >
                  <X class="size-3.5" />
                </Button>
              </div>
              <Show when={formOf(asked()) === "review"} fallback={<CommentForm />}>
                <ReviewForm />
              </Show>
            </PopoverPopup>
          )}
        </Presence>
      </div>
    </Show>
  );
}
