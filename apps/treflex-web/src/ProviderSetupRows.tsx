// Follows ProviderSetupSection.tsx and ProviderAuthenticationSection.tsx in
// apps/web/src/components/settings.
import type { ProviderAuthInteraction, ProviderAuthState } from "@t3tools/contracts";
import { isWebUrl } from "@t3tools/shared/url";
import type { JSX } from "@solidjs/web";
import { createSignal, For, lazy, Loading, onSettled, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { ChatGptRows } from "./ChatGptRows";
import { copyText } from "./clipboard";
import Environment from "./Environment";
import { Copy, Trash2 } from "./icons";
import type { IWireServerConfig } from "./Infrastructure/settings";
import ProviderSetup, {
  answerSignIn,
  completeSignIn,
  followSetup,
  getDefaultProviderSetup,
  typeInSignIn,
} from "./ProviderSetup";
import {
  accountView,
  type ISetupKind,
  isInstalling,
  isSigningIn,
  runtimeView,
  signInUrl,
  takesCallback,
} from "./providerSignIn";
import { SettingsRowFrame } from "./SettingsView";
import { CallbackForm, SETUP_FORM, SignedInAs, useSetup } from "./SetupParts";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/AlertDialog";
import { Button, buttonVariants } from "./ui/Button";
import { Caught } from "./ui/Caught";
import { Input } from "./ui/Input";
import { Presence } from "./ui/Presence";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";

const SignInTerminal = lazy(() => import("./SignInTerminal"));

type IProvider = IWireServerConfig["providers"][number];
type ICredentialFields = Extract<ProviderAuthInteraction, { type: "credentials" }>["fields"];

const ERROR = "mx-0 my-0 px-4 py-3 text-[0.75rem] text-destructive wrap-anywhere";
const NO_METHOD = "";

export interface ISetupRowsProps {
  kind: ISetupKind;
  instanceId: string;
  /** Undefined until the server lists the instance. */
  provider: IProvider | undefined;
  name: string;
  environmentLabel: string;
  /** Antigravity's own path, which an install leaves alone. */
  binaryPath: string;
  enabled: boolean;
  canManage: boolean;
  onEnable: () => void;
  /** Leaves T3 Code's ChatGPT sign-in for the CLI's own. Undefined where it isn't offered. */
  onUseCli: (() => void) | undefined;
  /** Connects a ChatGPT account as soon as this shows. */
  connects: boolean;
  /** The user gave up on a sign-in. */
  onCancelled: (() => void) | undefined;
}

/** Installing a provider and signing in to it, as rows of a settings section. */
export function ProviderSetupRows(props: ISetupRowsProps) {
  const environmentState = useEntity(useProvider(Environment));
  const setup = useProvider(ProviderSetup, () =>
    getDefaultProviderSetup(environmentState().EnvironmentId, props.instanceId),
  );
  return (
    <ProviderSetup value={setup}>
      <Show
        when={props.kind !== "cursorKey"}
        fallback={
          <SettingsRowFrame
            title={`${props.name} account`}
            description="Using CURSOR_API_KEY. Remove it from this provider's environment to use browser sign-in."
          />
        }
      >
        <Show when={props.kind === "chatgpt"} fallback={<OwnSetup {...props} />}>
          <Show
            when={props.provider?.setup?.canAuthenticate}
            fallback={<SettingsRowFrame title="ChatGPT account" description="Preparing sign-in." />}
          >
            <Followed installs>
              <ChatGptRows
                provider={props.provider!}
                enabled={props.enabled}
                canManage={props.canManage}
                connects={props.connects}
                onUseCli={props.onUseCli}
                onCancelled={props.onCancelled}
              />
            </Followed>
          </Show>
        </Show>
      </Show>
    </ProviderSetup>
  );
}

function Followed(props: { installs: boolean; children: JSX.Element }) {
  const setup = useProvider(ProviderSetup);
  const dispatch = useDispatch();
  // oxlint-disable-next-line treflex/no-action-in-lifecycle -- `setup` is component state, seeded by ProviderSetupRows above
  onSettled(() => void dispatch(followSetup, setup, props.installs));
  return <>{props.children}</>;
}

function OwnSetup(props: ISetupRowsProps) {
  const installs = () => props.kind === "install";
  return (
    <>
      <Show when={installs()}>
        <SettingsRowFrame
          title="Environment"
          description="Device that runs this provider."
          control={
            <div class="flex min-w-0 flex-col gap-2 md:items-end">
              <span dir="auto" class="text-[0.8125rem] text-muted-foreground wrap-anywhere">
                {props.environmentLabel}
              </span>
              <Show when={!props.enabled && props.canManage}>
                <Button size="sm" variant="outline" onClick={() => props.onEnable()}>
                  Enable {props.name}
                </Button>
              </Show>
            </div>
          }
        />
      </Show>
      <Show
        when={props.canManage}
        fallback={
          <SettingsRowFrame
            title="Setup unavailable"
            description="Your session can't change this environment's providers."
          />
        }
      >
        <Show
          when={props.provider?.setup === undefined && installs() ? null : props.provider}
          fallback={
            <SettingsRowFrame
              title="Update required"
              description={`Update this environment to manage ${props.name}.`}
            />
          }
        >
          {(provider) => (
            <Followed installs={installs()}>
              <Show when={installs()}>
                <RuntimeRow {...props} provider={provider()} />
              </Show>
              <AccountRow provider={provider()} environmentLabel={props.environmentLabel} />
              <SetupErrors installs={installs()} />
            </Followed>
          )}
        </Show>
      </Show>
    </>
  );
}

function SetupErrors(props: { installs: boolean }) {
  const { setup, setupState, broken } = useSetup();
  const dispatch = useDispatch();
  return (
    <Show when={setupState().Error ?? broken()}>
      {(error) => (
        <div>
          <p role="alert" class={ERROR}>
            {error()}
          </p>
          <Show when={broken()}>
            <div class="px-4 pb-3">
              <Button
                size="sm"
                variant="outline"
                onClick={() => void dispatch(followSetup, setup, props.installs)}
              >
                Retry setup status
              </Button>
            </div>
          </Show>
        </div>
      )}
    </Show>
  );
}

function RuntimeRow(props: ISetupRowsProps & { provider: IProvider }) {
  const { auth, install, broken, pending, run } = useSetup();
  const [removing, setRemoving] = createSignal(false);
  const antigravity = () => props.provider.driver === "antigravity";
  const custom = () => antigravity() && props.binaryPath.trim() !== "";
  const view = () =>
    runtimeView({
      Name: props.name,
      Provider: props.provider,
      Install: install(),
      CustomBinary: custom(),
      Enabled: props.enabled,
      ManagedRuntime: antigravity(),
    });
  const active = () => isInstalling(install());
  const disabled = () => pending() || broken() !== null;
  const progress = () => {
    const held = install();
    return held?.phase === "downloading" && held.totalBytes ? held : null;
  };
  return (
    <SettingsRowFrame
      title="Runtime"
      description={
        <>
          Install and manage {props.name}.
          <Show when={custom()}>
            <span class="mt-1 block">
              Uses the custom binary path below. Installation keeps that path.
            </span>
          </Show>
          <Show when={!view().Installed && !props.provider.setup?.canInstall && !custom()}>
            <span class="mt-1 block">
              Automatic installation unavailable. Set a binary path or use another environment.
            </span>
          </Show>
        </>
      }
      control={
        <div class="flex w-full min-w-0 flex-col gap-2 text-[0.75rem] md:w-56 md:text-right">
          <p role="status" class="m-0 min-h-4 text-muted-foreground tabular-nums">
            {view().Message}
          </p>
          <Show when={progress()}>
            {(download) => (
              <progress
                aria-label={`${props.name} download`}
                class="block h-1 w-full appearance-none overflow-hidden rounded-full bg-muted forced-colors:border [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-primary forced-colors:[&::-moz-progress-bar]:bg-[Highlight] [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-primary forced-colors:[&::-webkit-progress-value]:bg-[Highlight]"
                value={download().downloadedBytes}
                max={download().totalBytes!}
              />
            )}
          </Show>
          <Show when={view().Note}>
            {(note) => <p class="m-0 text-muted-foreground wrap-anywhere">{note()}</p>}
          </Show>
          <div class="flex gap-2 md:justify-end">
            <Show when={install()?.canRemove && !active()}>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Remove downloaded runtime"
                data-tip="Remove downloaded runtime"
                disabled={disabled() || isSigningIn(auth())}
                onClick={() => setRemoving(true)}
              >
                <Trash2 class="size-3.5" />
              </Button>
            </Show>
            <Show when={active() ? install()?.operationId : null}>
              {(operationId) => (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled()}
                  onClick={() => run({ Kind: "cancelInstall", OperationId: operationId() })}
                >
                  Cancel installation
                </Button>
              )}
            </Show>
            <Show when={view().Install}>
              {(label) => (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled() || isSigningIn(auth())}
                  onClick={() => run({ Kind: "install" })}
                >
                  {label()}
                </Button>
              )}
            </Show>
          </div>
          <Confirm
            open={removing()}
            title={`Remove the downloaded ${props.name} runtime?`}
            description={`It's removed from ${props.environmentLabel}. Your sign-in and thread history are kept.`}
            action="Remove runtime"
            onConfirm={() => run({ Kind: "removeInstall" })}
            onClose={() => setRemoving(false)}
          />
        </div>
      }
    />
  );
}

function AccountRow(props: { provider: IProvider; environmentLabel: string }) {
  const { setup, auth, broken, pending, run } = useSetup();
  const dispatch = useDispatch();
  const [method, setMethod] = createSignal(NO_METHOD);
  const [problem, setProblem] = createSignal<string | null>(null);
  const [signingOut, setSigningOut] = createSignal(false);
  const view = () =>
    accountView({
      Provider: props.provider,
      Auth: auth(),
      Failed: broken() !== null,
      EnvironmentLabel: props.environmentLabel,
    });
  const interaction = () => auth()?.interaction ?? null;
  const url = () => signInUrl(auth());
  const flowId = () => auth()?.flowId ?? null;
  const methods = () => auth()?.methods ?? [];
  const chosen = () => methods().find((held) => held.id === method());
  const disabled = () => pending() || broken() !== null || view().Discovering;
  const needsConsent = () => {
    const held = interaction();
    return held?.type === "browser" && held.requiresConsent;
  };
  const accept = () =>
    dispatch(answerSignIn, setup, flowId()!, interaction()!.id, {
      type: "browser",
      action: "accept",
    });
  const start = () => {
    setProblem(null);
    run({ Kind: "signIn", MethodId: chosen()?.id ?? null });
  };

  const openPage = async () => {
    const page = url();
    if (page === null) return;
    if (!isWebUrl(page)) {
      setProblem("This sign-in link is not a web address, so it was not opened.");
      return;
    }
    setProblem(null);
    if (!needsConsent()) {
      window.open(page, "_blank", "noopener,noreferrer");
      return;
    }
    // Opened before the server answers, since a browser blocks a tab opened later.
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    if ((await accept()) !== true) {
      tab?.close();
      return;
    }
    if (tab) tab.location.href = page;
    else {
      setProblem("Could not open the sign-in page. Copy the link and open it in your browser.");
    }
  };
  const copyLink = async () => {
    const copied = await copyText(url()!);
    if (!copied) {
      setProblem("Could not copy the sign-in link.");
      return;
    }
    if (needsConsent()) await accept();
  };

  return (
    <SettingsRowFrame
      title="Account"
      description={
        <>
          <Show
            when={view().SignedIn && !view().Active ? props.provider.auth.email?.trim() : null}
            fallback={<span role="status">{view().Description}</span>}
          >
            {(email) => <SignedInAs email={email()} />}
          </Show>
          <Show when={auth()?.phase === "failed" ? auth()!.message : null}>
            {(message) => (
              <span role="status" class="mt-1 block wrap-anywhere">
                {message()}
              </span>
            )}
          </Show>
        </>
      }
      control={
        <>
          <Show when={!view().Active && methods().length > 1}>
            <Select
              value={chosen()?.id ?? NO_METHOD}
              disabled={disabled()}
              onValueChange={(next) => setMethod(next ?? NO_METHOD)}
            >
              <SelectTrigger size="sm" class="min-w-44" aria-label="Sign-in method">
                <SelectValue>{chosen()?.name ?? "Provider default"}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value={NO_METHOD}>Provider default</SelectItem>
                <For each={methods()}>
                  {(held) => <SelectItem value={held.id}>{held.name}</SelectItem>}
                </For>
              </SelectPopup>
            </Select>
          </Show>
          <Show when={url()}>
            <Button
              size="sm"
              variant="outline"
              disabled={disabled()}
              onClick={() => void openPage()}
            >
              Open browser
            </Button>
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label="Copy sign-in link"
              data-tip="Copy sign-in link"
              disabled={disabled()}
              onClick={() => void copyLink()}
            >
              <Copy />
            </Button>
          </Show>
          <Show when={view().External ? props.provider.setup?.documentationUrl : null}>
            {(docs) => (
              <a
                class={buttonVariants({ variant: "outline", size: "sm" })}
                href={docs()}
                target="_blank"
                rel="noreferrer"
              >
                Open docs
              </a>
            )}
          </Show>
          <Show when={view().Active ? flowId() : null}>
            {(flow) => (
              <Button
                size="sm"
                variant="ghost-muted"
                aria-label="Cancel sign-in"
                disabled={disabled()}
                onClick={() => run({ Kind: "cancelSignIn", FlowId: flow() })}
              >
                Cancel
              </Button>
            )}
          </Show>
          <Show when={view().SignIn}>
            {(label) => (
              <Button
                size="sm"
                variant="outline"
                disabled={
                  disabled() ||
                  !props.provider.enabled ||
                  !props.provider.installed ||
                  auth() === null
                }
                onClick={start}
              >
                {label()}
              </Button>
            )}
          </Show>
          <Show
            when={
              !view().Active &&
              view().SignedIn &&
              (props.provider.auth.canLogout ?? props.provider.setup?.canAuthenticate)
            }
          >
            <Button
              size="sm"
              variant="ghost"
              disabled={disabled() || auth() === null}
              onClick={() => setSigningOut(true)}
            >
              Sign out
            </Button>
          </Show>
          <Confirm
            open={signingOut()}
            title={`Sign out of ${props.provider.displayName ?? props.provider.driver} on ${props.environmentLabel}?`}
            description="This stops running threads that share this sign-in. Thread history is kept."
            action="Sign out"
            onConfirm={() => run({ Kind: "signOut" })}
            onClose={() => setSigningOut(false)}
          />
        </>
      }
    >
      <Show when={hasMore(auth()) || problem()}>
        <Show when={problem()}>
          {(text) => (
            <p role="alert" class="mx-0 mt-0 mb-3.5 text-[0.75rem] text-destructive">
              {text()}
            </p>
          )}
        </Show>
        <Show when={flowId()} keyed>
          {(flow) => <Interaction flowId={flow} provider={props.provider} />}
        </Show>
      </Show>
    </SettingsRowFrame>
  );
}

const hasMore = (auth: ProviderAuthState | null) =>
  auth?.interaction?.type === "terminal" ||
  auth?.interaction?.type === "credentials" ||
  auth?.interaction?.type === "deviceCode" ||
  takesCallback(auth);

/** What a sign-in under way asks for. */
function Interaction(props: { flowId: string; provider: IProvider }) {
  const { setup, auth, pending } = useSetup();
  const dispatch = useDispatch();
  const of = <Type extends ProviderAuthInteraction["type"]>(type: Type) => {
    const held = auth()?.interaction;
    return held?.type === type ? (held as Extract<ProviderAuthInteraction, { type: Type }>) : null;
  };
  // Claude's sign-in ends on claude.ai's code page, not a localhost address.
  const endsOnCode = () =>
    props.provider.driver === "claudeAgent" || of("browser")?.callbackKind === "code";
  return (
    <>
      <Show when={of("deviceCode")}>
        {(held) => (
          <p class="mx-0 mt-0 mb-3.5 text-[0.8125rem] text-muted-foreground">
            Enter code <code class="font-mono text-foreground select-all">{held().userCode}</code>{" "}
            in your browser.
          </p>
        )}
      </Show>
      <Show when={of("terminal")?.id} keyed>
        {(id) => (
          <div class="pb-3.5">
            <Caught
              fallback={
                <p role="alert" class="m-0 text-[0.75rem] text-destructive">
                  Could not load the sign-in terminal. Cancel and retry sign-in.
                </p>
              }
            >
              <Loading
                fallback={
                  <p class="m-0 text-[0.75rem] text-muted-foreground">Loading sign-in terminal…</p>
                }
              >
                <SignInTerminal
                  output={of("terminal")?.output ?? ""}
                  offset={of("terminal")?.outputOffset ?? of("terminal")?.output.length ?? 0}
                  onResponse={async (response) =>
                    (await dispatch(typeInSignIn, setup, props.flowId, id, response)) === true
                  }
                />
              </Loading>
            </Caught>
          </div>
        )}
      </Show>
      <Show when={of("credentials")?.id} keyed>
        {(id) => (
          <CredentialsForm
            fields={of("credentials")?.fields ?? []}
            disabled={pending()}
            onSubmit={async (values) =>
              (await dispatch(answerSignIn, setup, props.flowId, id, {
                type: "credentials",
                values,
              })) === true
            }
          />
        )}
      </Show>
      <Show when={takesCallback(auth())}>
        <CallbackForm
          label={
            endsOnCode()
              ? "Paste the code"
              : "If the final localhost page does not load, paste its full URL here."
          }
          secret={endsOnCode()}
          submit="Continue"
          disabled={pending()}
          onSubmit={async (callback) =>
            (await dispatch(completeSignIn, setup, props.flowId, callback)) === true
          }
        />
      </Show>
    </>
  );
}

function CredentialsForm(props: {
  fields: ICredentialFields;
  disabled: boolean;
  /** Answers whether the provider took the values. */
  onSubmit: (values: Record<string, string>) => Promise<boolean>;
}) {
  const [values, setValues] = createSignal<Record<string, string>>({});
  return (
    <form
      class={SETUP_FORM}
      onSubmit={(event) => {
        event.preventDefault();
        void props.onSubmit(values()).then((taken) => {
          if (taken) setValues({});
        });
      }}
    >
      <For each={props.fields}>
        {(field) => (
          <label class="grid gap-1">
            {field.label}
            <Input
              size="sm"
              type={field.secret ? "password" : "text"}
              autocomplete="off"
              maxlength={16_384}
              value={values()[field.name] ?? ""}
              disabled={props.disabled}
              onInput={(event) => {
                const { value } = event.currentTarget;
                setValues((held) => ({ ...held, [field.name]: value }));
              }}
            />
          </label>
        )}
      </For>
      <Button type="submit" size="sm" variant="outline" class="w-fit" disabled={props.disabled}>
        Connect
      </Button>
    </form>
  );
}

function Confirm(props: {
  open: boolean;
  title: string;
  description: string;
  action: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Presence when={props.open}>
      {() => (
        <AlertDialog onClose={() => props.onClose()}>
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>{props.title}</AlertDialogTitle>
              <AlertDialogDescription>{props.description}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose variant="outline">Cancel</AlertDialogClose>
              <Button
                variant="destructive"
                onClick={() => {
                  props.onConfirm();
                  props.onClose();
                }}
              >
                {props.action}
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      )}
    </Presence>
  );
}
