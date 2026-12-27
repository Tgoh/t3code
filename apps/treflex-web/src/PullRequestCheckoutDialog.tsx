// Follows apps/web/src/components/PullRequestThreadDialog.tsx.
import { parsePullRequestReference } from "@t3tools/client-runtime/pull-request-link-input";
import type { VcsStatusResult } from "@t3tools/contracts";
import { textDirection } from "@t3tools/shared/textDirection";
import { createSignal, onSettled, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import type { IEnvMode } from "./draftWorkspace";
import { checkoutPullRequest } from "./newThreadWorkspace";
import PullRequestLookup, {
  getDefaultPullRequestLookup,
  pullRequestHost,
  resolvePullRequest,
} from "./PullRequestCheckout";
import { SourceControlIcon } from "./sourceControlIcon";
import ThreadSession from "./ThreadSession";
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
import { Input } from "./ui/Input";
import { Spinner } from "./ui/Spinner";

const STATE_TONE = {
  open: "text-emerald-600 dark:text-emerald-300/90",
  closed: "text-zinc-500 dark:text-zinc-400/80",
  merged: "text-violet-600 dark:text-violet-300/90",
};

export function PullRequestCheckoutDialog(props: {
  folder: { EnvironmentId: string; Cwd: string };
  provider: VcsStatusResult["sourceControlProvider"];
  reference: string;
  onClose: () => void;
}) {
  const lookup = useProvider(PullRequestLookup, () => getDefaultPullRequestLookup(props.folder));
  const lookupState = useEntity(lookup);
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const dispatch = useDispatch();
  const resolving = useInFlight(resolvePullRequest, () => lookupState());
  const checkingOut = useInFlight(checkoutPullRequest, () => sessionState());

  const [text, setText] = createSignal(props.reference);
  const [edited, setEdited] = createSignal(false);
  const [mode, setMode] = createSignal<IEnvMode | null>(null);
  const [failure, setFailure] = createSignal<string | null>(null);

  const look = (typed: string, typing: boolean) =>
    void dispatch(resolvePullRequest, lookup, parsePullRequestReference(typed), typing);
  onSettled(() => look(props.reference, false));

  const reference = () => parsePullRequestReference(text());
  const host = () => pullRequestHost(props.provider, reference());
  const ready = () => lookupState().PullRequest !== null && !checkingOut();
  const error = () => {
    if (edited() && text().trim() === "")
      return `Paste a ${host().Term} URL, checkout command, or enter 123 / #123.`;
    if (edited() && reference() === null)
      return `Use a ${host().Term} URL, checkout command, 123, or #123.`;
    return failure() ?? lookupState().Error;
  };

  const checkOut = async (into: IEnvMode) => {
    const target = reference();
    if (target === null) return void setEdited(true);
    if (!ready()) return;
    setFailure(null);
    setMode(into);
    const failed = await dispatch(checkoutPullRequest, session, target, into, host().Term);
    if (failed == null) props.onClose();
    else if (reference() === target)
      setFailure(failed || `Failed to prepare ${host().Term} thread.`);
  };

  return (
    <Dialog
      onClose={() => {
        if (!checkingOut()) props.onClose();
      }}
    >
      <DialogPopup size="xl" initialFocus={focusInput}>
        <DialogHeader>
          <DialogTitle class="flex items-center">
            <SourceControlIcon kind={host().Kind} class="me-2 size-4" />
            Checkout {host().Term}
          </DialogTitle>
          <DialogDescription>
            Resolve a {host().Provider} {host().Term}, then create the draft thread in the main repo
            or in a dedicated worktree.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <label class="grid gap-1.5">
            <span class="text-xs font-medium text-foreground capitalize">{host().Term}</span>
            <Input
              placeholder={`${host().Short} URL, checkout command, or #42`}
              value={text()}
              onInput={(event) => {
                const typed = event.currentTarget.value;
                setEdited(true);
                setFailure(null);
                setText(typed);
                look(typed, true);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
                event.preventDefault();
                void checkOut("worktree");
              }}
            />
          </label>
          <Show when={lookupState().PullRequest}>
            {(found) => (
              <div class="rounded-xl border border-border/70 bg-muted/24 p-3">
                <div class="flex items-start justify-between gap-3">
                  <div class="min-w-0">
                    <p class="truncate font-medium text-sm" dir={textDirection(found().Title)}>
                      {found().Title}
                    </p>
                    <p class="truncate text-muted-foreground text-xs">
                      #{found().Number} · {found().HeadBranch} to {found().BaseBranch}
                    </p>
                  </div>
                  <span class={`shrink-0 text-xs capitalize ${STATE_TONE[found().State]}`}>
                    {found().State}
                  </span>
                </div>
              </div>
            )}
          </Show>
          <Show when={resolving()}>
            <div class="flex items-center gap-2 text-muted-foreground text-xs">
              <Spinner size="sm" />
              Resolving {host().Term}...
            </div>
          </Show>
          <Show when={error()}>
            {(message) => <p class="text-destructive text-xs">{message()}</p>}
          </Show>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" size="sm" disabled={checkingOut()} onClick={props.onClose}>
            Cancel
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!ready()}
            onClick={() => void checkOut("local")}
          >
            {checkingOut() && mode() === "local" ? "Preparing local..." : "Local"}
          </Button>
          <Button size="sm" disabled={!ready()} onClick={() => void checkOut("worktree")}>
            {checkingOut() && mode() === "worktree" ? "Preparing worktree..." : "Worktree"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
