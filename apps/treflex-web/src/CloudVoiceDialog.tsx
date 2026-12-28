// Follows CloudVoiceConfiguration.tsx and OpenRouterSignIn.tsx in
// apps/web/src/components/settings.
import type { JSX } from "@solidjs/web";
import {
  AuthOrchestrationOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  CLOUD_SPEECH_LABELS,
  CLOUD_SPEECH_PROVIDER_NAMES,
  CloudSpeechApiKey,
  type CloudSpeechProvider,
  DEFAULT_OPENROUTER_TRANSCRIPTION_MODEL,
  isSecretReference,
  type SecretReference,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { cloudSpeechDisclosure } from "@t3tools/shared/speechCopy";
import * as Schema from "effect/Schema";
import {
  createSignal,
  createUniqueId,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
  untrack,
} from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import {
  checkSignIn,
  CloudSetup,
  finishSignIn,
  loadCloudKeys,
  newCloudSetup,
  saveCloudKey,
  startSignIn,
} from "./CloudVoice";
import { pickCloudVoice } from "./Dictation";
import Environment from "./Environment";
import { GeneratorIcon } from "./GeneratorIcon";
import { SecretSourceInput, useSecretSources } from "./SecretSourceInput";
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
import { Label } from "./ui/Label";

const NOTE = "m-0 text-sm text-muted-foreground";
const FAILURE = "m-0 text-sm text-destructive wrap-anywhere";

const isApiKey = Schema.is(CloudSpeechApiKey);

/** Focuses its field when it appears, which is after the dialog has placed its own first focus. */
function FieldForm(props: {
  id: string;
  focuses: boolean;
  onSubmit: () => void;
  children: JSX.Element;
}) {
  let form!: HTMLFormElement;
  onSettled(() => {
    if (props.focuses) focusInput(form)?.focus();
  });
  return (
    <form
      ref={form}
      id={props.id}
      class="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        props.onSubmit();
      }}
    >
      {props.children}
    </form>
  );
}

/** Asks before dictation may go to a cloud service, and manages the key the server uses for it. */
export default function CloudVoiceDialog(props: {
  provider: CloudSpeechProvider;
  /** Dictation already goes to this service. */
  active: boolean;
  onClose: () => void;
}) {
  const provider = untrack(() => props.provider);
  const name = CLOUD_SPEECH_LABELS[provider];
  const company = CLOUD_SPEECH_PROVIDER_NAMES[provider];
  const routed = provider === "openrouter";
  const id = createUniqueId();
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const setup = useProvider(CloudSetup, newCloudSetup);
  const setupState = useEntity(setup);
  const dispatch = useDispatch();
  const secretSources = useSecretSources();
  onSettled(() => void dispatch(loadCloudKeys, setup));

  const label = () => environmentState().Label;
  const grants = (scope: Parameters<typeof sessionGrantsScope>[1]) =>
    sessionGrantsScope(environmentState().Session, scope);
  const canManage = () => grants(AuthSettingsWriteScope);
  const sources = () => (grants(AuthProvidersManageScope) ? secretSources() : []);
  const stored = (): SecretReference | null => {
    const held = environmentState().Replica.Config?.settings.cloudSpeechCredentials[provider];
    return isSecretReference(held) && sources().some((source) => source.id === held.provider)
      ? held
      : null;
  };
  const [draft, setDraft] = createSignal<string | SecretReference | null>(null);
  const [referenceValid, setReferenceValid] = createSignal(true);
  const [removing, setRemoving] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [failed, setFailed] = createSignal(false);

  const value = () => draft() ?? stored() ?? "";
  const typed = () => {
    const held = value();
    return typeof held === "string" ? held.trim() : "";
  };
  /** What there is to save: null where nothing new was entered, or it can't be a key. */
  const credential = (): string | SecretReference | null => {
    const held = draft();
    if (held === null || !referenceValid()) return null;
    if (typeof held !== "string") return held;
    return isApiKey(typed()) ? typed() : null;
  };
  const saved = () => setupState().Keys?.[provider];
  const editsKey = () => canManage() && (routed || props.active || saved() === false);
  const blocked = () => !referenceValid() || (typed() !== "" && credential() === null);
  const canSubmit = () =>
    !busy() &&
    !blocked() &&
    (credential() !== null || (routed && saved() === true && !props.active));

  const enable = () =>
    dispatch(
      pickCloudVoice,
      environment,
      provider,
      routed ? DEFAULT_OPENROUTER_TRANSCRIPTION_MODEL : null,
    );
  const save = async (key: string | SecretReference | null) => {
    if (busy() || !canManage()) return;
    const enables = key !== null && !props.active;
    setFailed(false);
    setBusy(true);
    const done = await dispatch(saveCloudKey, setup, provider, key);
    if (done === true) {
      if (enables) await enable();
      props.onClose();
      return;
    }
    setBusy(false);
    setFailed(true);
  };
  const use = async () => {
    if (!props.active) await enable();
    props.onClose();
  };
  const submit = () => {
    if (!canSubmit()) return;
    const key = credential();
    void (key === null ? use() : save(key));
  };

  const title = () => {
    if (removing()) return `Remove the ${company} key?`;
    return props.active ? `Manage ${company} key` : `Use ${name} for dictation?`;
  };
  const about = () => {
    if (removing()) return `Everyone using ${name} for dictation on ${label()} will lose access.`;
    return props.active && !routed
      ? `Anyone with dictation access to ${label()} can use this API key.`
      : cloudSpeechDisclosure(provider, label());
  };
  const keyNote = () => {
    if (referenceValid() && blocked()) return "Enter an API key, not a URL or secret reference.";
    if (props.active && !routed) return "Updating the key keeps dictation enabled.";
    return routed && saved() ? "Leave blank to keep the saved key." : null;
  };

  return (
    <Dialog
      keepsOnOutsidePress
      onClose={() => {
        if (!busy()) props.onClose();
      }}
    >
      <DialogPopup size="md" showCloseButton={!busy()}>
        <DialogHeader>
          <DialogTitle>{title()}</DialogTitle>
          <DialogDescription>{about()}</DialogDescription>
        </DialogHeader>
        <Show when={!removing()}>
          <DialogPanel>
            <Switch
              fallback={
                <p class={NOTE} role="status">
                  Checking for an API key…
                </p>
              }
            >
              <Match when={!grants(AuthOrchestrationOperateScope)}>
                <p class={NOTE}>{`Connect to ${label()} with dictation access to continue.`}</p>
              </Match>
              <Match when={setupState().KeysFailed}>
                <div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void dispatch(loadCloudKeys, setup)}
                  >
                    Retry loading API key
                  </Button>
                </div>
              </Match>
              <Match when={setupState().Keys !== null && saved() === undefined}>
                <p class={NOTE}>{`Update ${label()} to use ${name} dictation.`}</p>
              </Match>
              <Match when={saved() !== undefined && editsKey()}>
                <div class="grid gap-2">
                  <Show when={routed}>
                    <CloudSetup value={setup}>
                      <SignInRows disabled={busy()} onSignedIn={() => void use()} />
                    </CloudSetup>
                  </Show>
                  <FieldForm id={id} focuses={!routed} onSubmit={submit}>
                    <Show when={!routed}>
                      <Label for={`${id}-key`}>API key</Label>
                    </Show>
                    <SecretSourceInput
                      id={`${id}-key`}
                      size="default"
                      label={`${company} API key`}
                      value={value()}
                      configured={saved() === true}
                      sources={sources()}
                      placeholder="Enter API key"
                      onInput={setDraft}
                      onSecretChange={(secret) => setDraft(secret ?? "")}
                      onValidityChange={setReferenceValid}
                    />
                    <Show when={keyNote()}>{(text) => <p class={NOTE}>{text()}</p>}</Show>
                  </FieldForm>
                </div>
              </Match>
              <Match when={saved() === false}>
                <p class={NOTE}>{`Ask an administrator on ${label()} to add an API key.`}</p>
              </Match>
              <Match when={saved() === true}>
                <p class={NOTE}>
                  {routed
                    ? `Uses the API key saved on ${label()}. This choice applies only to this device.`
                    : "This choice applies only to this device. Choose Off to stop sharing."}
                </p>
              </Match>
            </Switch>
          </DialogPanel>
        </Show>
        <Show when={failed()}>
          <p class={`${FAILURE} px-6`} role="alert">
            Couldn’t save this change. Check your connection and try again.
          </p>
        </Show>
        <DialogFooter>
          <Show when={canManage() && saved() === true && (props.active || routed) && !removing()}>
            <div class="sm:mr-auto">
              <Button
                size="sm"
                variant="ghost"
                disabled={busy()}
                onClick={() => {
                  setFailed(false);
                  setRemoving(true);
                }}
              >
                Remove key…
              </Button>
            </div>
          </Show>
          <Button size="sm" variant="outline" disabled={busy()} onClick={() => props.onClose()}>
            Cancel
          </Button>
          <Switch>
            <Match when={removing()}>
              <Button
                size="sm"
                variant="destructive"
                disabled={busy()}
                onClick={() => void save(null)}
              >
                Remove key
              </Button>
            </Match>
            <Match when={saved() !== undefined && editsKey()}>
              <Button type="submit" form={id} size="sm" disabled={!canSubmit()}>
                {props.active ? (routed ? "Save" : "Save key") : "Save and enable"}
              </Button>
            </Match>
            <Match when={saved() === true && !props.active}>
              <Button size="sm" onClick={() => void use()}>
                {`Use ${name}`}
              </Button>
            </Match>
          </Switch>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/**
 * Signs in with OpenRouter, which makes a key for the server. OpenRouter returns to the server
 * where it can reach it; otherwise it shows a code to paste here.
 */
function SignInRows(props: { disabled: boolean; onSignedIn: () => void }) {
  const id = createUniqueId();
  const setup = useProvider(CloudSetup);
  const setupState = useEntity(setup);
  const dispatch = useDispatch();
  const starting = useInFlight(startSignIn, () => setupState());
  const [code, setCode] = createSignal("");
  const waiting = () => setupState().SignIn !== null;

  // OpenRouter finishes in another tab, so coming back here is when it may have.
  const check = async () => {
    const signIn = setupState().SignIn;
    if (signIn === null || signIn.PasteCode || document.visibilityState !== "visible") return;
    if ((await dispatch(checkSignIn, setup)) === true) props.onSignedIn();
  };
  const onReturn = () => void check();
  window.addEventListener("focus", onReturn);
  document.addEventListener("visibilitychange", onReturn);
  onCleanup(() => {
    window.removeEventListener("focus", onReturn);
    document.removeEventListener("visibilitychange", onReturn);
  });

  const finish = async () => {
    const pasted = code().trim();
    if (pasted === "") return;
    if ((await dispatch(finishSignIn, setup, pasted)) === true) props.onSignedIn();
  };
  return (
    <div class="grid gap-3">
      <Show
        when={setupState().SignIn?.PasteCode === true}
        fallback={
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <Button
              variant="outline"
              disabled={props.disabled || starting()}
              onClick={() => void dispatch(startSignIn, setup)}
            >
              <GeneratorIcon brand="openrouter" size={16} />
              {waiting() ? "Sign in again" : "Sign in with OpenRouter"}
            </Button>
            <Show when={waiting()}>
              <p class={NOTE} role="status">
                Finish signing in on OpenRouter, then come back here.
              </p>
            </Show>
          </div>
        }
      >
        <FieldForm id={`${id}-finish`} focuses onSubmit={() => void finish()}>
          <Label for={`${id}-code`}>Code from OpenRouter</Label>
          <div class="flex gap-2">
            <Input
              id={`${id}-code`}
              data-broadcast-field
              autocomplete="off"
              spellcheck="false"
              value={code()}
              disabled={props.disabled}
              onInput={(event) => setCode(event.currentTarget.value)}
            />
            <Button
              type="submit"
              variant="outline"
              disabled={props.disabled || code().trim() === ""}
            >
              Finish
            </Button>
          </div>
        </FieldForm>
      </Show>
      <Show when={setupState().SignInError}>
        {(text) => (
          <p class={FAILURE} role="alert">
            {text()}
          </p>
        )}
      </Show>
      <p class="m-0 flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
        or paste an API key
      </p>
    </div>
  );
}
