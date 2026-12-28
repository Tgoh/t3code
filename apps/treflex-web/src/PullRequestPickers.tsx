// Follows PullRequestCandidatePicker.tsx, PullRequestReviewerPicker.tsx and
// PullRequestLabelPicker.tsx in apps/web/src/components/pullRequest.
import { pullRequestLabelColor } from "@t3tools/client-runtime/pull-request-list";
import type { ReviewerTruncation } from "@t3tools/client-runtime/pull-request-reviewers";
import {
  emptySelection,
  isSelected,
  matchingPullRequestLabels,
  selectionChanges,
  toggleSelection,
} from "@t3tools/client-runtime/pull-request-selection";
import type { PullRequestLabelCandidate, PullRequestReviewerCandidate } from "@t3tools/contracts";
import { textDirection } from "@t3tools/shared/textDirection";
import { Dynamic, type JSX } from "@solidjs/web";
import { createMemo, createSignal, For, Match, Show, Switch, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { Check, Tag, UserPlus } from "./icons";
import {
  changeLabels,
  changeReviewers,
  forgetLabels,
  forgetReviewers,
  getDefaultLabelCandidates,
  getDefaultReviewerCandidates,
  LabelCandidates,
  loadLabels,
  loadReviewers,
  ReviewerCandidates,
  reviewerView,
  searchLabels,
  searchReviewers,
} from "./pullRequestCandidates";
import { ActorAvatar, actorLogin } from "./pullRequestLook";
import { usePage } from "./PullRequestParts";
import { Button } from "./ui/Button";
import {
  Combobox,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  openComboboxFromKeys,
} from "./ui/Combobox";
import { Presence } from "./ui/Presence";
import { Skeleton } from "./ui/Skeleton";

const LOADING_WIDTHS = ["w-2/5", "w-1/3", "w-2/5", "w-1/4"];

const Loading = () => (
  <div role="status" aria-label="Loading" class="space-y-1 p-1">
    <For each={LOADING_WIDTHS}>
      {(width) => (
        <div class="flex h-7 items-center gap-2 rounded-md px-2">
          <Skeleton shape="pill" class="size-4" />
          <Skeleton class={`h-3 ${width}`} />
        </div>
      )}
    </For>
  </div>
);

/** A searchable list to pick several from. Nothing is sent until it closes. */
export function CandidatePicker<T>(props: {
  icon: typeof Tag;
  label: string;
  /** Why the host wouldn't take a change, or null when it would. */
  refusal: string | null;
  query: string;
  searchLabel: string;
  pending: boolean;
  /** Said in place of the list when it couldn't be read. */
  failure: string | null;
  candidates: ReadonlyArray<T>;
  none: string;
  noMatch: string;
  /** Said under a list that leaves some out. */
  truncated: string | null;
  keyOf: (candidate: T) => string;
  row: (candidate: () => T) => JSX.Element;
  onOpen: () => void;
  onClose: () => void;
  onQuery: (query: string) => void;
  onPick: (candidate: T) => void;
}) {
  const [trigger, setTrigger] = createSignal<HTMLButtonElement>();
  const [open, setOpen] = createSignal(false);
  const change = (next: boolean) => {
    if (next === open()) return;
    setOpen(next);
    if (next) props.onOpen();
    else props.onClose();
  };
  return (
    <Show
      when={props.refusal === null}
      fallback={
        <span class="inline-flex" data-tip={props.refusal ?? undefined} data-tip-side="bottom">
          <Button size="icon-xs" variant="ghost" aria-disabled="true" aria-label={props.label}>
            <Dynamic component={props.icon} aria-hidden="true" class="size-3.5" />
          </Button>
        </span>
      }
    >
      <Button
        ref={setTrigger}
        size="icon-xs"
        variant="ghost"
        aria-label={props.label}
        aria-haspopup="listbox"
        aria-expanded={open() ? "true" : "false"}
        onClick={() => change(!open())}
        onKeyDown={(event) => openComboboxFromKeys(event, () => change(true))}
      >
        <Dynamic component={props.icon} aria-hidden="true" class="size-3.5" />
      </Button>
      <Presence when={open() && trigger()}>
        {(anchor) => (
          <Combobox value={null}>
            <ComboboxPopup anchor={anchor()} class="w-72" onClose={() => change(false)}>
              <ComboboxSearchInput
                placeholder={props.searchLabel}
                value={props.query}
                onInput={(event) => props.onQuery(event.currentTarget.value)}
              />
              <div class="flex max-h-72 min-h-0 flex-col">
                <ComboboxList>
                  <Switch
                    fallback={
                      <For each={props.candidates} keyed={(held) => props.keyOf(held)}>
                        {(candidate) => (
                          <ComboboxItem
                            value={untrack(() => props.keyOf(candidate()))}
                            onClick={() => props.onPick(candidate())}
                          >
                            {props.row(candidate)}
                          </ComboboxItem>
                        )}
                      </For>
                    }
                  >
                    <Match when={props.pending}>
                      <Loading />
                    </Match>
                    <Match when={props.failure}>
                      <p class="p-2 text-xs text-muted-foreground">{props.failure}</p>
                    </Match>
                    <Match when={props.candidates.length === 0}>
                      <p class="p-2 text-xs text-muted-foreground">
                        {props.query.length > 0 ? props.noMatch : props.none}
                      </p>
                    </Match>
                  </Switch>
                  <Show when={props.truncated}>
                    <p class="px-2 py-1.5 text-xs text-muted-foreground">{props.truncated}</p>
                  </Show>
                </ComboboxList>
              </div>
            </ComboboxPopup>
          </Combobox>
        )}
      </Presence>
    </Show>
  );
}

const TRUNCATED: Record<ReviewerTruncation, (error: string | null) => string> = {
  unsearchable: () =>
    "This repository has more people with access than are listed here. Ask for the rest on the host.",
  searchable: () =>
    "This repository has more people with access than are listed here. Search to find them.",
  "search-failed": (error) =>
    `Only the people already listed are matched: the host search failed. ${error ?? ""}`,
  "search-truncated": () =>
    "More people match than the host returned. Keep typing to narrow it down.",
};

const personKey = (person: PullRequestReviewerCandidate) => `${person.kind}:${person.id}`;

export function ReviewerPicker() {
  const { panel, detail } = usePage();
  const dispatch = useDispatch();
  const candidates = useProvider(ReviewerCandidates, () =>
    untrack(() =>
      getDefaultReviewerCandidates(
        panel(),
        detail().capabilities.reviewers.searchCandidates === true,
      ),
    ),
  );
  const held = useEntity(candidates);
  const [picks, setPicks] = createSignal(emptySelection<PullRequestReviewerCandidate>());
  const view = createMemo(() => reviewerView(held()));
  const failure = () => {
    const { Loaded, Error } = held();
    if (Loaded === null) return Error;
    return view().candidates.length === 0 ? view().searchError : null;
  };
  const close = () => {
    const { Loaded, Search } = held();
    // Loaded rows first: they were read last.
    const latest = [...(Loaded?.candidates ?? []), ...(Search?.Found?.candidates ?? [])];
    const changes = selectionChanges(
      picks(),
      (key, person) =>
        latest.find((entry) => personKey(entry) === key)?.isRequested ?? person.isRequested,
    );
    setPicks(emptySelection<PullRequestReviewerCandidate>());
    if (changes.add.length + changes.remove.length === 0) return;
    void dispatch(changeReviewers, panel().$Id, changes);
    void dispatch(forgetReviewers, candidates);
  };
  return (
    <CandidatePicker
      icon={UserPlus}
      label="Request a review"
      refusal={
        detail().viewerPermissions.requestReviewers
          ? null
          : "Asking someone to review needs write access on this repository"
      }
      query={held().Query}
      searchLabel="Search people with access"
      pending={(held().Loaded === null && held().Error === null) || view().searchPending}
      failure={
        failure() === null ? null : `The people with access could not be read. ${failure() ?? ""}`
      }
      candidates={view().candidates}
      none="Nobody else has access to this repository."
      noMatch="Nobody with access matches that."
      truncated={
        view().truncation === null ? null : TRUNCATED[view().truncation!](view().searchError)
      }
      keyOf={personKey}
      row={(person) => (
        <>
          <span class="flex min-w-0 flex-1 items-center gap-1.5">
            <ActorAvatar actor={person()} size="size-4" />
            <span class="truncate font-medium text-foreground">{actorLogin(person())}</span>
          </span>
          <Show when={person().kind === "team"}>
            <span class="shrink-0 text-muted-foreground">team</span>
          </Show>
          <Show when={isSelected(picks(), personKey(person()), person().isRequested)}>
            <Check role="img" aria-label="Already asked" class="size-3.5 shrink-0" />
          </Show>
        </>
      )}
      onOpen={() => void dispatch(loadReviewers, candidates)}
      onClose={close}
      onQuery={(query) => void dispatch(searchReviewers, candidates, query)}
      onPick={(person) =>
        setPicks((current) =>
          toggleSelection(current, personKey(person), person, person.isRequested),
        )
      }
    />
  );
}

export function LabelPicker() {
  const { panel, detail } = usePage();
  const dispatch = useDispatch();
  const candidates = useProvider(LabelCandidates, () =>
    untrack(() => getDefaultLabelCandidates(panel())),
  );
  const held = useEntity(candidates);
  const [picks, setPicks] = createSignal(emptySelection<PullRequestLabelCandidate>());
  const matching = createMemo(() =>
    matchingPullRequestLabels(held().Loaded?.candidates ?? [], held().Query),
  );
  const close = () => {
    const latest = held().Loaded?.candidates ?? [];
    const changes = selectionChanges(
      picks(),
      (name, label) => latest.find((entry) => entry.name === name)?.isApplied ?? label.isApplied,
    );
    setPicks(emptySelection<PullRequestLabelCandidate>());
    if (changes.add.length + changes.remove.length === 0) return;
    void dispatch(changeLabels, panel().$Id, changes);
    void dispatch(forgetLabels, candidates);
  };
  return (
    <CandidatePicker
      icon={Tag}
      label="Change labels"
      refusal={
        detail().viewerPermissions.labels === false
          ? "Changing labels needs triage access on this repository"
          : null
      }
      query={held().Query}
      searchLabel="Search labels"
      pending={held().Loaded === null && held().Error === null}
      failure={
        held().Loaded === null && held().Error !== null
          ? `The labels could not be read. ${held().Error}`
          : null
      }
      candidates={matching()}
      none="This repository has no labels."
      noMatch="No label matches that."
      truncated={
        held().Loaded?.truncated === true
          ? "This repository has more labels than are listed here. Apply the rest on the host."
          : null
      }
      keyOf={(label) => label.name}
      row={(label) => (
        <>
          <span
            aria-hidden="true"
            class="size-2 shrink-0 rounded-full bg-muted-foreground"
            style={{ "background-color": pullRequestLabelColor(label().color) || undefined }}
          />
          <span dir="auto" class="min-w-0 flex-1 truncate">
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
          <Show when={isSelected(picks(), label().name, label().isApplied)}>
            <Check role="img" aria-label="Applied" class="size-3.5 shrink-0" />
          </Show>
        </>
      )}
      onOpen={() => void dispatch(loadLabels, candidates)}
      onClose={close}
      onQuery={(query) => void dispatch(searchLabels, candidates, query)}
      onPick={(label) =>
        setPicks((current) => toggleSelection(current, label.name, label, label.isApplied))
      }
    />
  );
}
