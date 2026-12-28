// Follows apps/web/src/components/issue/issuePresentation.tsx.
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { IssueState } from "@t3tools/contracts";
import { Dynamic } from "@solidjs/web";
import { Show } from "solid-js";

import { CircleCheck, CircleDot, CircleSlash, Ticket } from "./icons";
import { lookTone } from "./pullRequestLook";
import { SourceControlIcon } from "./sourceControlIcon";
import { TrackerIcon } from "./trackerIcon";

const STANDALONE: Partial<Record<string, string>> = { linear: "Linear", jira: "Jira" };

/** A git host's tracker is called what the host is. */
export const trackerName = (tracker: string): string =>
  sourceControlClients.find(tracker)?.label ?? STANDALONE[tracker] ?? tracker;

export function IssueTrackerIcon(props: { tracker: string; class: string }) {
  return (
    <Show
      when={sourceControlClients.find(props.tracker) === undefined}
      fallback={<SourceControlIcon kind={props.tracker} class={props.class} />}
    >
      <Show
        when={STANDALONE[props.tracker] !== undefined}
        fallback={<Ticket aria-hidden="true" class={props.class} />}
      >
        <TrackerIcon kind={props.tracker} class={props.class} />
      </Show>
    </Show>
  );
}

/** Null is an issue whose state hasn't been read. */
export function issueStateLook(state: IssueState | null) {
  if (state === null) return { Tone: "text-muted-foreground", Icon: CircleDot };
  if (state.category === "open") return { Tone: lookTone("open"), Icon: CircleDot };
  return state.closeReason !== undefined && state.closeReason !== "completed"
    ? { Tone: lookTone("draft"), Icon: CircleSlash }
    : { Tone: lookTone("merged"), Icon: CircleCheck };
}

export function IssueStateIcon(props: { state: IssueState | null; class?: string }) {
  return (
    <span
      class={`inline-flex shrink-0 ${issueStateLook(props.state).Tone}`}
      role={props.state === null ? undefined : "img"}
      aria-label={props.state?.name}
      aria-hidden={props.state === null ? "true" : undefined}
    >
      <Dynamic
        component={issueStateLook(props.state).Icon}
        aria-hidden="true"
        class={props.class ?? "size-4"}
      />
    </span>
  );
}
