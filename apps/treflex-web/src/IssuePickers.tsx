// Follows IssueLabelPicker and IssueAssigneePicker in
// apps/web/src/components/issue/IssueDetailPanel.tsx.
import {
  issueAssigneeHeld,
  issueAssigneesAfterPicks,
  issueLabelsAfterPicks,
  issuePicksAfterFailedWrite,
  issuePicksFor,
  issueWriteAfterPicks,
  matchingIssueLabels,
  noIssuePicks,
} from "@t3tools/client-runtime/issue-selection";
import { pullRequestLabelColor } from "@t3tools/client-runtime/pull-request-list";
import {
  isSelected,
  type SelectionDraft,
  toggleSelection,
} from "@t3tools/client-runtime/pull-request-selection";
import type { IssueAssigneeCandidate, IssueDetail, IssueLabelCandidate } from "@t3tools/contracts";
import { textDirection } from "@t3tools/shared/textDirection";
import { createMemo, createSignal, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { Check, Tag, UserPlus } from "./icons";
import type { IIssuePanel } from "./Issue";
import {
  getDefaultIssueCandidates,
  issueAssigneeView,
  IssueCandidatesProvider,
  loadIssueCandidates,
  searchIssueCandidates,
} from "./issueCandidates";
import { replaceIssueSet } from "./IssueWriting";
import { ActorAvatar, actorLogin } from "./pullRequestLook";
import { CandidatePicker } from "./PullRequestPickers";

interface IPickerProps {
  panel: IIssuePanel;
  detail: IssueDetail;
  /** Why the viewer can't change them, or null when they can. */
  refusal: string | null;
}

function useCandidates(panel: () => IIssuePanel) {
  const dispatch = useDispatch();
  const candidates = useProvider(IssueCandidatesProvider, () =>
    untrack(() => getDefaultIssueCandidates(panel())),
  );
  return {
    held: useEntity(candidates),
    load: () => void dispatch(loadIssueCandidates, candidates),
    search: (query: string) => void dispatch(searchIssueCandidates, candidates, query),
  };
}

/** What's picked, which is written as one whole set when the picker closes. */
function usePicks<T>(options: {
  panel: () => IIssuePanel;
  field: "labels" | "assignees";
  /** What the issue holds, as it was last read. */
  held: () => ReadonlyArray<string>;
  /** The set the picks leave, or null when that's what the issue holds. */
  after: (draft: SelectionDraft<T>) => ReadonlyArray<string> | null;
}) {
  const dispatch = useDispatch();
  const [picks, setPicks] = createSignal(noIssuePicks<T>());
  const [open, setOpen] = createSignal(false);
  const read = createMemo(() => ({ Reads: options.panel().Reads }), {
    equals: (one, other) => one.Reads === other.Reads,
  });
  const current = createMemo(() => issuePicksFor(picks(), read(), open()));
  return {
    draft: () => current().draft,
    pick: (key: string, candidate: T, held: boolean) =>
      setPicks({
        ...current(),
        draft: toggleSelection(current().draft, key, candidate, held),
      }),
    start: () => {
      setPicks(issuePicksFor(picks(), read(), false));
      setOpen(true);
    },
    finish: () => {
      const made = current();
      setOpen(false);
      setPicks(made);
      const next = issueWriteAfterPicks(options.after(made.draft), options.held(), made.written);
      if (next === null) return;
      const sent = { ...made, written: next };
      setPicks(sent);
      const { $Id: id } = options.panel();
      void dispatch(replaceIssueSet, id, options.field, next).then((taken) => {
        if (!taken) setPicks((latest) => issuePicksAfterFailedWrite(latest, sent));
      });
    },
  };
}

export function IssueLabelPicker(props: IPickerProps) {
  const { held, load, search } = useCandidates(() => props.panel);
  const names = () => props.detail.labels.map((label) => label.name);
  const picks = usePicks<IssueLabelCandidate>({
    panel: () => props.panel,
    field: "labels",
    held: names,
    after: (draft) => issueLabelsAfterPicks(props.detail, draft),
  });
  const matching = createMemo(() => matchingIssueLabels(held().Loaded?.labels ?? [], held().Query));
  const applied = (label: IssueLabelCandidate) => names().includes(label.name);
  return (
    <CandidatePicker
      icon={Tag}
      label="Change labels"
      refusal={props.refusal}
      query={held().Query}
      searchLabel="Search labels"
      pending={held().Loaded === null && held().Error === null}
      failure={
        held().Loaded === null && held().Error !== null
          ? `The labels could not be read. ${held().Error}`
          : null
      }
      candidates={matching()}
      none="This tracker has no labels."
      noMatch="No label matches that."
      truncated={
        held().Loaded?.truncated === true ? "More labels exist than are listed here." : null
      }
      keyOf={(label) => label.name}
      row={(label) => (
        <>
          <span
            aria-hidden="true"
            class="size-2 shrink-0 rounded-full bg-muted-foreground"
            style={{ "background-color": pullRequestLabelColor(label().color) || undefined }}
          />
          <span dir={textDirection(label().name)} class="min-w-0 flex-1 truncate">
            {label().name}
            <Show when={label().description}>
              {(description) => (
                <span class="text-muted-foreground">
                  {" "}
                  · <bdi dir={textDirection(description())}>{description()}</bdi>
                </span>
              )}
            </Show>
          </span>
          <Show when={isSelected(picks.draft(), label().name, applied(label()))}>
            <Check role="img" aria-label="Applied" class="size-3.5 shrink-0" />
          </Show>
        </>
      )}
      onOpen={() => {
        picks.start();
        load();
      }}
      onClose={picks.finish}
      onQuery={search}
      onPick={(label) => picks.pick(label.name, label, applied(label))}
    />
  );
}

export function IssueAssigneePicker(props: IPickerProps) {
  const { held, load, search } = useCandidates(() => props.panel);
  const picks = usePicks<IssueAssigneeCandidate>({
    panel: () => props.panel,
    field: "assignees",
    held: () => props.detail.assignees.map((actor) => actor.login),
    after: (draft) => issueAssigneesAfterPicks(props.detail, draft),
  });
  const view = createMemo(() => issueAssigneeView(held()));
  const assigned = (person: IssueAssigneeCandidate) => issueAssigneeHeld(props.detail, person);
  const failure = () => (held().Loaded === null ? held().Error : view().error);
  return (
    <CandidatePicker
      icon={UserPlus}
      label="Change assignees"
      refusal={props.refusal}
      query={held().Query}
      searchLabel="Search people"
      pending={(held().Loaded === null && held().Error === null) || view().pending}
      failure={failure() === null ? null : `The people could not be read. ${failure() ?? ""}`}
      candidates={view().candidates}
      none="Nobody can be assigned here."
      noMatch="Nobody matches that."
      truncated={
        held().Loaded?.truncated === true ? "More people exist than are listed here." : null
      }
      keyOf={(person) => person.id}
      row={(person) => (
        <>
          <span class="flex min-w-0 flex-1 items-center gap-1.5">
            <ActorAvatar actor={person()} size="size-4" />
            <span class="truncate font-medium text-foreground">{actorLogin(person())}</span>
          </span>
          <Show when={isSelected(picks.draft(), person().id, assigned(person()))}>
            <Check role="img" aria-label="Assigned" class="size-3.5 shrink-0" />
          </Show>
        </>
      )}
      onOpen={() => {
        picks.start();
        load();
      }}
      onClose={picks.finish}
      onQuery={search}
      onPick={(person) => picks.pick(person.id, person, assigned(person))}
    />
  );
}
