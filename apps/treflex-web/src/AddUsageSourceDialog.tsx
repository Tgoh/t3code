// Follows apps/web/src/components/settings/AddUsageLimitSourceDialog.tsx.
import { createSignal, createUniqueId, Show } from "solid-js";
import { useDispatch, useProvider } from "treflex-solid";

import Environment from "./Environment";
import type { IWireSettingsPatch } from "./Infrastructure/settings";
import { SecretSourceInput, useSecretSources } from "./SecretSourceInput";
import { trySettings } from "./Settings";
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
import { Spinner } from "./ui/Spinner";
import {
  canAddUsageSource,
  type IUsageSourceDraft,
  type IUsageSourceKind,
  type IUsageSources,
  newUsageSource,
  usageSourceId,
} from "./usageSources";

const FIELD = "grid gap-1.5";

export default function AddUsageSourceDialog(props: {
  kind: IUsageSourceKind;
  sources: IUsageSources;
  environmentLabel: string;
  onClose: () => void;
}) {
  const id = createUniqueId();
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const secretSources = useSecretSources();
  const [url, setUrl] = createSignal("");
  const [key, setKey] = createSignal<IUsageSourceDraft["Key"]>("");
  const [label, setLabel] = createSignal("");
  const [keyValid, setKeyValid] = createSignal(true);
  const [saving, setSaving] = createSignal(false);
  const [refusal, setRefusal] = createSignal<string | null>(null);
  const http = () => props.kind === "http";
  const draft = (): IUsageSourceDraft => ({
    Kind: props.kind,
    Url: url(),
    Key: key(),
    Label: label(),
  });
  const canSave = () => keyValid() && canAddUsageSource(draft()) && !saving();
  const save = async () => {
    if (!canSave()) return;
    const source = newUsageSource(draft());
    setSaving(true);
    setRefusal(null);
    const answer = await dispatch(trySettings, environment, {
      usageLimitSources: { [usageSourceId(source.kind, source.url, props.sources)]: source },
    } as IWireSettingsPatch);
    setSaving(false);
    if (answer === null) props.onClose();
    else setRefusal(answer ?? "The source was not saved. Try again.");
  };
  const keyLabel = () => (http() ? "Bearer token (optional)" : "Management key");
  return (
    <Dialog
      keepsOnOutsidePress
      onClose={() => {
        if (!saving()) props.onClose();
      }}
    >
      <DialogPopup size="md" initialFocus={focusInput} showCloseButton={!saving()}>
        <form
          class="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {http() ? "Add an HTTP quota source" : "Add a CLIProxyAPI hub"}
            </DialogTitle>
            <DialogDescription>
              {http()
                ? `Read quotas from an endpoint on ${props.environmentLabel}.`
                : `Show the quota of every Codex, Claude, and Grok account the hub pools, next to the providers on ${props.environmentLabel}. The key stays on that server.`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div class={FIELD}>
              <Label for={`${id}-url`}>{http() ? "Endpoint URL" : "Hub URL"}</Label>
              <Input
                id={`${id}-url`}
                placeholder="https://hub.example.ts.net:8318"
                autocapitalize="off"
                autocomplete="off"
                spellcheck="false"
                disabled={saving()}
                value={url()}
                onInput={(event) => setUrl(event.currentTarget.value)}
              />
            </div>
            <div class={FIELD}>
              <Label for={`${id}-key`}>{keyLabel()}</Label>
              <SecretSourceInput
                id={`${id}-key`}
                size="default"
                label={keyLabel()}
                value={key()}
                configured={false}
                sources={secretSources()}
                onInput={setKey}
                onSecretChange={(secret) => setKey(secret ?? "")}
                onValidityChange={setKeyValid}
              />
            </div>
            <div class={FIELD}>
              <Label for={`${id}-label`}>Label (optional)</Label>
              <Input
                id={`${id}-label`}
                placeholder="Defaults to the hub's host name"
                disabled={saving()}
                value={label()}
                onInput={(event) => setLabel(event.currentTarget.value)}
              />
            </div>
            <Show when={refusal()}>
              {(text) => (
                <p role="alert" class="m-0 text-sm text-destructive wrap-anywhere">
                  {text()}
                </p>
              )}
            </Show>
          </DialogPanel>
          <DialogFooter variant="bare">
            <DialogClose variant="outline" disabled={saving()}>
              Cancel
            </DialogClose>
            <Button type="submit" disabled={!canSave()}>
              <Show when={saving()}>
                <Spinner />
              </Show>
              {http() ? "Add source" : "Add hub"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
