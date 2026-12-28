// Follows apps/web/src/components/pullRequest/LinkPullRequestDialog.tsx.
import {
  pullRequestLinkProject,
  resolveLinkPullRequestInput,
} from "@t3tools/client-runtime/pull-request-link-input";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { RepositoryIdentity } from "@t3tools/contracts";
import { textDirection } from "@t3tools/shared/textDirection";
import { createMemo, createSignal, onSettled, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import { Link2 } from "./icons";
import LinkPreview, {
  getDefaultLinkPreview,
  previewLink,
  previewReference,
} from "./LinkedPullRequests";
import { linkPullRequest } from "./newThreadWorkspace";
import { lookLabel, PullRequestIcon, pullRequestLook } from "./pullRequestLook";
import { LINK_PULL_REQUEST_EVENT } from "./shortcuts";
import ThreadSession, { projectId } from "./ThreadSession";
import { Button } from "./ui/Button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  focusInput,
} from "./ui/Dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/InputGroup";
import { MiddleTruncate } from "./ui/MiddleTruncate";
import { Presence } from "./ui/Presence";

const HINT = "Paste a pull request URL or enter 123 / #123.";

const resolveText = (reference: string, identity: RepositoryIdentity | null) =>
  resolveLinkPullRequestInput({
    reference,
    project: pullRequestLinkProject(identity),
    hasProject: ({ url }) => sourceControlClients.parseChangeRequestUrl(url) !== null,
  });

function LinkPullRequestDialog(props: { onClose: () => void }) {
  const environmentState = useEntity(useProvider(Environment));
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const threadProjectId = useSelect(projectId, session);
  const preview = useProvider(LinkPreview, () =>
    getDefaultLinkPreview(environmentState().EnvironmentId),
  );
  const previewState = useEntity(preview);
  const linking = useInFlight(linkPullRequest, () => sessionState());
  const dispatch = useDispatch();
  const [text, setText] = createSignal("");
  const [edited, setEdited] = createSignal(false);
  const [failure, setFailure] = createSignal<string | null>(null);

  const projects = () => environmentState().Replica.Shell.Projects;
  const resolve = (typed: string) =>
    resolveText(
      typed,
      (projects()[threadProjectId() ?? ""]?.repositoryIdentity ??
        null) as RepositoryIdentity | null,
    );
  const resolved = createMemo(() => resolve(text()));
  const link = () => {
    const held = resolved();
    return held !== null && "link" in held ? held.link : null;
  };
  const found = () => (previewState().Url === link()?.url ? previewState().PullRequest : null);
  const error = () => {
    const held = resolved();
    if (!edited()) return null;
    if (text().trim() === "") return HINT;
    if (held === null) return "Use a pull request URL, 123, or #123.";
    return "error" in held ? held.error : failure();
  };

  const type = (typed: string) => {
    setEdited(true);
    setFailure(null);
    setText(typed);
    const held = resolve(typed);
    const url = held !== null && "link" in held ? held.link.url : null;
    const { EnvironmentId } = environmentState();
    const reference =
      url === null ? null : previewReference(EnvironmentId, projects(), threadProjectId(), url);
    void dispatch(previewLink, preview, url, reference);
  };
  const submit = async () => {
    setEdited(true);
    const target = link();
    if (target === null || linking()) return;
    setFailure(null);
    const refused = await dispatch(linkPullRequest, session, target.url);
    if (refused === null) props.onClose();
    else setFailure(refused || "Could not link the pull request.");
  };

  const identity = () => (
    <p class="flex min-w-0 items-baseline gap-1 text-muted-foreground text-xs">
      <MiddleTruncate value={`${link()?.host}/${link()?.repository}`} />
      <span class="shrink-0 tabular-nums">#{link()?.number}</span>
    </p>
  );

  return (
    <Dialog
      onClose={() => {
        if (!linking()) props.onClose();
      }}
    >
      <DialogPopup size="md" initialFocus={focusInput}>
        <DialogHeader>
          <DialogTitle>Link pull request</DialogTitle>
          <DialogDescription>{HINT}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <InputGroup>
            <InputGroupAddon>
              <Link2 aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              font="mono"
              aria-label="Pull request"
              placeholder="Pull request URL or #42"
              value={text()}
              readonly={linking()}
              onInput={(event) => type(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.repeat) return;
                if (event.isComposing || event.keyCode === 229) return;
                event.preventDefault();
                void submit();
              }}
            />
          </InputGroup>
          <Show when={link() !== null}>
            <Show when={found()} fallback={identity()}>
              {(held) => (
                <div class="flex min-w-0 items-center gap-2.5 rounded-lg border px-3 py-2.5">
                  <PullRequestIcon look={pullRequestLook(held())} class="size-4" />
                  <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                    <p class="truncate text-foreground text-sm" dir={textDirection(held().title)}>
                      {held().title}
                    </p>
                    {identity()}
                    <p class="truncate text-muted-foreground text-xs">
                      {held().author?.login ?? "ghost"} wants to merge into {held().baseBranch}
                    </p>
                  </div>
                  <span class="shrink-0 text-muted-foreground text-xs">
                    {lookLabel(pullRequestLook(held()))}
                  </span>
                </div>
              )}
            </Show>
          </Show>
          <Show when={error()}>
            {(message) => <p class="text-destructive text-xs">{message()}</p>}
          </Show>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" size="sm" disabled={linking()} onClick={() => props.onClose()}>
            Cancel
          </Button>
          <Button size="sm" disabled={linking() || link() === null} onClick={() => void submit()}>
            {linking() ? "Linking..." : "Link"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export const openLinkDialog = () => window.dispatchEvent(new CustomEvent(LINK_PULL_REQUEST_EVENT));

/** Holds the dialog for the thread on screen, so it outlives the command palette that opens it. */
export function LinkPullRequestDialogHost() {
  const [open, setOpen] = createSignal(false);
  onSettled(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(LINK_PULL_REQUEST_EVENT, onOpen);
    return () => window.removeEventListener(LINK_PULL_REQUEST_EVENT, onOpen);
  });
  return (
    <Presence when={open()}>
      {() => <LinkPullRequestDialog onClose={() => setOpen(false)} />}
    </Presence>
  );
}
