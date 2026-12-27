// Follows apps/web/src/components/settings/SecretSourceInput.tsx.
import {
  configuredSecretSources,
  secretRequestReference,
  type SecretRequestSource,
} from "@t3tools/client-runtime/secret-request";
import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  isSecretReference,
  type SecretReference,
  type ServerSettings,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { createMemo, createSignal, createUniqueId, For, Match, Show, Switch } from "solid-js";
import { action, attempt, open, type OpenGenerator } from "treflex";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment, { type IEnvironment } from "./Environment";
import { Check, KeyRound, RefreshCw, TriangleAlert, Type } from "./icons";
import { checkSecretEffect } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { OnePasswordIcon } from "./onePasswordIcon";
import { SecretInput } from "./SecretInput";
import { Button } from "./ui/Button";
import { DraftInput } from "./ui/DraftInput";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";
import { Spinner } from "./ui/Spinner";

const TYPED = "__stored__";
const SOURCE_ICON = "size-3.5 shrink-0";

/** Asks the server to read a secret, and answers with why it couldn't, or null once it did. */
export const checkSecret = action(function* checkSecret(
  draft: IEnvironment,
  source: SecretReference,
): OpenGenerator<string | null> {
  const [failure, detail] = yield* attempt(
    open(checkSecretEffect({ EnvironmentId: draft.EnvironmentId, Source: source })),
    ServerError,
  );
  return failure ? "Could not reach the server" : detail;
});

/** The secret providers a setting can read from; none where the server can't read references. */
export function useSecretSources(): () => readonly SecretRequestSource[] {
  const environmentState = useEntity(useProvider(Environment));
  return createMemo(() => {
    const config = environmentState().Replica.Config;
    return config?.featureFlags?.secretProviders === true && config.secretReferences === true
      ? configuredSecretSources(
          config.settings.secretProviders as unknown as ServerSettings["secretProviders"],
        )
      : [];
  });
}

function SecretSourceSelect(props: {
  value: string | null;
  sources: readonly SecretRequestSource[];
  label: string;
  size: "sm" | "default";
  onValueChange: (provider: string | null) => void;
}) {
  const chosen = () => props.sources.find((source) => source.id === props.value);
  const unknown = () => (chosen() === undefined ? props.value : null);
  const title = () => (props.value === null ? "Value" : (chosen()?.label ?? props.value));
  return (
    <Select
      value={props.value ?? TYPED}
      onValueChange={(next) => props.onValueChange(next === TYPED ? null : next)}
    >
      <SelectTrigger
        size={props.size}
        class="w-auto min-w-0 shrink-0"
        aria-label={`${props.label} source`}
        title={title()}
      >
        <SelectValue>
          <Switch fallback={<OnePasswordIcon class={SOURCE_ICON} />}>
            <Match when={props.value === null}>
              <Type class={SOURCE_ICON} />
            </Match>
            <Match when={unknown() !== null}>
              <KeyRound class={SOURCE_ICON} />
            </Match>
          </Switch>
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="start" alignItemWithTrigger={false}>
        <SelectItem value={TYPED}>
          <span class="flex min-w-0 items-center gap-1.5">
            <Type class={SOURCE_ICON} />
            <span class="truncate">Value</span>
          </span>
        </SelectItem>
        <For each={props.sources}>
          {(source) => (
            <SelectItem value={source.id}>
              <span class="flex min-w-0 items-center gap-1.5">
                <OnePasswordIcon class={SOURCE_ICON} />
                <span class="truncate">{source.label}</span>
              </span>
            </SelectItem>
          )}
        </For>
        <Show when={unknown()}>
          {(id) => (
            <SelectItem value={id()}>
              <span class="flex min-w-0 items-center gap-1.5">
                <KeyRound class={SOURCE_ICON} />
                <span class="truncate">{id()}</span>
              </span>
            </SelectItem>
          )}
        </Show>
      </SelectPopup>
    </Select>
  );
}

const keyOf = (secret: SecretReference) => `${secret.provider}\u0000${secret.reference}`;

type ICheck = { Key: string; Status: "checking" | "resolved" } | { Key: string; Failed: string };

/** Tries the reference now, so a typo shows here and not when something needs the secret. */
function SecretCheckButton(props: { secret: SecretReference; label: string }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const [held, setHeld] = createSignal<ICheck | null>(null);
  const check = () => (held()?.Key === keyOf(props.secret) ? held() : null);
  const failed = () => {
    const now = check();
    return now !== null && "Failed" in now ? now.Failed : null;
  };
  const status = () => {
    const now = check();
    return now !== null && "Status" in now ? now.Status : null;
  };
  const supported = () =>
    environmentState().Replica.Config?.environment.capabilities.secretSourceCheck === true;
  const allowed = () =>
    sessionGrantsScope(environmentState().Session, AuthSettingsWriteScope) &&
    sessionGrantsScope(environmentState().Session, AuthProvidersManageScope);
  const tip = () => {
    if (!allowed()) return "You cannot check secrets on this environment";
    if (status() === "checking") return "Checking the secret";
    if (status() === "resolved") return "Secret resolved";
    return failed() ?? "Check that the secret resolves";
  };
  const run = async () => {
    const pending: ICheck = { Key: keyOf(props.secret), Status: "checking" };
    setHeld(pending);
    const detail = await dispatch(checkSecret, environment, props.secret);
    const next: ICheck =
      detail === null
        ? { Key: pending.Key, Status: "resolved" }
        : { Key: pending.Key, Failed: detail ?? "Could not reach the server" };
    setHeld((now) => (now === pending ? next : now));
  };
  return (
    <Show when={supported()}>
      <span class="inline-flex" data-tip={tip()}>
        <Button
          type="button"
          size="icon-micro"
          variant="ghost-muted"
          disabled={!allowed() || status() === "checking"}
          onClick={() => void run()}
          aria-label={
            failed() !== null
              ? `Check ${props.label} failed: ${failed()}`
              : status() === "resolved"
                ? `Check ${props.label} resolved`
                : `Check ${props.label}`
          }
        >
          <Switch fallback={<RefreshCw />}>
            <Match when={status() === "checking"}>
              <Spinner />
            </Match>
            <Match when={status() === "resolved"}>
              <Check class="text-success-foreground" />
            </Match>
            <Match when={failed() !== null}>
              <TriangleAlert class="text-destructive" />
            </Match>
          </Switch>
        </Button>
      </span>
    </Show>
  );
}

/**
 * A secret typed in here, or read from a secret provider where one is set up. As in `SecretInput`,
 * a typed value reaches `onInput` as it's typed, or `onCommit` once it's done.
 */
export function SecretSourceInput(props: {
  id: string;
  label: string;
  value: string | SecretReference;
  /** A typed value is stored. */
  configured: boolean;
  sources: readonly SecretRequestSource[];
  onInput?: (text: string) => void;
  onCommit?: (text: string) => void;
  /** Null once a reference is cleared. */
  onSecretChange: (secret: SecretReference | null) => void;
  /** Whether the field can be saved: not while a provider is picked without a reference for it. */
  onValidityChange?: (valid: boolean) => void;
  placeholder?: string | undefined;
  /** Small by default, as in a settings row. */
  size?: "sm" | "default";
}) {
  const size = () => props.size ?? "sm";
  // A provider picked here applies only once there's a reference for it.
  const [picked, setPicked] = createSignal<string | null>(null);
  const [rejected, setRejected] = createSignal<string | null>(null);
  const errorId = createUniqueId();
  const secret = () => (isSecretReference(props.value) ? props.value : null);
  const provider = () => picked() ?? secret()?.provider ?? null;
  const source = () => props.sources.find((entry) => entry.id === provider());
  const reference = () => {
    const held = secret();
    return held !== null && held.provider === provider() ? held.reference : "";
  };
  const settled = () => (picked() === null && rejected() === null ? secret() : null);
  const pick = (next: string | null) => {
    setRejected(null);
    setPicked(next === secret()?.provider ? null : next);
    props.onValidityChange?.(next === null || next === secret()?.provider);
    if (next === null && secret() !== null) props.onSecretChange(null);
  };
  const commit = (text: string) => {
    if (text.trim() === "") {
      const clears = picked() === null && secret() !== null;
      setRejected(null);
      props.onValidityChange?.(clears);
      if (clears) props.onSecretChange(null);
      return;
    }
    const from = source();
    const next = from && secretRequestReference(from, text);
    props.onValidityChange?.(next !== undefined);
    if (next === undefined) {
      setRejected(text);
      return;
    }
    setRejected(null);
    setPicked(null);
    props.onSecretChange(next);
  };
  return (
    <div class="flex min-w-0 flex-1 items-start gap-1.5">
      <Show when={props.sources.length > 0 || provider() !== null}>
        <SecretSourceSelect
          value={provider()}
          sources={props.sources}
          label={props.label}
          size={size()}
          onValueChange={pick}
        />
      </Show>
      <Show
        when={provider() !== null}
        fallback={
          <SecretInput
            id={props.id}
            size={size()}
            class="min-w-0 flex-1"
            aria-label={props.label}
            configured={props.configured}
            placeholder={props.placeholder}
            value={typeof props.value === "string" ? props.value : ""}
            {...(props.onInput
              ? {
                  onInput: (event: InputEvent & { currentTarget: HTMLInputElement }) =>
                    props.onInput?.(event.currentTarget.value),
                }
              : {})}
            {...(props.onCommit ? { onCommit: props.onCommit } : {})}
          />
        }
      >
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <div class="flex min-w-0 items-center gap-1.5">
            <DraftInput
              id={props.id}
              size={size()}
              font="mono"
              class="min-w-0 flex-1"
              value={rejected() ?? reference()}
              onCommit={commit}
              autocomplete="off"
              spellcheck="false"
              placeholder={source()?.referencePlaceholder}
              aria-label={`${props.label} reference`}
              aria-invalid={rejected() !== null ? "true" : undefined}
              aria-describedby={rejected() !== null ? errorId : undefined}
            />
            <Show when={settled()}>
              {(held) => <SecretCheckButton secret={held()} label={props.label} />}
            </Show>
          </div>
          <Show when={rejected() !== null}>
            <p id={errorId} role="alert" class="text-2xs text-destructive">
              {source()?.invalidReferenceMessage ?? "Enter a valid secret reference."}
            </p>
          </Show>
        </div>
      </Show>
    </div>
  );
}
