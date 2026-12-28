// Follows apps/web/src/components/chat/McpSignInDialog.tsx.
import { createSignal, createUniqueId, onCleanup, Show } from "solid-js";
import { useDispatch, useProvider } from "treflex-solid";

import { copyText } from "./clipboard";
import { Check, Copy, ExternalLink } from "./icons";
import type { IAnswer } from "./Infrastructure/serverError";
import ToolsPage, { completeSignIn } from "./ToolsPage";
import { Button, buttonVariants } from "./ui/Button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/Dialog";
import { Input } from "./ui/Input";

export interface IMcpSignIn {
  Server: string;
  ProjectId: string | null;
  /** Asks the server for its sign-in page. */
  Start: () => Promise<IAnswer<string> | null | undefined>;
  Started: Promise<IAnswer<string> | null | undefined>;
}

/**
 * The paste-back sign-in: the user approves in a browser, then pastes the address it lands on,
 * which is often a localhost page on another machine.
 */
export function McpSignInDialog(props: { signIn: IMcpSignIn; onClose: () => void }) {
  const page = useProvider(ToolsPage);
  const dispatch = useDispatch();
  const formId = createUniqueId();
  const signIn = props.signIn;
  const [url, setUrl] = createSignal<string | null>(null);
  const [failure, setFailure] = createSignal<string | null>(null);
  const [callback, setCallback] = createSignal("");
  const [finishing, setFinishing] = createSignal(false);
  const [copy, setCopy] = createSignal<"idle" | "copied" | "failed">("idle");
  let closed = false;
  onCleanup(() => (closed = true));
  const follow = async (started: IMcpSignIn["Started"]) => {
    const answer = await started;
    if (closed) return;
    if (answer?.Error === null) setUrl(answer.Data);
    else setFailure(answer?.Error ?? "Could not start the sign-in.");
  };
  void follow(signIn.Started);
  const finish = async (event: SubmitEvent) => {
    event.preventDefault();
    const address = callback().trim();
    if (address === "" || finishing()) return;
    setFinishing(true);
    setFailure(null);
    const refusal = await dispatch(
      completeSignIn,
      page,
      signIn.Server,
      signIn.ProjectId,
      address,
    ).catch(() => undefined);
    if (closed) return;
    setFinishing(false);
    if (refusal === null) props.onClose();
    else setFailure(refusal ?? "Could not finish the sign-in.");
  };
  const copyLink = async (link: string) => {
    const copied = await copyText(link);
    if (!closed) setCopy(copied ? "copied" : "failed");
  };
  return (
    <Dialog keepsOnOutsidePress onClose={props.onClose}>
      <DialogPopup class="w-full sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Sign in to {signIn.Server}</DialogTitle>
          <DialogDescription>
            Approve access in your browser. It then opens a page that may not load: copy that page's
            address and paste it here.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <Show when={url() === null && failure() === null}>
            <p role="status" class="m-0 text-sm text-muted-foreground">
              Starting the sign-in…
            </p>
          </Show>
          <Show when={url()}>
            {(link) => (
              <form id={formId} class="grid gap-4" onSubmit={(event) => void finish(event)}>
                <div class="flex flex-wrap gap-2">
                  <a
                    class={buttonVariants({ variant: "outline", size: "sm" })}
                    href={link()}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <ExternalLink aria-hidden="true" />
                    Open sign-in page
                  </a>
                  <Button variant="ghost" size="sm" onClick={() => void copyLink(link())}>
                    <Show when={copy() === "copied"} fallback={<Copy aria-hidden="true" />}>
                      <Check aria-hidden="true" />
                    </Show>
                    Copy link
                  </Button>
                </div>
                <Show when={copy() === "failed"}>
                  <p role="alert" class="m-0 text-xs text-destructive-foreground">
                    Failed to copy the link.
                  </p>
                </Show>
                <label class="grid gap-1.5 text-sm">
                  Address of the page your browser opened
                  <Input
                    // Browsers can hide `http://`, which the server adds back, so this isn't type="url".
                    inputmode="url"
                    data-broadcast-field=""
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck="false"
                    maxlength={16_384}
                    value={callback()}
                    disabled={finishing()}
                    onInput={(event) => setCallback(event.currentTarget.value)}
                  />
                </label>
              </form>
            )}
          </Show>
          <Show when={failure()}>
            {(message) => (
              <p role="alert" class="m-0 mt-3 text-sm wrap-anywhere text-destructive-foreground">
                {message()}
              </p>
            )}
          </Show>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" onClick={props.onClose}>
            Cancel
          </Button>
          <Show
            when={url() === null && failure() !== null}
            fallback={
              <Button
                type="submit"
                form={formId}
                disabled={url() === null || finishing() || callback().trim() === ""}
              >
                Finish sign-in
              </Button>
            }
          >
            <Button
              onClick={() => {
                setFailure(null);
                void follow(signIn.Start());
              }}
            >
              Try again
            </Button>
          </Show>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
