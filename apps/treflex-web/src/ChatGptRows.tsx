// Follows ManagedCodexSetup in apps/web/src/components/settings/CodexSetupSection.tsx and
// ChatGptAccountPicker.tsx beside it, for a browser: the desktop app's own callback and the
// hand-off to another environment aren't here.
import type { ProviderAuthMethod } from "@t3tools/contracts";
import { CHATGPT_USAGE_URL } from "@t3tools/shared/usageLimits";
import { isWebUrl } from "@t3tools/shared/url";
import { createSignal, For, onSettled, Show } from "solid-js";
import { useDispatch } from "treflex-solid";

import { ProviderIcon } from "./brand";
import { ChevronRight, ExternalLink } from "./icons";
import type { IWireServerConfig } from "./Infrastructure/settings";
import { completeSignIn, connectChatGpt, DEFAULT_ACCOUNT } from "./ProviderSetup";
import {
  accountEmail,
  CHANGE_ACCOUNT,
  codexRuntimeText,
  isInstalling,
  isOutdated,
  isSigningIn,
  savedAccounts,
  signInUrl,
} from "./providerSignIn";
import { isLoopbackHostname } from "./remoteOpen";
import { SettingsRowFrame } from "./SettingsView";
import { CallbackForm, SignedInAs, useSetup } from "./SetupParts";
import { Button, buttonVariants } from "./ui/Button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/Collapsible";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/Dialog";
import { Presence } from "./ui/Presence";
import { Radio, RadioGroup } from "./ui/RadioGroup";

const ERROR = "m-0 px-4 py-3 text-[0.75rem] text-destructive wrap-anywhere";

const openPage = (url: string) => {
  if (isWebUrl(url)) window.open(url, "_blank", "noopener,noreferrer");
};

/** Codex on a ChatGPT account T3 Code signs in, and a runtime it downloads. */
export function ChatGptRows(props: {
  provider: IWireServerConfig["providers"][number];
  enabled: boolean;
  canManage: boolean;
  /** Connects an account as soon as this shows. */
  connects: boolean;
  onUseCli: (() => void) | undefined;
  onCancelled: (() => void) | undefined;
}) {
  const { setup, setupState, auth, install, broken, pending, run } = useSetup();
  const dispatch = useDispatch();
  const [picking, setPicking] = createSignal(false);
  const [helping, setHelping] = createSignal(false);
  // A browser on another machine can't take the callback, so its user opens the page and pastes
  // back the address it ends on.
  const remote = !isLoopbackHostname(window.location.hostname);

  const connecting = () => setupState().Connecting;
  const connect = (methodId: string) => {
    setPicking(false);
    void dispatch(connectChatGpt, setup, methodId, !remote);
  };
  onSettled(() => {
    if (props.connects && props.canManage) connect(DEFAULT_ACCOUNT);
  });

  const authenticated = () => props.provider.auth.status === "authenticated";
  const installing = () => isInstalling(install());
  const finishing = () => connecting() === "finishing" && !authenticated();
  const signingIn = () =>
    !installing() &&
    (finishing() ||
      connecting() === "starting" ||
      connecting() === "signingIn" ||
      isSigningIn(auth()));
  const busy = () => pending() || connecting() !== null || installing() || isSigningIn(auth());
  const blocked = () => !props.canManage || !props.enabled || broken() !== null || busy();
  const waiting = () => auth()?.phase === "waiting";
  const url = () => (waiting() ? signInUrl(auth()) : null);
  const saved = () => savedAccounts(auth());

  const description = () => {
    if (finishing()) return "Finishing sign-in...";
    if (installing()) return codexRuntimeText(install());
    const phase = auth()?.phase;
    if (signingIn() || phase === "failed" || phase === "cancelled") {
      const email = accountEmail(auth(), setupState().MethodId);
      if (waiting() && email !== null) return `Continue as ${email} on OpenAI.`;
      return auth()?.message ?? "Finish signing in in your browser.";
    }
    if (authenticated()) {
      const email = props.provider.auth.email?.trim();
      return email ? <SignedInAs email={email} /> : "Signed in with ChatGPT.";
    }
    return accountEmail(auth(), DEFAULT_ACCOUNT) ?? "Use your ChatGPT subscription.";
  };
  const signedOutLocally = () => {
    const held = auth();
    return held?.phase === "idle" && held.message?.startsWith("Signed out locally.")
      ? held.message
      : null;
  };
  const error = () =>
    setupState().Error ??
    (install()?.phase === "failed" ? install()!.message : null) ??
    (broken() === null ? null : "Could not read Codex setup status. Reconnect and try again.");
  const complete = async (callback: string) => {
    const flowId = auth()?.flowId;
    return flowId ? (await dispatch(completeSignIn, setup, flowId, callback)) === true : false;
  };
  const callbackForm = () => (
    <CallbackForm
      label="If sign-in doesn't return to T3 Code, paste the URL from the final localhost page."
      secret
      disabled={pending() || !props.canManage}
      submit="Connect"
      onSubmit={complete}
    />
  );

  return (
    <>
      <SettingsRowFrame
        title="ChatGPT account"
        description={<span role="status">{description()}</span>}
        control={
          <div class="flex max-w-88 flex-wrap items-center gap-2 md:justify-end">
            <Show when={signingIn()}>
              <Button
                size="sm"
                variant={remote ? "default" : "outline"}
                disabled={url() === null}
                onClick={() => openPage(url()!)}
              >
                {finishing()
                  ? "Finishing sign-in..."
                  : !waiting()
                    ? "Signing in..."
                    : remote
                      ? "Open ChatGPT sign-in"
                      : "Open sign-in page"}
              </Button>
              <Show when={isSigningIn(auth()) ? auth()!.flowId : null}>
                {(flowId) => (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending() || !props.canManage}
                    onClick={() => {
                      run({ Kind: "cancelSignIn", FlowId: flowId() });
                      props.onCancelled?.();
                    }}
                  >
                    Cancel
                  </Button>
                )}
              </Show>
            </Show>
            <Show when={installing() ? install()?.operationId : null}>
              {(operationId) => (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending() || !props.canManage}
                  onClick={() => run({ Kind: "cancelInstall", OperationId: operationId() })}
                >
                  Cancel
                </Button>
              )}
            </Show>
            <Show when={!signingIn() && !installing()}>
              <Show
                when={authenticated()}
                fallback={
                  <>
                    <Button
                      size="sm"
                      disabled={blocked()}
                      onClick={() =>
                        saved().length > 0 ? setPicking(true) : connect(DEFAULT_ACCOUNT)
                      }
                    >
                      <ProviderIcon driver="codex" size={16} />
                      {saved().length > 0 ? "Reconnect account" : "Continue with ChatGPT"}
                    </Button>
                    <Show when={saved().length > 0}>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={blocked()}
                        onClick={() => connect(CHANGE_ACCOUNT)}
                      >
                        Use a different account
                      </Button>
                    </Show>
                    <Show when={props.onUseCli}>
                      {(useCli) => (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy() || !props.canManage}
                          onClick={() => useCli()()}
                        >
                          Use existing CLI
                        </Button>
                      )}
                    </Show>
                  </>
                }
              >
                <Show when={install() !== null && isOutdated(install()!)}>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={blocked()}
                    onClick={() => run({ Kind: "install" })}
                  >
                    Update Codex
                  </Button>
                </Show>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={blocked()}
                  onClick={() => setPicking(true)}
                >
                  Change account
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={blocked()}
                  onClick={() => run({ Kind: "signOut" })}
                >
                  Disconnect
                </Button>
              </Show>
            </Show>
          </div>
        }
      >
        <Show when={url()}>
          {(page) => (
            <Show
              when={!remote}
              fallback={<div class="text-muted-foreground">{callbackForm()}</div>}
            >
              <Collapsible open={helping()} onOpenChange={setHelping}>
                <CollapsibleTrigger class="group mb-3.5 inline-flex items-center gap-1.5 rounded-sm text-[0.75rem] text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                  Having trouble signing in?
                  <ChevronRight
                    aria-hidden="true"
                    class="size-3 shrink-0 group-aria-expanded:rotate-90"
                  />
                </CollapsibleTrigger>
                <CollapsiblePanel>
                  <div class="text-muted-foreground">
                    {callbackForm()}
                    <Button
                      size="xs"
                      variant="ghost-muted"
                      class="mb-3.5"
                      onClick={() => openPage(page())}
                    >
                      Try sign-in in your browser
                      <ExternalLink class="size-3.5" />
                    </Button>
                  </div>
                </CollapsiblePanel>
              </Collapsible>
            </Show>
          )}
        </Show>
      </SettingsRowFrame>
      <Show when={authenticated()}>
        <div class="flex justify-end px-4 py-1">
          <a
            class={buttonVariants({ variant: "ghost-muted", size: "sm" })}
            href={CHATGPT_USAGE_URL}
            target="_blank"
            rel="noreferrer"
          >
            Manage usage
            <ExternalLink class="size-3.5" aria-hidden="true" />
          </a>
        </div>
      </Show>
      <Show when={signedOutLocally()}>
        {(warning) => (
          <p role="alert" class="m-0 px-4 py-3 text-[0.75rem] text-muted-foreground">
            {warning()}
          </p>
        )}
      </Show>
      <Show when={error()}>
        {(text) => (
          <p role="alert" class={ERROR}>
            {text()}
          </p>
        )}
      </Show>
      <Presence when={picking()}>
        {() => (
          <AccountPicker
            accounts={saved()}
            disabled={blocked()}
            error={setupState().Error}
            onPick={connect}
            onRemove={(MethodId) => run({ Kind: "removeMethod", MethodId })}
            onClose={() => setPicking(false)}
          />
        )}
      </Presence>
    </>
  );
}

function AccountPicker(props: {
  accounts: readonly ProviderAuthMethod[];
  disabled: boolean;
  error: string | null;
  onPick: (methodId: string) => void;
  onRemove: (methodId: string) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = createSignal<string | null>(null);
  const chosen = () => {
    if (picked() === CHANGE_ACCOUNT) return CHANGE_ACCOUNT;
    const held = props.accounts.find((account) => account.id === picked()) ?? props.accounts[0];
    return held?.id ?? CHANGE_ACCOUNT;
  };
  const removable = () => props.accounts.find((account) => account.id === chosen())?.canRemove;
  const options = () => [
    ...props.accounts.map((account) => ({ Id: account.id, Name: account.name })),
    { Id: CHANGE_ACCOUNT, Name: "Use a different account" },
  ];
  return (
    <Dialog onClose={() => props.onClose()}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Reconnect ChatGPT</DialogTitle>
          <DialogDescription>
            On OpenAI, sign in with the account you choose here.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <RadioGroup aria-label="ChatGPT account to connect" class="grid gap-3">
            <For each={options()} keyed={(option) => option.Id}>
              {(option) => (
                <Radio
                  checked={chosen() === option().Id}
                  disabled={props.disabled}
                  class="group flex w-full cursor-pointer items-center gap-3 rounded-lg border px-3 py-3 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-64"
                  onPick={() => setPicked(option().Id)}
                >
                  <span
                    aria-hidden="true"
                    class="grid size-4 shrink-0 place-items-center rounded-full border border-input group-aria-checked:border-primary group-aria-checked:bg-primary"
                  >
                    <span class="size-1.5 rounded-full bg-primary-foreground opacity-0 group-aria-checked:opacity-100" />
                  </span>
                  <span class="min-w-0 font-medium break-all">{option().Name}</span>
                </Radio>
              )}
            </For>
          </RadioGroup>
          <Show when={props.error}>
            {(error) => (
              <p role="alert" class="mx-0 mt-3 mb-0 text-sm text-destructive">
                {error()}
              </p>
            )}
          </Show>
        </DialogPanel>
        <DialogFooter>
          <Show when={removable()}>
            <Button
              variant="ghost"
              disabled={props.disabled}
              onClick={() => props.onRemove(chosen())}
            >
              Remove connection
            </Button>
          </Show>
          <Button disabled={props.disabled} onClick={() => props.onPick(chosen())}>
            <ProviderIcon driver="codex" size={16} />
            Continue with ChatGPT
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
