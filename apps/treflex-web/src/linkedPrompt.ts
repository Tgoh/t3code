// Follows NewThreadLinkView.tsx, ThreadLinkPrompt.tsx and linkedPrompt.ts in
// apps/web/src/components/promptLinks.
import {
  getAddProjectInitialQuery,
  getCloneDestinationPath,
  getCloneDirectoryPath,
} from "@t3tools/client-runtime/operations/projects";
import {
  findPromptLinkProjects,
  findPromptLinkPullRequestThread,
  parseNewThreadLink,
  resolvePromptLinkModelSelection,
} from "@t3tools/client-runtime/prompt-links";
import {
  type LinkedPrompt,
  type NewThreadLink,
  parseThreadLinkPrompt,
  promptLinkRepositoryName,
} from "@t3tools/shared/promptLinks";
import {
  action,
  type ActionGenerator,
  answer,
  askKind,
  attempt,
  open,
  type OpenGenerator,
  select,
} from "treflex";

import {
  cloneProject,
  freshDraft,
  type IEnvironment,
  openThreadLink,
  selectThread,
  sessionOf,
} from "./Environment";
import { fillHome } from "./homeDraft";
import { scratchProjectEffect } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { toast, toastFailure } from "./Infrastructure/toasts";
import type { IWireProject } from "./Infrastructure/wire";
import { isScratch } from "./moveThread";
import { orderProjects } from "./projectOrder";
import { checkOutInThread } from "./PullRequestThreads";
import { shellSynchronized } from "./Shell";
import { removeAttachment, setDraft, setReplyTo, storeDraft } from "./ThreadSession";

/** What an opened link needs the person to answer before it goes on. */
export type ILinkQuestion =
  | { Kind: "clone"; Repository: string; Link: NewThreadLink; Problem: string | null }
  | { Kind: "checkout"; Name: string; ProjectId: string; Url: string; Prompt: string | null }
  | { Kind: "replace"; ThreadId: string; Text: string; Notes: string[] };

const NOT_OPENED = "Could not open the link";

const AwaitServer = askKind<{}, boolean>("PromptLink/Server");

function* serverKnown(draft: IEnvironment): ActionGenerator<boolean> {
  return draft.Replica.Config !== null && (yield* select(shellSynchronized, draft.Replica.Shell));
}

/** Lets links opened before the threads, projects and providers arrived go on. */
export function* releaseLinks(draft: IEnvironment): ActionGenerator {
  if (!(yield* serverKnown(draft))) return;
  for (const { id } of yield* AwaitServer.pending(draft)) yield* answer(id, true);
}

function* warnOfHidden({ hiddenCharacters }: LinkedPrompt): ActionGenerator {
  if (hiddenCharacters === 0) return;
  const removed = `${hiddenCharacters} hidden ${hiddenCharacters === 1 ? "character" : "characters"}`;
  yield* toast({
    Kind: "warning",
    Title: "This prompt had hidden characters, it may be malicious",
    Description: `T3 Code removed ${removed}. Read the prompt before you send it.`,
    Sticky: true,
  });
}

function* writePrompt(
  draft: IEnvironment,
  threadId: string,
  text: string,
  notes: readonly string[],
): ActionGenerator {
  yield* setDraft(yield* sessionOf(draft, threadId), text);
  yield* toast({
    Kind: "info",
    Title: "Prompt added from a link",
    Description: ["Read it before you send.", ...notes].join(" "),
  });
}

function* placePrompt(
  draft: IEnvironment,
  threadId: string,
  prompt: LinkedPrompt,
  notes: string[] = [],
): ActionGenerator {
  yield* warnOfHidden(prompt);
  const session = yield* sessionOf(draft, threadId);
  const { text } = prompt;
  const free =
    (session.Draft.trim() === "" || session.Draft === text) &&
    session.Attachments.length === 0 &&
    session.ReplyTo === undefined;
  if (free) yield* writePrompt(draft, threadId, text, notes);
  else draft.Local.LinkQuestion = { Kind: "replace", ThreadId: threadId, Text: text, Notes: notes };
}

function* openDraft(
  draft: IEnvironment,
  projectId: string,
  link: NewThreadLink,
  extra: string | null = null,
): ActionGenerator {
  const threadId = yield* freshDraft(draft, projectId);
  yield* selectThread(draft, threadId);
  const notes: string[] = [];
  if (link.kind === "new" && link.provider !== null) {
    const { provider, model } = link;
    const found = resolvePromptLinkModelSelection(
      (draft.Replica.Config?.providers ?? []) as Parameters<
        typeof resolvePromptLinkModelSelection
      >[0],
      { provider, model },
    );
    if (found !== null) {
      const session = yield* sessionOf(draft, threadId);
      session.ModelSelection = JSON.parse(JSON.stringify(found.selection));
      yield* storeDraft(session);
    }
    if (found === null)
      notes.push(
        `The link asked for ${provider}, which is not set up here, so your default model is used.`,
      );
    else if (!found.exact)
      notes.push(
        `The link asked for ${model}, which ${provider} does not offer here, so its default model is used.`,
      );
  }
  const text = [link.prompt?.text, extra].filter(Boolean).join("\n\n");
  if (text === "") return;
  yield* placePrompt(
    draft,
    threadId,
    { text, hiddenCharacters: link.prompt?.hiddenCharacters ?? 0 },
    notes,
  );
}

function* openWithoutProject(draft: IEnvironment, link: NewThreadLink): OpenGenerator {
  if (draft.Replica.Config?.scratchWorkspaceRoot == null) {
    yield* toast({
      Kind: "error",
      Title: NOT_OPENED,
      Description: "This machine can't start a thread without a project right now.",
    });
    return;
  }
  const [failure, projectId] = yield* attempt(
    open(scratchProjectEffect({ EnvironmentId: draft.EnvironmentId })),
    ServerError,
  );
  if (failure) yield* toastFailure("Could not start without a project", failure);
  else
    yield* openDraft(
      draft,
      projectId,
      link,
      link.kind === "pull-request" ? link.pullRequest.url : null,
    );
}

function repositoryProject(
  draft: IEnvironment,
  repository: Parameters<typeof findPromptLinkProjects>[1],
): IWireProject | undefined {
  const { Projects, Threads } = draft.Replica.Shell;
  const recent = orderProjects(
    Object.values(Projects).filter((project) => !isScratch(draft.Replica.Config, project)),
    "updated_at",
    [],
    Object.values(Threads),
  );
  return findPromptLinkProjects(recent as never[], repository)[0] as IWireProject | undefined;
}

function* openNewThreadLink(draft: IEnvironment, link: NewThreadLink): OpenGenerator {
  if (link.kind === "pull-request") {
    const linked = findPromptLinkPullRequestThread(
      Object.values(draft.Replica.Shell.Threads) as never[],
      link.pullRequest,
    ) as { id: string } | undefined;
    if (linked !== undefined) {
      const threadId = linked.id;
      yield* selectThread(draft, threadId);
      if (link.prompt !== null) yield* placePrompt(draft, threadId, link.prompt);
      return;
    }
  }
  const repository = link.kind === "new" ? link.repository : link.pullRequest.repository;
  if (repository === null) {
    yield* openWithoutProject(draft, link);
    return;
  }
  const project = repositoryProject(draft, repository);
  const name = promptLinkRepositoryName(repository);
  if (project === undefined)
    draft.Local.LinkQuestion = { Kind: "clone", Repository: name, Link: link, Problem: null };
  else if (link.kind === "new") yield* openDraft(draft, project.id, link);
  else {
    if (link.prompt !== null) yield* warnOfHidden(link.prompt);
    draft.Local.LinkQuestion = {
      Kind: "checkout",
      Name: `${name}#${link.pullRequest.number}`,
      ProjectId: project.id,
      Url: link.pullRequest.url,
      Prompt: link.prompt?.text ?? null,
    };
  }
}

function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function* openThreadPrompt(draft: IEnvironment, url: URL): ActionGenerator {
  const [environmentId = "", threadId = ""] = url.pathname.slice(1).split("/").map(decoded);
  if (environmentId !== draft.EnvironmentId) {
    yield* toast({
      Kind: "error",
      Title: NOT_OPENED,
      Description: "Its thread is on another machine.",
    });
    return;
  }
  yield* openThreadLink(draft, threadId);
  const prompt = parseThreadLinkPrompt(url.search);
  if (!prompt.ok)
    yield* toast({
      Kind: "error",
      Title: "Could not open the linked prompt",
      Description: prompt.error,
    });
  else if (prompt.value !== null) yield* placePrompt(draft, threadId, prompt.value);
}

/** Opens what `promptLinkAppPath` read from a link: a new thread's prompt, or a thread and maybe one. */
export const openPromptLink = action(function* openPromptLink(
  draft: IEnvironment,
  path: string,
): OpenGenerator {
  if (!(yield* serverKnown(draft))) yield* AwaitServer.ask(draft, {});
  yield* followLink(draft, new URL(path, "https://app.invalid"));
  yield* fillHome(draft);
});

function* followLink(draft: IEnvironment, url: URL): OpenGenerator {
  if (url.pathname !== "/new") {
    yield* openThreadPrompt(draft, url);
    return;
  }
  const link = parseNewThreadLink(url.search);
  if (link.ok) yield* openNewThreadLink(draft, link.value);
  else yield* toast({ Kind: "error", Title: NOT_OPENED, Description: link.error });
}

export const dropLinkQuestion = action(function* dropLinkQuestion(
  draft: IEnvironment,
): ActionGenerator {
  draft.Local.LinkQuestion = null;
});

/** Starts the thread of a link whose repository isn't here in the folder for threads with no project. */
export const startLinkWithoutProject = action(function* startLinkWithoutProject(
  draft: IEnvironment,
): OpenGenerator {
  const question = draft.Local.LinkQuestion;
  if (question?.Kind !== "clone") return;
  const link: NewThreadLink = JSON.parse(JSON.stringify(question.Link));
  draft.Local.LinkQuestion = null;
  yield* openWithoutProject(draft, link);
});

function* cloneForLink(draft: IEnvironment, link: NewThreadLink, name: string): OpenGenerator {
  const repository = link.kind === "new" ? link.repository! : link.pullRequest.repository;
  const { newProjectsRoot, settings } = draft.Replica.Config ?? {};
  if (newProjectsRoot == null || settings === undefined) {
    yield* toast({
      Kind: "error",
      Title: NOT_OPENED,
      Description:
        "This machine cannot clone from a link. Update T3 Code on it, or clone the repository from the command palette.",
    });
    return;
  }
  const destination = getCloneDestinationPath(
    settings.ghqCloneLayout
      ? getAddProjectInitialQuery(settings.addProjectBaseDirectory)
      : newProjectsRoot,
    getCloneDirectoryPath(repository.url, settings.ghqCloneLayout === true),
  );
  const before = draft.Local.SelectedThreadId;
  const refusal = yield* open(cloneProject(draft, repository.url, destination));
  if (refusal === undefined) return;
  if (refusal !== null) {
    draft.Local.LinkQuestion = { Kind: "clone", Repository: name, Link: link, Problem: refusal };
    return;
  }
  if (link.kind === "pull-request") {
    yield* toast({
      Kind: "info",
      Title: `Cloning ${name}`,
      Description: "Open this link again when the clone finishes.",
    });
    return;
  }
  const opened = draft.Local.SelectedThreadId;
  const projectId = draft.Local.ThreadSessions[opened ?? ""]?.NewThreadProjectId ?? null;
  if (opened !== before && projectId !== null) yield* openDraft(draft, projectId, link);
}

function* replaceDraft(
  draft: IEnvironment,
  threadId: string,
  text: string,
  notes: readonly string[],
): ActionGenerator {
  const session = yield* sessionOf(draft, threadId);
  for (const id of session.Attachments.map((file) => file.Id)) yield* removeAttachment(session, id);
  yield* setReplyTo(session, null);
  yield* writePrompt(draft, threadId, text, notes);
}

/** Does what the open link asked about. */
export const acceptLinkQuestion = action(function* acceptLinkQuestion(
  draft: IEnvironment,
): OpenGenerator {
  if (draft.Local.LinkQuestion === null) return;
  const question: ILinkQuestion = JSON.parse(JSON.stringify(draft.Local.LinkQuestion));
  draft.Local.LinkQuestion = null;
  if (question.Kind === "clone") yield* cloneForLink(draft, question.Link, question.Repository);
  else if (question.Kind === "replace")
    yield* replaceDraft(draft, question.ThreadId, question.Text, question.Notes);
  else
    yield* checkOutInThread(
      draft,
      { url: question.Url, projectId: question.ProjectId },
      "worktree",
      question.Prompt === null ? null : { Prompt: question.Prompt, Records: [] },
    );
});
