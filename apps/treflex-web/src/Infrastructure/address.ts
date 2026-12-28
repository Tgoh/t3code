import { graphemePrefix } from "@t3tools/shared/graphemes";
import { promptLinkAppPath } from "@t3tools/shared/promptLinks";
import { defineEffect, type Effect, implementation, type ResourceImplementation } from "treflex";

import type { IIssueReference } from "./issues";
import type { IPullRequestReference } from "./pullRequests";

/** A page over the thread view; the thread stays in the address underneath it. */
export type IAddressView =
  | { Kind: "settings"; Page: string }
  | { Kind: "usage" }
  /** The Issues page, and the issue shown beside its list. */
  | { Kind: "issues"; Selected: IIssueReference | null }
  /** The Pull requests page, and the pull request shown beside its list. */
  | { Kind: "pulls"; Selected: IPullRequestReference | null }
  | {
      Kind: "workflows";
      /** Needs you, rather than All runs. */
      Queue: boolean;
      Run: string | null;
      /** The picked question's run shows in place of the question. */
      Detail: boolean;
      /** The environment a link named, which can be this one; null for this one. */
      Env: string | null;
      /** The run's agent thread shown in place of the run. */
      Pane: string | null;
      /** The key of the run's pull request shown in place of the run, when no thread is. */
      PullRequest: string | null;
      /** The key of the run's issue shown in place of the run, when nothing above is. */
      Issue: string | null;
      /** The files that define workflows, in place of the runs. */
      Definitions: boolean;
      /** The one of those files in the editor, which the server may not have yet. */
      File: string | null;
    };

export type IIssuesView = Extract<IAddressView, { Kind: "issues" }>;
export type IPullsView = Extract<IAddressView, { Kind: "pulls" }>;
export type IWorkflowsView = Extract<IAddressView, { Kind: "workflows" }>;

/** The Workflows page on all runs, or on what `more` says. */
export const workflowsView = (
  more: Partial<Omit<IWorkflowsView, "Kind">> = {},
): IWorkflowsView => ({
  Kind: "workflows",
  Queue: false,
  Run: null,
  Detail: false,
  Env: null,
  Pane: null,
  PullRequest: null,
  Issue: null,
  Definitions: false,
  File: null,
  ...more,
});

/** The workflow files, or one of them, keeping the run in `view` to go back to. */
export const definitionsView = (
  { Run, Env }: Pick<IWorkflowsView, "Run" | "Env">,
  file: string | null = null,
): IWorkflowsView => workflowsView({ Run, Env, Definitions: true, File: file });

/** What the address holds: the thread, or the unsent new thread and its project, and the page over it. */
export interface IAddress {
  Thread: string | null;
  NewThreadIn: string | null;
  /** The unsent new thread; an address saved before drafts had their own has only the project. */
  Draft?: string;
  /** A prompt or thread link the page was opened at, as `promptLinkAppPath` reads it. */
  Link?: string;
  View: IAddressView | null;
}

declare module "treflex" {
  interface ResourceTypeRegistry {
    addressHistory: { params: {}; message: { Address: IAddress } };
  }
}

interface IAddressEffect extends Effect {
  $Type: "address";
}

interface IWriteAddressEffect extends Effect {
  $Type: "writeAddress";
  Address: IAddress;
  Push: boolean;
  /** Marks a pushed entry as one that `stepBackEffect` closes by going back. */
  Step?: boolean;
}

interface IStepBackEffect extends Effect {
  $Type: "stepBack";
}

export const address = defineEffect<IAddressEffect, IAddress>("address", { settles: "sync" });

export const writeAddressEffect = defineEffect<IWriteAddressEffect, void>("writeAddress");

/** Goes back when this entry was pushed as a step, and says whether it did. */
export const stepBackEffect = defineEffect<IStepBackEffect, boolean>("stepBack");

const PARAM_MAX = 200;

// Follows sliceParam in apps/web/src/routes/_chat.workflows.tsx.
const shortParam = (value: string | null) => {
  const held = value === null ? "" : graphemePrefix(value, PARAM_MAX).trim();
  return held === "" ? null : held;
};

const ISSUE_KEYS = {
  ProjectId: "issueProject",
  Tracker: "tracker",
  Host: "issueHost",
  Scope: "scope",
  Key: "key",
} as const satisfies Record<keyof IIssueReference, string>;

function selectedIssue(params: URLSearchParams): IIssueReference | null {
  const held = Object.entries(ISSUE_KEYS).map(([field, key]) => [
    field,
    shortParam(params.get(key)),
  ]);
  return held.some(([, value]) => value === null)
    ? null
    : (Object.fromEntries(held) as IIssueReference);
}

function selectedPull(params: URLSearchParams): IPullRequestReference | null {
  const [project, host, repository] = ["project", "host", "repository"].map((key) =>
    shortParam(params.get(key)),
  );
  const number = Number(params.get("number"));
  return project && host && repository && Number.isSafeInteger(number) && number > 0
    ? { ProjectId: project, Host: host, Repository: repository, Number: number }
    : null;
}

const viewOf = (params: URLSearchParams): IAddressView | null => {
  const page = params.get("settings");
  if (page !== null) return { Kind: "settings", Page: page };
  if (params.has("usage")) return { Kind: "usage" };
  if (params.has("issues")) return { Kind: "issues", Selected: selectedIssue(params) };
  if (params.has("pulls")) return { Kind: "pulls", Selected: selectedPull(params) };
  if (!params.has("workflows")) return null;
  const queue = params.get("workflows") === "queue";
  const run = shortParam(params.get("run"));
  const env = shortParam(params.get("env"));
  // Kept whole: a cut name would open, and save over, a different file.
  const file = params.get("file")?.trim() ? params.get("file") : null;
  if (params.has("definitions") || file !== null)
    return definitionsView({ Run: run, Env: env }, file);
  const pane = run === null ? null : shortParam(params.get("pane"));
  const pullRequest = run === null || pane !== null ? null : shortParam(params.get("pr"));
  const covered = run === null || pane !== null || pullRequest !== null;
  return workflowsView({
    Queue: queue,
    Run: run,
    Detail: queue && params.get("detail") === "run",
    Env: env,
    Pane: pane,
    PullRequest: pullRequest,
    Issue: covered ? null : shortParam(params.get("issue")),
  });
};

const readAddress = (): IAddress => {
  const link = promptLinkAppPath(location.href, location.origin);
  // Its parameters are its own: `pr` there isn't a page's.
  if (link !== null) return { Thread: null, NewThreadIn: null, Link: link, View: null };
  const params = new URL(location.href).searchParams;
  const newDraft = params.get("draft");
  return {
    Thread: params.get("thread"),
    NewThreadIn: params.get("new"),
    ...(newDraft === null ? {} : { Draft: newDraft }),
    View: viewOf(params),
  };
};

const VIEW_KEYS = [
  "settings",
  "usage",
  "issues",
  ...Object.values(ISSUE_KEYS),
  "pulls",
  "project",
  "host",
  "repository",
  "number",
  "workflows",
  "run",
  "detail",
  "env",
  "pane",
  "pr",
  "issue",
  "definitions",
  "file",
];

function writeView(params: URLSearchParams, view: IAddressView) {
  if (view.Kind === "settings") params.set("settings", view.Page);
  else if (view.Kind === "usage") params.set("usage", "");
  else if (view.Kind === "issues") {
    params.set("issues", "");
    if (view.Selected === null) return;
    for (const [field, key] of Object.entries(ISSUE_KEYS))
      params.set(key, view.Selected[field as keyof IIssueReference]);
  } else if (view.Kind === "pulls") {
    params.set("pulls", "");
    if (view.Selected === null) return;
    params.set("project", view.Selected.ProjectId);
    params.set("host", view.Selected.Host);
    params.set("repository", view.Selected.Repository);
    params.set("number", String(view.Selected.Number));
  } else {
    params.set("workflows", view.Queue ? "queue" : "");
    if (view.Run !== null) params.set("run", view.Run);
    if (view.Detail) params.set("detail", "run");
    if (view.Env !== null) params.set("env", view.Env);
    if (view.Pane !== null) params.set("pane", view.Pane);
    if (view.PullRequest !== null) params.set("pr", view.PullRequest);
    if (view.Issue !== null) params.set("issue", view.Issue);
    if (view.Definitions) params.set("definitions", "");
    if (view.File !== null) params.set("file", view.File);
  }
}

/** The address of a page on its own, for a link that can open in another tab. */
export function viewHref(view: IAddressView): string {
  const params = new URLSearchParams();
  writeView(params, view);
  return `/?${params}`;
}

export const addressImpl = implementation(address, readAddress);

export const writeAddressImpl = implementation(writeAddressEffect, ({ Address, Push, Step }) => {
  const url = new URL(location.href);
  if (promptLinkAppPath(url.href, url.origin) !== null) {
    url.pathname = "/";
    url.search = "";
  }
  for (const key of ["thread", "new", "draft", ...VIEW_KEYS]) url.searchParams.delete(key);
  if (Address.Thread !== null) url.searchParams.set("thread", Address.Thread);
  if (Address.NewThreadIn !== null) url.searchParams.set("new", Address.NewThreadIn);
  if (Address.Draft !== undefined) url.searchParams.set("draft", Address.Draft);
  if (Address.View !== null) writeView(url.searchParams, Address.View);
  if (url.href === location.href) return;
  if (Push) history.pushState(Step === true ? STEP : null, "", url);
  else history.replaceState(history.state, "", url);
});

const STEP = "treflex-step";

export const stepBackImpl = implementation(stepBackEffect, () => {
  if (history.state !== STEP) return false;
  history.back();
  return true;
});

/** Reports the address the back and forward buttons move to. */
export const addressHistory: ResourceImplementation<"addressHistory"> = (_params, r) => {
  const onPop = () => void r.emit({ Address: readAddress() });
  window.addEventListener("popstate", onPop);
  r.signal.addEventListener("abort", () => window.removeEventListener("popstate", onPop));
};
