// Follows DeviceHostEditor.tsx, EasDeviceHostEditor.tsx and SimlockDeviceHostEditor.tsx in
// apps/web/src/components/settings, and DeviceHostAvailability.tsx in apps/web/src/components/device.
import type { JSX } from "@solidjs/web";
import {
  type DeviceEasAccount,
  type DevicePlatformAvailability,
  type DeviceSimlockIdentity,
  type EasDeviceHostConfig,
  isSecretReference,
  type SettingsSecretValue,
  type SimlockDeviceHostConfig,
  type SshDeviceHostConfig,
} from "@t3tools/contracts";
import { createSignal, createUniqueId, For, Match, Show, Switch, untrack } from "solid-js";
import { useDispatch, useProvider } from "treflex-solid";

import {
  easHostProblem,
  parseSshHost,
  simlockHostProblem,
  sshConnectionKey,
} from "./deviceSources";
import DevicesPage, {
  checkExpoAccount,
  checkSimlockIdentity,
  type IHostCheck,
  testDeviceHost,
} from "./DevicesPage";
import { Check, Minus, Monitor, X } from "./icons";
import type { IAnswer } from "./Infrastructure/serverError";
import { SecretSourceInput, useSecretSources } from "./SecretSourceInput";
import { Button } from "./ui/Button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  focusInput,
} from "./ui/Dialog";
import { Input } from "./ui/Input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";
import { Spinner } from "./ui/Spinner";

const FIELD = "block space-y-1.5 text-sm";
const NOTE = "text-xs text-muted-foreground";
const ERROR = "text-xs text-destructive";
const BAD_REFERENCE = "Enter a valid secret reference.";

interface IEditorProps<H> {
  host: H;
  isNew: boolean;
  /** Someone removed the host being edited, so saving would add it back. */
  removed: boolean;
  /** Answers with why the host wasn't saved, or null once it is. */
  onSave: (host: H) => Promise<string | null>;
  onClose: () => void;
}

function useSaving<H>(props: Pick<IEditorProps<H>, "onSave" | "onClose">) {
  const [busy, setBusy] = createSignal(false);
  const [failure, setFailure] = createSignal<string | null>(null);
  const save = async (host: H) => {
    if (busy()) return;
    setBusy(true);
    setFailure(null);
    const refusal = await props.onSave(host);
    setBusy(false);
    if (refusal === null) props.onClose();
    else setFailure(refusal);
  };
  return { busy, failure, save };
}

function HostDialog(props: {
  title: string;
  description: string;
  busy: boolean;
  removed: boolean;
  /** Whether what's typed can be saved. */
  valid: boolean;
  failure: string | null;
  onSubmit: () => void;
  onClose: () => void;
  children: JSX.Element;
}) {
  return (
    <Dialog
      onClose={() => {
        if (!props.busy) props.onClose();
      }}
    >
      <DialogPopup initialFocus={focusInput} showCloseButton={!props.busy}>
        <form
          class="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (props.valid && !props.busy && !props.removed) props.onSubmit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{props.title}</DialogTitle>
            <DialogDescription>{props.description}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {props.children}
            <Show when={props.removed}>
              <p class={ERROR} role="alert">
                This device host no longer exists.
              </p>
            </Show>
            <Show when={props.failure}>
              {(failure) => (
                <p class={ERROR} role="alert">
                  {failure()}
                </p>
              )}
            </Show>
          </DialogPanel>
          <DialogFooter>
            <DialogClose variant="ghost" disabled={props.busy}>
              Cancel
            </DialogClose>
            <Button type="submit" disabled={props.busy || !props.valid || props.removed}>
              <Show when={props.busy}>
                <Spinner class="size-3" />
              </Show>
              Save host
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function TextField(props: {
  label: string;
  value: string;
  disabled: boolean;
  placeholder?: string;
  required?: boolean;
  onInput: (text: string) => void;
}) {
  return (
    <label class={FIELD}>
      <span>{props.label}</span>
      <Input
        value={props.value}
        required={props.required}
        disabled={props.disabled}
        placeholder={props.placeholder}
        autocapitalize="off"
        autocomplete="off"
        spellcheck="false"
        onInput={(event) => props.onInput(event.currentTarget.value)}
      />
    </label>
  );
}

function NumberInput(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  disabled: boolean;
  onInput: (value: number) => void;
}) {
  return (
    <label class="flex flex-col justify-end gap-1.5">
      <span>{props.label}</span>
      <Input
        type="number"
        min={props.min}
        max={props.max}
        value={Number.isNaN(props.value) ? "" : String(props.value)}
        disabled={props.disabled}
        onInput={(event) => props.onInput(event.currentTarget.valueAsNumber)}
      />
    </label>
  );
}

const platformName = (platform: DevicePlatformAvailability["platform"]) =>
  platform === "ios" ? "iOS" : "Android";

function Platforms(props: { platforms: readonly DevicePlatformAvailability[] }) {
  return (
    <div class="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <For each={props.platforms}>
        {(held) => {
          const text = `${platformName(held.platform)} ${held.available ? "available" : "unavailable"}`;
          return (
            <span class="inline-flex items-center gap-1" data-tip={held.reason ?? text}>
              {held.available ? <Check class="size-3" /> : <Minus class="size-3" />}
              {text}
            </span>
          );
        }}
      </For>
    </div>
  );
}

export function SshHostDialog(props: IEditorProps<SshDeviceHostConfig> & { machine: string }) {
  const page = useProvider(DevicesPage);
  const dispatch = useDispatch();
  const host = untrack(() => props.host);
  const [draft, setDraft] = createSignal(host);
  const [check, setCheck] = createSignal<{ Key: string; Found: IHostCheck | null } | null>(null);
  const { busy, failure, save } = useSaving<SshDeviceHostConfig>(props);
  const shown = () => (check()?.Key === sshConnectionKey(draft()) ? check() : null);
  const checking = () => shown() !== null && shown()?.Found === null;
  // The connection can be tested before the host has a name.
  const parsed = () => parseSshHost({ ...draft(), label: draft().label.trim() || draft().target });
  const valid = () => parsed() !== null && draft().label.trim() !== "" && !checking();
  const test = async () => {
    const input = parsed();
    if (input === null) return;
    const pending = { Key: sshConnectionKey(draft()), Found: null };
    setCheck(pending);
    const found = await dispatch(testDeviceHost, page, input);
    setCheck((held) => (held === pending ? { Key: pending.Key, Found: found ?? null } : held));
  };
  const summary = () => {
    const found = shown()?.Found ?? null;
    if (checking()) return "Checking the connection…";
    if (found === null) return "Check access before saving";
    return found.Status === "failed" ? "Connection check failed" : "Connection check passed";
  };
  const setOption = (key: "identityFile" | "port", value: string | number | null) =>
    setDraft((held) => {
      const { [key]: _, ...rest } = held;
      return (value === null ? rest : { ...rest, [key]: value }) as SshDeviceHostConfig;
    });
  return (
    <HostDialog
      title={props.isNew ? "Add device host" : "Edit device host"}
      description={`Connect from ${props.machine}. A host on the same machine is skipped.`}
      busy={busy()}
      removed={props.removed}
      valid={valid()}
      failure={failure()}
      onSubmit={() => {
        const input = parsed();
        if (input !== null) void save(input);
      }}
      onClose={props.onClose}
    >
      <TextField
        label="Name"
        required
        value={draft().label}
        disabled={busy()}
        placeholder="Mac mini"
        onInput={(label) => setDraft((held) => ({ ...held, label }))}
      />
      <TextField
        label="SSH target"
        required
        value={draft().target}
        disabled={busy()}
        placeholder="user@host or SSH alias"
        onInput={(target) => setDraft((held) => ({ ...held, target }))}
      />
      <details open={host.port !== undefined || host.identityFile !== undefined} class="text-sm">
        <summary class="cursor-pointer text-muted-foreground">SSH options</summary>
        <div class="mt-3 grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
          <TextField
            label="Identity file"
            value={draft().identityFile ?? ""}
            disabled={busy()}
            placeholder="SSH config default"
            onInput={(file) => setOption("identityFile", file === "" ? null : file)}
          />
          <label class={FIELD}>
            <span>Port</span>
            <Input
              type="number"
              min={1}
              max={65535}
              value={draft().port === undefined ? "" : String(draft().port)}
              disabled={busy()}
              placeholder="Default"
              onInput={(event) => {
                const port = event.currentTarget.value;
                setOption("port", port === "" ? null : Number(port));
              }}
            />
          </label>
        </div>
        <p class={`mt-2 ${NOTE}`}>Optional.</p>
      </details>
      <div class="rounded-lg border border-border/60">
        <div class="flex items-center justify-between gap-3 px-3 py-2.5">
          <p role="status" class={NOTE}>
            {summary()}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy() || checking() || parsed() === null}
            onClick={() => void test()}
          >
            <Show when={checking()}>
              <Spinner class="size-3" />
            </Show>
            Test connection
          </Button>
        </div>
        <Show when={shown()?.Found}>
          {(found) => <CheckResult machine={props.machine} found={found()} />}
        </Show>
      </div>
    </HostDialog>
  );
}

function CheckResult(props: { machine: string; found: IHostCheck }) {
  const failed = () => (props.found.Status === "failed" ? props.found.Error : null);
  const platforms = () => (props.found.Status === "connected" ? props.found.Platforms : null);
  return (
    <div class="border-t border-border/60 px-3 py-2.5 text-xs">
      <div class="flex items-center justify-between gap-3">
        <span dir="auto" class="truncate font-medium">
          {props.machine}
        </span>
        <span
          class={`flex shrink-0 items-center gap-1.5 ${failed() === null ? "text-muted-foreground" : "text-destructive"}`}
        >
          <Switch>
            <Match when={props.found.Status === "local"}>
              <Monitor class="size-3" /> Already available locally
            </Match>
            <Match when={props.found.Status === "failed"}>
              <X class="size-3" /> Failed
            </Match>
            <Match when={props.found.Status === "connected"}>
              <Check class="size-3" /> Connected
            </Match>
          </Switch>
        </span>
      </div>
      <Show when={platforms()}>{(held) => <Platforms platforms={held()} />}</Show>
      <Show when={failed()}>
        {(error) => (
          <details class="mt-1.5 text-muted-foreground">
            <summary class="cursor-pointer">Show error</summary>
            <p class="mt-1 max-h-32 overflow-auto whitespace-pre-wrap wrap-anywhere">{error()}</p>
          </details>
        )}
      </Show>
    </div>
  );
}

/** A token field: the saved token, a replacement or secret reference, or none. */
type IToken = { Kind: "saved" } | { Kind: "new"; Value: SettingsSecretValue } | { Kind: "cleared" };

/** What the host saves. A saved token arrives redacted, and sending it back keeps it. */
function tokenValue(token: IToken, saved: SettingsSecretValue): SettingsSecretValue {
  if (token.Kind !== "new") return token.Kind === "saved" ? saved : "";
  return typeof token.Value === "string" ? token.Value.trim() : token.Value;
}

function TokenField(props: {
  label: string;
  placeholder?: string;
  saved: SettingsSecretValue;
  token: IToken;
  /** `Typing` while more may follow, so nothing should be asked of the server yet. */
  onChange: (token: IToken, state: "typing" | "done") => void;
  onValidityChange: (valid: boolean) => void;
}) {
  const id = createUniqueId();
  const sources = useSecretSources();
  const [field, setField] = createSignal({ Cleared: 0 });
  // Emptying the field returns to a stored value; only the Clear button drops that.
  const emptied = (): IToken =>
    typeof props.saved === "string" && props.saved !== "" ? { Kind: "saved" } : { Kind: "cleared" };
  const value = () => {
    if (props.token.Kind === "new") return props.token.Value;
    return props.token.Kind === "saved" && isSecretReference(props.saved) ? props.saved : "";
  };
  return (
    <div class="space-y-1.5 text-sm">
      <label for={id} class="block">
        {props.label}
      </label>
      <div class="flex items-start gap-2">
        <Show when={field()} keyed>
          {(_field) => (
            <SecretSourceInput
              id={id}
              label={props.label}
              placeholder={props.placeholder}
              configured={props.token.Kind === "saved" && typeof props.saved === "string"}
              value={value()}
              sources={sources()}
              onInput={(text) =>
                props.onChange(text === "" ? emptied() : { Kind: "new", Value: text }, "typing")
              }
              onSecretChange={(secret) =>
                props.onChange(secret === null ? emptied() : { Kind: "new", Value: secret }, "done")
              }
              onValidityChange={props.onValidityChange}
            />
          )}
        </Show>
        <Show when={props.token.Kind !== "cleared"}>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost-destructive"
            aria-label={`Clear ${props.label}`}
            onClick={() => {
              setField((held) => ({ Cleared: held.Cleared + 1 }));
              props.onValidityChange(true);
              props.onChange({ Kind: "cleared" }, "done");
            }}
          >
            <X class="size-3.5" />
          </Button>
        </Show>
      </div>
    </div>
  );
}

const savedToken = (saved: SettingsSecretValue): IToken =>
  saved === "" ? { Kind: "cleared" } : { Kind: "saved" };

const SIGNED_IN: Record<DeviceEasAccount["credentialSource"], string> = {
  settings: "the access token saved here",
  env: "EXPO_TOKEN on the server",
  "eas-login": "the server's eas login",
};

const THREAD_PROJECT = "thread-project";
const UNANSWERED = "Could not reach the server.";

type IAccount = "unchecked" | "checking" | IAnswer<DeviceEasAccount>;

export function ExpoHostDialog(
  props: IEditorProps<EasDeviceHostConfig> & {
    /** The check of the saved account, started as the dialog opened. */
    account: Promise<IAnswer<DeviceEasAccount> | undefined>;
  },
) {
  const page = useProvider(DevicesPage);
  const dispatch = useDispatch();
  const host = untrack(() => props.host);
  const [draft, setDraft] = createSignal(host);
  const [token, setToken] = createSignal(savedToken(host.accessToken));
  const [tokenValid, setTokenValid] = createSignal(true);
  const [account, setAccount] = createSignal<IAccount>("checking");
  const { busy, failure, save } = useSaving<EasDeviceHostConfig>(props);
  // An answer counts only for the token it was asked about.
  let latest = 0;
  const show = async (asked: Promise<IAnswer<DeviceEasAccount> | undefined>) => {
    const run = ++latest;
    const answer = (await asked) ?? { Data: null, Error: UNANSWERED };
    if (run === latest) setAccount(answer);
  };
  void show(untrack(() => props.account));
  const forget = () => {
    latest++;
    setAccount("unchecked");
  };
  const checkAccount = () => {
    const held = token();
    setAccount("checking");
    void show(
      dispatch(checkExpoAccount, page, {
        ...(held.Kind === "saved" && !props.isNew ? { hostId: host.id } : {}),
        // Sent empty, a cleared token doesn't fall back to the saved one that saving would drop.
        ...(held.Kind === "saved" ? {} : { accessToken: tokenValue(held, "") }),
      }),
    );
  };
  const signedIn = () => {
    const held = account();
    return typeof held === "string" ? null : held.Data;
  };
  const apps = () => signedIn()?.apps ?? [];
  const status = () => {
    const held = account();
    if (held === "checking") return "Checking the Expo account…";
    if (held === "unchecked") return "Check the Expo account before choosing a project.";
    return held.Data === null
      ? held.Error
      : `Signed in as ${held.Data.signedInAs} with ${SIGNED_IN[held.Data.credentialSource]}.`;
  };
  const next = (): EasDeviceHostConfig => ({
    ...draft(),
    label: draft().label.trim(),
    accessToken: tokenValue(token(), host.accessToken),
  });
  const problem = () => (tokenValid() ? easHostProblem(next()) : BAD_REFERENCE);
  const appName = (id: string) => apps().find((app) => app.id === id)?.fullName ?? id;
  const unlisted = () => {
    const chosen = draft().appId;
    return chosen !== undefined && !apps().some((app) => app.id === chosen) ? chosen : null;
  };
  const limit = (
    field: "maxConcurrentSessions" | "maxSessionMinutes" | "idleMinutes",
    label: string,
    max: number,
  ) => (
    <NumberInput
      label={label}
      min={1}
      max={max}
      value={draft()[field]}
      disabled={busy()}
      onInput={(value) => setDraft((held) => ({ ...held, [field]: value }))}
    />
  );
  return (
    <HostDialog
      title={props.isNew ? "Add Expo host" : "Edit Expo host"}
      description="The environment's server signs in to Expo and starts the sessions. Without a token here it uses EXPO_TOKEN, then its eas login."
      busy={busy()}
      removed={props.removed}
      valid={problem() === null}
      failure={failure()}
      onSubmit={() => void save(next())}
      onClose={props.onClose}
    >
      <TextField
        label="Name"
        required
        value={draft().label}
        disabled={busy()}
        onInput={(label) => setDraft((held) => ({ ...held, label }))}
      />
      <TokenField
        label="Expo access token"
        placeholder="Optional"
        saved={host.accessToken}
        token={token()}
        onChange={(changed) => {
          setToken(changed);
          forget();
        }}
        onValidityChange={(valid) => {
          setTokenValid(valid);
          forget();
        }}
      />
      <div class="flex items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2.5">
        <p role="status" class={`min-w-0 wrap-anywhere ${NOTE}`}>
          {status()}
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          class="shrink-0"
          disabled={busy() || !tokenValid() || account() === "checking"}
          onClick={checkAccount}
        >
          <Show when={account() === "checking"}>
            <Spinner class="size-3" />
          </Show>
          Check account
        </Button>
      </div>
      <div class="space-y-1.5 text-sm">
        <span>Expo project</span>
        <Select
          value={draft().appId ?? THREAD_PROJECT}
          disabled={busy()}
          onValueChange={(value) =>
            setDraft((held) => {
              const { appId: _, ...rest } = held;
              return value === THREAD_PROJECT ? rest : { ...rest, appId: value };
            })
          }
        >
          <SelectTrigger size="sm" aria-label="Expo project">
            <SelectValue>
              {draft().appId === undefined ? "From the thread's project" : appName(draft().appId!)}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value={THREAD_PROJECT}>From the thread's project</SelectItem>
            <Show when={unlisted()}>{(id) => <SelectItem value={id()}>{id()}</SelectItem>}</Show>
            <For each={apps()}>
              {(app) => <SelectItem value={app.id}>{app.fullName}</SelectItem>}
            </For>
          </SelectPopup>
        </Select>
        <p class={NOTE}>
          Sessions bill the project's Expo account. "From the thread's project" reads
          extra.eas.projectId from the project's app config.
        </p>
      </div>
      <div class="grid grid-cols-3 gap-3 text-sm">
        {limit("maxConcurrentSessions", "Sessions at once", 20)}
        {limit("maxSessionMinutes", "Session minutes", 115)}
        {limit("idleMinutes", "Idle minutes", 60)}
      </div>
      <p class={NOTE}>
        Expo Simulators needs a paid Expo account. A session runs for up to 115 minutes and stops
        early when it is idle for the idle minutes, so idle minutes must be less than session
        minutes.
        {props.isNew ? "" : " Saving restarts this host and stops its running sessions."}
      </p>
      <Show when={problem()}>
        {(text) => (
          <p class={ERROR} role="alert">
            {text()}
          </p>
        )}
      </Show>
    </HostDialog>
  );
}

type IIdentity = "unchecked" | "checking" | IAnswer<DeviceSimlockIdentity>;

export function SimlockHostDialog(
  props: IEditorProps<SimlockDeviceHostConfig> & {
    /**
     * The check started as the dialog opened: of the saved token, or for a new host, of the gateway
     * the machine's own agent-device uses.
     */
    identity: Promise<IAnswer<DeviceSimlockIdentity> | undefined>;
  },
) {
  const page = useProvider(DevicesPage);
  const dispatch = useDispatch();
  const host = untrack(() => props.host);
  const isNew = untrack(() => props.isNew);
  const [draft, setDraft] = createSignal(host);
  const [token, setToken] = createSignal(savedToken(host.agentToken));
  const [tokenValid, setTokenValid] = createSignal(true);
  const [identity, setIdentity] = createSignal<IIdentity>(isNew ? "unchecked" : "checking");
  const { busy, failure, save } = useSaving<SimlockDeviceHostConfig>(props);
  let latest = 0;
  const showOpening = async (asked: Promise<IAnswer<DeviceSimlockIdentity> | undefined>) => {
    const answer = await asked;
    if (latest !== 0 || answer === undefined) return;
    if (!isNew) setIdentity(answer);
    else if (answer.Data !== null) {
      const { gatewayUrl } = answer.Data;
      setDraft((held) => ({ ...held, gatewayUrl }));
      setIdentity(answer);
    }
  };
  void showOpening(untrack(() => props.identity));
  const forget = () => {
    latest++;
    setIdentity("unchecked");
  };
  const checkToken = async (held: IToken) => {
    const gatewayUrl = draft().gatewayUrl.trim();
    if (simlockHostProblem({ ...draft(), label: "Simlock", gatewayUrl }) !== null) return;
    const run = ++latest;
    const entered = held.Kind === "new" ? tokenValue(held, "") : "";
    setIdentity("checking");
    const answer = await dispatch(checkSimlockIdentity, page, {
      gatewayUrl,
      ...(entered !== ""
        ? { agentToken: entered }
        : held.Kind === "saved" && !isNew
          ? { hostId: host.id }
          : {}),
    });
    if (run === latest) setIdentity(answer ?? { Data: null, Error: UNANSWERED });
  };
  const next = (): SimlockDeviceHostConfig => ({
    ...draft(),
    label: draft().label.trim(),
    gatewayUrl: draft().gatewayUrl.trim(),
    agentToken: tokenValue(token(), host.agentToken),
  });
  const problem = () => simlockHostProblem(next()) ?? (tokenValid() ? null : BAD_REFERENCE);
  const answered = () => {
    const held = identity();
    return typeof held === "string" ? null : held;
  };
  const status = () => {
    if (identity() === "checking") return "Checking…";
    const held = answered();
    if (held === null) return null;
    if (held.Data === null) return held.Error;
    return held.Data.tokenSource === "env"
      ? `Using this machine's agent-device token (${held.Data.signedInAs}).`
      : `Accepted as ${held.Data.signedInAs}.`;
  };
  const refused = () =>
    answered() !== null && answered()?.Data === null && token().Kind !== "cleared";
  const limit = (
    field: "maxLeases" | "maxLeaseMinutes",
    label: string,
    min: number,
    max: number,
  ) => (
    <NumberInput
      label={label}
      min={min}
      max={max}
      value={draft()[field]}
      disabled={busy()}
      onInput={(value) => setDraft((held) => ({ ...held, [field]: value }))}
    />
  );
  return (
    <HostDialog
      title={isNew ? "Add Simlock host" : "Edit Simlock host"}
      description="The environment's server leases devices from your Simlock gateway and releases them when they close."
      busy={busy()}
      removed={props.removed}
      valid={problem() === null}
      failure={failure()}
      onSubmit={() => void save(next())}
      onClose={props.onClose}
    >
      <TextField
        label="Name"
        required
        value={draft().label}
        disabled={busy()}
        onInput={(label) => setDraft((held) => ({ ...held, label }))}
      />
      <div
        class="space-y-4"
        onFocusOut={() => {
          if (identity() === "unchecked") void checkToken(token());
        }}
      >
        <TextField
          label="Gateway URL"
          required
          value={draft().gatewayUrl}
          disabled={busy()}
          placeholder="https://gateway.example.ts.net:4700"
          onInput={(gatewayUrl) => {
            setDraft((held) => ({ ...held, gatewayUrl }));
            forget();
          }}
        />
        <TokenField
          label="Agent token"
          saved={host.agentToken}
          token={token()}
          onChange={(changed, state) => {
            setToken(changed);
            forget();
            if (state === "done") void checkToken(changed);
          }}
          onValidityChange={setTokenValid}
        />
      </div>
      <Show when={status()}>
        {(text) => (
          <p role="status" class={`wrap-anywhere ${refused() ? ERROR : NOTE}`}>
            {text()}
          </p>
        )}
      </Show>
      <p class={NOTE}>
        Leases, drives, and streams devices. Create one with{" "}
        <code>simlock --gateway token create --role agent</code>, or leave it blank to add it later.
        A blank token uses the machine's <code>AGENT_DEVICE_DAEMON_AUTH_TOKEN</code> when its{" "}
        <code>AGENT_DEVICE_DAEMON_BASE_URL</code> is this gateway.
      </p>
      <div class="grid grid-cols-2 gap-3 text-sm">
        {limit("maxLeases", "Devices at once", 1, 20)}
        {limit("maxLeaseMinutes", "Lease minutes", 5, 240)}
      </div>
      <p class={NOTE}>
        A lease ends after the lease minutes even while in use.
        {isNew ? "" : " Saving restarts this host, which releases its devices."}
      </p>
      <Show when={draft().gatewayUrl !== "" && problem()}>
        {(text) => (
          <p class={ERROR} role="alert">
            {text()}
          </p>
        )}
      </Show>
    </HostDialog>
  );
}
