// Follows SecretsSettings.tsx and SecretProviderDialog.tsx in apps/web/src/components/settings.
import {
  AuthProvidersManageScope,
  type SecretProviderConfig,
  type SecretProviderId,
  type ServerSettings,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { createSignal, createUniqueId, For, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { Plus } from "./icons";
import type { IWireSettingsPatch } from "./Infrastructure/settings";
import { machineName } from "./MaintenancePage";
import { OnePasswordIcon } from "./onePasswordIcon";
import { RedactedText } from "./RedactedText";
import {
  type IProviderDraft,
  onePasswordAccount,
  providerFromDraft,
  secretProviderUses,
} from "./secretProviders";
import { saveServerSettings } from "./Settings";
import { SECRET_PROVIDERS_ID } from "./settingsPages";
import { SettingsRowFrame, SettingsSection } from "./SettingsView";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/AlertDialog";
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
import { Label } from "./ui/Label";
import { Presence } from "./ui/Presence";

interface IProvider {
  Id: SecretProviderId;
  Config: SecretProviderConfig;
}

export function SecretsSettings() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const [editing, setEditing] = createSignal<{ Existing: IProvider | null } | null>(null);
  const [removing, setRemoving] = createSignal<IProvider | null>(null);
  const config = () => environmentState().Replica.Config;
  const settings = () => config()?.settings as unknown as ServerSettings | undefined;
  const providers = (): IProvider[] =>
    Object.entries(settings()?.secretProviders ?? {}).map(([id, held]) => ({
      Id: id as SecretProviderId,
      Config: held,
    }));
  // The server asks the same permission for these as for provider settings.
  const canEdit = () => sessionGrantsScope(environmentState().Session, AuthProvidersManageScope);
  const save = (id: SecretProviderId, value: SecretProviderConfig | null) =>
    void dispatch(saveServerSettings, environment, {
      secretProviders: { [id]: value },
    } as unknown as IWireSettingsPatch);
  const note = () => {
    if (config() === null || config() === undefined) return "Loading settings…";
    return config()!.secretProviderSettings === true
      ? null
      : `Update T3 Code on ${machineName(environmentState())} to manage its secret providers.`;
  };
  return (
    <div data-setting-id={SECRET_PROVIDERS_ID}>
      <SettingsSection
        title="Secret providers"
        action={
          <Show when={note() === null && canEdit()}>
            <Button size="xs" variant="outline" onClick={() => setEditing({ Existing: null })}>
              <Plus class="size-3" aria-hidden="true" />
              Add provider
            </Button>
          </Show>
        }
      >
        <Show
          when={note() === null}
          fallback={<p class="px-4 py-3 text-sm text-muted-foreground">{note()}</p>}
        >
          <For
            each={providers()}
            keyed={(provider) => provider.Id}
            fallback={
              <SettingsRowFrame
                title="No secret providers configured."
                description="Add a 1Password account, then pick it as the source of a provider variable or a source control token."
              />
            }
          >
            {(provider) => (
              <ProviderRow
                provider={provider()}
                canEdit={canEdit()}
                onEdit={() => setEditing({ Existing: provider() })}
                onRemove={() => setRemoving(provider())}
              />
            )}
          </For>
        </Show>
      </SettingsSection>
      <Presence when={editing()}>
        {(held) => (
          <ProviderDialog
            existing={held().Existing}
            machine={machineName(environmentState())}
            taken={new Set(providers().map(({ Id }) => Id))}
            onSave={save}
            onClose={() => setEditing(null)}
          />
        )}
      </Presence>
      <Presence when={removing()}>
        {(held) => (
          <RemoveDialog
            label={held().Config.label}
            uses={secretProviderUses(settings()!, held().Id).map((use) => use.Label)}
            onRemove={() => save(held().Id, null)}
            onClose={() => setRemoving(null)}
          />
        )}
      </Presence>
    </div>
  );
}

function ProviderRow(props: {
  provider: IProvider;
  canEdit: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const account = () => onePasswordAccount(props.provider.Config);
  return (
    <SettingsRowFrame
      title={
        <span class="flex min-w-0 items-center gap-2">
          <Show when={account()}>
            <OnePasswordIcon class="size-4.5 shrink-0 text-foreground/80" />
          </Show>
          <span class="min-w-0 wrap-anywhere">{props.provider.Config.label}</span>
        </span>
      }
      description={
        <Show when={account()} fallback={`Unsupported provider (${props.provider.Config.kind})`}>
          {(name) => (
            <span class="flex min-w-0 items-center gap-1">
              <span class="shrink-0">1Password ·</span>
              <RedactedText
                value={name()}
                label="Toggle account visibility"
                revealTip="Click to reveal account"
                hideTip="Click to hide account"
              />
            </span>
          )}
        </Show>
      }
      control={
        <Show when={props.canEdit}>
          <div class="flex items-center gap-1">
            <Show when={account()}>
              <Button
                size="xs"
                variant="ghost"
                aria-label={`Edit ${props.provider.Config.label}`}
                onClick={props.onEdit}
              >
                Edit
              </Button>
            </Show>
            <Button
              size="xs"
              variant="ghost"
              aria-label={`Remove ${props.provider.Config.label}`}
              onClick={props.onRemove}
            >
              Remove
            </Button>
          </div>
        </Show>
      }
    />
  );
}

function ProviderDialog(props: {
  existing: IProvider | null;
  machine: string;
  taken: ReadonlySet<string>;
  onSave: (id: SecretProviderId, config: SecretProviderConfig) => void;
  onClose: () => void;
}) {
  const id = createUniqueId();
  const saved = untrack(() => props.existing?.Config ?? null);
  const [draft, setDraft] = createSignal<IProviderDraft>({
    Name: saved?.label ?? "",
    Account: saved === null ? "" : (onePasswordAccount(saved) ?? ""),
  });
  const [submitted, setSubmitted] = createSignal(false);
  const result = () => providerFromDraft(draft(), props.taken, props.existing?.Id ?? null);
  const issues = () => {
    const held = result();
    return submitted() && "Issues" in held ? held.Issues : {};
  };
  const save = (event: SubmitEvent) => {
    event.preventDefault();
    setSubmitted(true);
    const held = result();
    if ("Issues" in held) return;
    props.onSave(held.Id, held.Config);
    props.onClose();
  };
  const field = (
    key: keyof IProviderDraft,
    label: string,
    more: { placeholder: string; maxlength: number },
  ) => (
    <>
      <Label for={`${id}-${key}`}>{label}</Label>
      <Input
        id={`${id}-${key}`}
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        {...more}
        value={draft()[key]}
        onInput={(event) => {
          const text = event.currentTarget.value;
          setDraft((held) => ({ ...held, [key]: text }));
        }}
        aria-invalid={issues()[key] === undefined ? undefined : "true"}
        aria-describedby={issues()[key] === undefined ? undefined : `${id}-${key}-error`}
      />
      <Show when={issues()[key]}>
        {(issue) => (
          <p id={`${id}-${key}-error`} role="alert" class="text-xs text-destructive">
            {issue()}
          </p>
        )}
      </Show>
    </>
  );
  return (
    <Dialog onClose={props.onClose}>
      <DialogPopup class="max-w-md" initialFocus={focusInput}>
        <form class="flex min-h-0 flex-col" onSubmit={save}>
          <DialogHeader>
            <DialogTitle>
              {props.existing === null
                ? "Add a 1Password provider"
                : `Edit ${props.existing.Config.label}`}
            </DialogTitle>
            <DialogDescription>
              Settings on {props.machine} can read values from it by name. Values are read with the
              op CLI on that server when they're needed.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div class="grid gap-1.5">
              {field("Name", "Name", { placeholder: "Personal", maxlength: 64 })}
            </div>
            <div class="grid gap-1.5">
              {field("Account", "Account", { placeholder: "my.1password.com", maxlength: 253 })}
              <p class="text-xs text-muted-foreground">
                The account shorthand, sign-in address without https://, or ID that op account list
                shows.
              </p>
            </div>
          </DialogPanel>
          <DialogFooter variant="bare">
            <DialogClose variant="outline">Cancel</DialogClose>
            <Button type="submit" disabled={Object.keys(issues()).length > 0}>
              {props.existing === null ? "Add provider" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function RemoveDialog(props: {
  label: string;
  uses: string[];
  onRemove: () => void;
  onClose: () => void;
}) {
  return (
    <AlertDialog onClose={props.onClose}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {props.label}?</AlertDialogTitle>
          <AlertDialogDescription>
            {props.uses.length === 0
              ? `Nothing reads from ${props.label}. The secrets themselves are untouched.`
              : `These read from ${props.label} and will be unset. The secrets themselves are untouched.`}
          </AlertDialogDescription>
          <Show when={props.uses.length > 0}>
            <ul class="max-h-48 list-disc space-y-0.5 overflow-y-auto ps-5 text-sm wrap-anywhere">
              <For each={props.uses}>{(use) => <li>{use}</li>}</For>
            </ul>
          </Show>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose variant="outline">Cancel</AlertDialogClose>
          <Button
            variant="destructive"
            onClick={() => {
              props.onRemove();
              props.onClose();
            }}
          >
            Remove provider
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
