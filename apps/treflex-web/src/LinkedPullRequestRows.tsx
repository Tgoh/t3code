// Follows apps/web/src/components/chat/ThreadDetailsPrRows.tsx and the row ThreadDetailsPrRow shows
// without the host's own details, in ThreadDetailsPrRow.tsx beside it.
import type { ThreadPullRequestLink, VcsStatusResult } from "@t3tools/contracts";
import { createMemo, For, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import Environment, { threadCommand } from "./Environment";
import { ChevronDown, ChevronUp, Eye, EyeOff } from "./icons";
import {
  detailsPullRequests,
  linkOf,
  threadPullRequests,
  togglePullRequests,
} from "./LinkedPullRequests";
import { isOpenLink, WATCHING_TIP } from "./LinkedPullRequestsPanel";
import { useOpenPullRequestLink } from "./pullRequestLinks";
import {
  changeRequestTerms,
  type IPullRequestLook,
  lookLabel,
  PullRequestIcon,
  pullRequestLook,
} from "./pullRequestLook";
import { ICON_ACTION, LABEL, ROW } from "./threadDetailsStyles";
import ThreadSession from "./ThreadSession";

function PullRequestRow(props: {
  url: string;
  number: number;
  title: string | null;
  look: IPullRequestLook;
  term: string;
}) {
  const state = () => lookLabel(props.look);
  const suffix = () => (props.title === null ? "" : `: ${props.title}`);
  const openLink = useOpenPullRequestLink();
  return (
    <a
      class={ROW}
      href={props.url}
      target="_blank"
      rel="noopener"
      onClick={(event) => openLink(event, props.url)}
      aria-label={`${props.term} #${props.number}, ${state().toLowerCase()}${suffix()}`}
      data-tip={`${props.term} #${props.number} - ${state()}${suffix()}`}
    >
      <PullRequestIcon look={props.look} class="size-4" />
      <span class={LABEL}>
        #{props.number}
        {suffix()}
      </span>
    </a>
  );
}

function LinkedRow(props: { link: ThreadPullRequestLink }) {
  const environment = useProvider(Environment);
  const sessionState = useEntity(useProvider(ThreadSession));
  const dispatch = useDispatch();
  const stopWatching = () =>
    void dispatch(threadCommand, environment, sessionState().ThreadId, {
      Kind: "watchPullRequest",
      Host: props.link.host,
      Repository: props.link.repository,
      Number: props.link.number,
      Watching: false,
    });
  return (
    <div class="flex min-w-0 items-center">
      <PullRequestRow
        url={props.link.url}
        number={props.link.number}
        title={props.link.snapshot?.title.trim() || null}
        look={pullRequestLook(props.link.snapshot)}
        term={changeRequestTerms(props.link.url).shortLabel}
      />
      <Show when={props.link.watch !== undefined && isOpenLink(props.link)}>
        <button
          type="button"
          class={`group/watch mr-1 ${ICON_ACTION}`}
          aria-label={`Stop watching #${props.link.number}`}
          data-tip={`${WATCHING_TIP}. Click to stop.`}
          onClick={stopWatching}
        >
          <Eye class="group-hover/watch:hidden" />
          <EyeOff class="hidden group-hover/watch:block" />
        </button>
      </Show>
    </div>
  );
}

/** The thread's current pull request with its others folded below, or else its branch's own. */
export function LinkedPullRequestRows(props: { branch: VcsStatusResult["pr"] | null }) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const links = useSelect(threadPullRequests, session);
  const dispatch = useDispatch();
  const listed = createMemo(() => detailsPullRequests(links()));
  const unfolded = () => sessionState().PullRequestsUnfolded === true;
  return (
    <Show
      when={listed().Current}
      fallback={
        <Show when={props.branch}>
          {(pr) => (
            <PullRequestRow
              url={pr().url}
              number={pr().number}
              title={pr().title}
              look={pullRequestLook(pr())}
              term={changeRequestTerms(pr().url).shortLabel}
            />
          )}
        </Show>
      }
    >
      {(current) => (
        <>
          <LinkedRow link={current()} />
          <Show when={listed().Rest.length > 0}>
            <button
              type="button"
              class={ROW}
              aria-expanded={unfolded() ? "true" : "false"}
              onClick={() => void dispatch(togglePullRequests, session)}
            >
              <Show when={unfolded()} fallback={<ChevronDown aria-hidden="true" />}>
                <ChevronUp aria-hidden="true" />
              </Show>
              <span class="text-muted-foreground">
                {unfolded() ? "Show less" : `Show ${listed().Rest.length} more`}
              </span>
            </button>
            <Show when={unfolded()}>
              <For each={listed().Rest} keyed={linkOf}>
                {(link) => <LinkedRow link={link()} />}
              </For>
            </Show>
          </Show>
        </>
      )}
    </Show>
  );
}
