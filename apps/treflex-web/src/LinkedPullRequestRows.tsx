// Follows the row ThreadDetailsPrRow shows without the host's own details, in
// apps/web/src/components/chat/ThreadDetailsPrRow.tsx.
import type { VcsStatusResult } from "@t3tools/contracts";

import { useOpenPullRequestLink } from "./pullRequestLinks";
import { changeRequestTerms, lookLabel, PullRequestIcon, pullRequestLook } from "./pullRequestLook";
import { LABEL, ROW } from "./threadDetailsStyles";

/** The branch's own pull request. */
export function BranchPullRequestRow(props: { pr: NonNullable<VcsStatusResult["pr"]> }) {
  const term = () => changeRequestTerms(props.pr.url).shortLabel;
  const state = () => lookLabel(pullRequestLook(props.pr));
  const openLink = useOpenPullRequestLink();
  return (
    <a
      class={ROW}
      href={props.pr.url}
      target="_blank"
      rel="noopener"
      onClick={(event) => openLink(event, props.pr.url)}
      aria-label={`${term()} #${props.pr.number}, ${state().toLowerCase()}: ${props.pr.title}`}
      data-tip={`${term()} #${props.pr.number} - ${state()}: ${props.pr.title}`}
    >
      <PullRequestIcon look={pullRequestLook(props.pr)} class="size-4" />
      <span class={LABEL}>
        #{props.pr.number}: {props.pr.title}
      </span>
    </a>
  );
}
