// Follows apps/web/src/components/settings/CustomModelEditor.tsx.
import type { ModelCapabilities } from "@t3tools/contracts";
import { createSignal, createUniqueId, For, onSettled, Show, untrack } from "solid-js";

import {
  copiedOptions,
  draftedModel,
  draftProblem,
  emptyChoice,
  emptyOption,
  type IChoiceDraft,
  type IModelDraft,
  type IOptionDraft,
  type IOptionPreset,
  modelDraft,
  OPTION_PRESETS,
  presetChoices,
  presetOption,
} from "./customModelEditor";
import { Plus, X } from "./icons";
import type { CustomModelDefinition } from "./providerSettings";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";
import { Switch } from "./ui/Switch";

const CUSTOM = "__custom__";
const NOTHING = "__none__";

export interface ICopyableModel {
  slug: string;
  name: string;
  capabilities: ModelCapabilities | null | undefined;
}

export function CustomModelForm(props: {
  driver: string;
  entry: CustomModelDefinition;
  /** The models options can be copied from. */
  builtIn: readonly ICopyableModel[];
  onSave: (next: CustomModelDefinition) => void;
  onCancel: () => void;
  onEdited: () => void;
}) {
  const nameId = createUniqueId();
  const [draft, setDraft] = createSignal<IModelDraft>(modelDraft(untrack(() => props.entry)));
  const [error, setError] = createSignal<string | null>(null);
  const presets = () => OPTION_PRESETS[props.driver] ?? [];
  const copyable = () =>
    props.builtIn.filter((model) => (model.capabilities?.optionDescriptors?.length ?? 0) > 0);
  const edit = (change: (held: IModelDraft) => IModelDraft) => {
    props.onEdited();
    setError(null);
    setDraft(change);
  };
  const editOptions = (change: (options: readonly IOptionDraft[]) => IOptionDraft[]) =>
    edit((held) => ({ ...held, Options: change(held.Options) }));
  const patchOption = (key: string, patch: Partial<IOptionDraft>) =>
    editOptions((options) =>
      options.map((option) => (option.Key === key ? { ...option, ...patch } : option)),
    );
  const save = () => {
    const problem = draftProblem(draft());
    if (problem === null) props.onSave(draftedModel(draft()));
    else setError(problem);
  };
  let nameInput: HTMLInputElement | undefined;
  onSettled(() => {
    nameInput?.focus();
  });
  return (
    <div
      class="mx-2.5 mt-1 mb-2 flex flex-col gap-3 rounded-md border border-border bg-muted/20 p-3"
      onKeyDown={(event) => {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          props.onCancel();
          return;
        }
        if (event.key !== "Enter" || event.repeat) return;
        if (!(event.target instanceof HTMLInputElement) || event.target.type !== "text") return;
        event.preventDefault();
        save();
      }}
    >
      <div class="flex flex-col gap-1">
        <label for={nameId} class="text-xs text-muted-foreground">
          Display name
        </label>
        <Input
          ref={(element) => {
            nameInput = element;
          }}
          id={nameId}
          type="text"
          size="sm"
          class="w-full sm:w-72"
          value={draft().Name}
          placeholder={draft().Slug}
          spellcheck="false"
          onInput={(event) => {
            const name = event.currentTarget.value;
            edit((held) => ({ ...held, Name: name }));
          }}
        />
      </div>
      <div class="flex flex-col gap-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-xs text-muted-foreground">Options shown in the composer</span>
          <Show when={copyable().length > 0}>
            <Select
              value={NOTHING}
              onValueChange={(slug) => {
                const model = copyable().find((held) => held.slug === slug);
                if (model === undefined) return;
                const options = copiedOptions(model.capabilities, props.driver);
                editOptions(() => options);
              }}
            >
              <SelectTrigger
                size="compact"
                class="w-44"
                aria-label="Copy options from a built-in model"
              >
                <SelectValue>Copy from…</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <For each={copyable()} keyed={(model) => model.slug}>
                  {(model) => <SelectItem value={model().slug}>{model().name}</SelectItem>}
                </For>
              </SelectPopup>
            </Select>
          </Show>
        </div>
        <Show when={draft().Options.length === 0}>
          <p class="m-0 text-xs text-muted-foreground/70">
            No custom options. The composer uses the provider's default options.
          </p>
        </Show>
        <For each={draft().Options} keyed={(option) => option.Key}>
          {(option, index) => (
            <OptionEditor
              option={option()}
              number={index() + 1}
              presets={presets()}
              onPatch={(patch) => patchOption(option().Key, patch)}
              onRemove={() => {
                const key = option().Key;
                editOptions((options) => options.filter((held) => held.Key !== key));
              }}
            />
          )}
        </For>
        <div class="-ml-2 flex flex-wrap gap-1">
          <For
            each={presets().filter(
              (preset) => !draft().Options.some((option) => option.Id === preset.Id),
            )}
          >
            {(preset) => (
              <Button
                size="xs"
                variant="ghost-muted"
                onClick={() => editOptions((options) => [...options, presetOption(preset)])}
              >
                <Plus class="size-3" />
                {preset.Label}
              </Button>
            )}
          </For>
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => editOptions((options) => [...options, emptyOption()])}
          >
            <Plus class="size-3" />
            Custom option
          </Button>
        </div>
      </div>
      <Show when={error()}>
        {(problem) => (
          <p role="alert" class="m-0 text-xs text-destructive">
            {problem()}
          </p>
        )}
      </Show>
      <div class="flex gap-2">
        <Button size="sm" variant="outline" onClick={save}>
          Save
        </Button>
        <Button size="sm" variant="ghost" onClick={() => props.onCancel()}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function OptionEditor(props: {
  option: IOptionDraft;
  number: number;
  presets: readonly IOptionPreset[];
  onPatch: (patch: Partial<IOptionDraft>) => void;
  onRemove: () => void;
}) {
  const option = () => props.option;
  const preset = () => props.presets.find((held) => held.Id === option().Id);
  const pick = (id: string) => {
    if (id === CUSTOM) {
      props.onPatch({ Id: "" });
      return;
    }
    const chosen = props.presets.find((held) => held.Id === id);
    if (chosen === undefined) return;
    props.onPatch({
      Id: chosen.Id,
      Label: chosen.Label,
      Type: chosen.Type,
      Choices: presetChoices(chosen),
      On: undefined,
      Description: undefined,
    });
  };
  const patchChoice = (key: string, patch: Partial<IChoiceDraft>) =>
    props.onPatch({
      Choices: option().Choices.map((choice) =>
        choice.Key === key
          ? { ...choice, ...patch }
          : patch.IsDefault === true
            ? { ...choice, IsDefault: false }
            : choice,
      ),
    });
  return (
    <div class="flex flex-col gap-2 rounded-md border border-border/60 bg-background/40 p-2.5">
      <div class="flex flex-wrap items-center gap-2">
        <span class="w-14 shrink-0 text-2xs text-muted-foreground">Option {props.number}</span>
        <Show when={props.presets.length > 0}>
          <Select value={preset()?.Id ?? CUSTOM} onValueChange={pick}>
            <SelectTrigger size="compact" class="w-40" aria-label="Option id">
              <SelectValue>{preset()?.Id ?? "Custom…"}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="start" alignItemWithTrigger={false}>
              <For each={props.presets}>
                {(held) => (
                  <SelectItem value={held.Id}>
                    <span class="flex items-baseline gap-2">
                      <code class="font-mono text-xs">{held.Id}</code>
                      <span class="text-muted-foreground">{held.Label}</span>
                    </span>
                  </SelectItem>
                )}
              </For>
              <SelectItem value={CUSTOM}>Custom…</SelectItem>
            </SelectPopup>
          </Select>
        </Show>
        <Show when={preset() === undefined}>
          <Input
            type="text"
            size="compact"
            font="mono"
            class="w-36"
            value={option().Id}
            placeholder="optionId"
            spellcheck="false"
            aria-label="Option id"
            onInput={(event) => props.onPatch({ Id: event.currentTarget.value })}
          />
        </Show>
        <Input
          type="text"
          size="compact"
          class="min-w-24 flex-1"
          value={option().Label}
          placeholder="Label"
          aria-label="Option label"
          onInput={(event) => props.onPatch({ Label: event.currentTarget.value })}
        />
        <Select
          value={option().Type}
          onValueChange={(type) =>
            props.onPatch({ Type: type === "boolean" ? "boolean" : "select" })
          }
        >
          <SelectTrigger size="compact" class="w-24 min-w-0" aria-label="Option type">
            <SelectValue>{option().Type === "boolean" ? "Toggle" : "Choices"}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem value="select">Choices</SelectItem>
            <SelectItem value="boolean">Toggle</SelectItem>
          </SelectPopup>
        </Select>
        <Button
          size="icon-micro"
          variant="ghost-muted"
          aria-label={`Remove option ${props.number}`}
          onClick={() => props.onRemove()}
        >
          <X class="size-3" />
        </Button>
      </div>
      <Show when={option().Type === "select"}>
        <div class="flex flex-col gap-1.5 sm:pl-16">
          <For each={option().Choices} keyed={(choice) => choice.Key}>
            {(choice) => (
              <div class="flex items-center gap-2">
                <Input
                  type="text"
                  size="compact"
                  font="mono"
                  class="w-28"
                  value={choice().Id}
                  placeholder="value"
                  spellcheck="false"
                  aria-label="Choice value"
                  onInput={(event) => patchChoice(choice().Key, { Id: event.currentTarget.value })}
                />
                <Input
                  type="text"
                  size="compact"
                  class="min-w-0 flex-1"
                  value={choice().Label}
                  placeholder="Label"
                  aria-label="Choice label"
                  onInput={(event) =>
                    patchChoice(choice().Key, { Label: event.currentTarget.value })
                  }
                />
                <label class="flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground">
                  <Switch
                    size="sm"
                    checked={choice().IsDefault}
                    aria-label="Default choice"
                    onCheckedChange={(checked) => patchChoice(choice().Key, { IsDefault: checked })}
                  />
                  Default
                </label>
                <Button
                  size="icon-micro"
                  variant="ghost-muted"
                  aria-label="Remove choice"
                  onClick={() =>
                    props.onPatch({
                      Choices: option().Choices.filter((held) => held.Key !== choice().Key),
                    })
                  }
                >
                  <X class="size-3" />
                </Button>
              </div>
            )}
          </For>
          <Button
            size="xs"
            variant="ghost-muted"
            class="-ml-2 self-start"
            onClick={() => props.onPatch({ Choices: [...option().Choices, emptyChoice()] })}
          >
            <Plus class="size-3" />
            Add choice
          </Button>
        </div>
      </Show>
    </div>
  );
}
