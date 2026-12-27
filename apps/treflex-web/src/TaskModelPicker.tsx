// Follows ProviderModelPicker.tsx and TraitsPicker.tsx in apps/web/src/components/chat, as
// ScheduledTasksSettings.tsx uses them, for a model that belongs to no thread.
import { modelNameWithoutSubProvider } from "@t3tools/client-runtime/composer-model-mentions";
import { selectableProviderOptionChoices } from "@t3tools/client-runtime/model-traits";
import { resolveModelShortName } from "@t3tools/client-runtime/provider-clients";
import type { ProviderDriverKind } from "@t3tools/contracts";
import { createMemo, createSignal, For, Show } from "solid-js";
import { useEntity, useProvider } from "treflex-solid";

import { ProviderIcon } from "./brand";
import Environment from "./Environment";
import { Check, Gauge } from "./icons";
import type { IProviderOption, IWireModelSelection } from "./Infrastructure/commandEffects";
import {
  type IBooleanDescriptor,
  type IPickerModel,
  type ISelectDescriptor,
  type ITraits,
  keepingModel,
  legacyStartsExpanded,
  modelTraits,
  pickerList,
  providerOf,
  providersKeeping,
  selectValue,
  triggerSuffix,
  withBooleanValue,
  withSelectValue,
} from "./modelOptions";
import { Badge } from "./ui/Badge";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "./ui/Combobox";
import {
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  openMenuFromKeys,
} from "./ui/Menu";
import { Presence } from "./ui/Presence";

const TRIGGER =
  "relative inline-flex h-7 min-w-0 max-w-full cursor-pointer select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-(--control-radius) border border-input bg-background px-2 text-base font-normal text-foreground shadow-xs/5 outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-64 pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 sm:text-sm dark:bg-input/32 [&>svg]:shrink-0 [&>svg]:text-muted-foreground";

const keyOf = (instanceId: string, slug: string) => `${instanceId}\n${slug}`;

export function TaskModelPicker(props: {
  providers: IProviderOption[];
  selection: IWireModelSelection | null;
  disabled: boolean;
  /** Whether the model's options can be chosen too. */
  offersOptions: boolean;
  onChange: (selection: IWireModelSelection) => void;
}) {
  const environmentState = useEntity(useProvider(Environment));
  const [open, setOpen] = createSignal<HTMLElement | null>(null);
  const provider = () => {
    const held = props.selection;
    return held === null ? undefined : keepingModel(providerOf(props.providers, held), held.model);
  };
  const name = () => {
    const slug = props.selection?.model;
    const model = provider()?.Models.find((held) => held.Slug === slug);
    if (model === undefined) return slug ?? "No model";
    const { Slug, Name, ShortName, SubProvider } = model;
    const named = { slug: Slug, name: Name, shortName: ShortName };
    const driver = (provider()?.Driver ?? null) as ProviderDriverKind | null;
    return modelNameWithoutSubProvider(resolveModelShortName(named, driver) ?? Name, SubProvider);
  };
  return (
    <div class="flex flex-wrap items-center gap-1.5">
      <ComboboxTrigger
        class={TRIGGER}
        aria-label={`Model: ${name()}`}
        disabled={props.disabled}
        onOpen={(trigger) => setOpen(open() === null ? trigger : null)}
      >
        <ProviderIcon
          driver={provider()?.Driver}
          badge={environmentState().Replica.InstanceBadges[props.selection?.instanceId ?? ""]}
        />
        <span class="min-w-0 truncate">{name()}</span>{" "}
      </ComboboxTrigger>
      <Presence when={open()} keyed>
        {(trigger) => (
          <ModelMenu
            trigger={trigger()}
            providers={providersKeeping(props.providers, props.selection)}
            selection={props.selection}
            onPick={(model) => {
              setOpen(null);
              const held = props.selection;
              if (held?.instanceId === model.InstanceId && held.model === model.Slug) return;
              props.onChange({
                instanceId: model.InstanceId,
                model: model.Slug,
              } as IWireModelSelection);
            }}
            onClose={() => setOpen(null)}
          />
        )}
      </Presence>
      <Show when={props.offersOptions && props.selection}>
        {(selection) => (
          <OptionsPicker
            traits={modelTraits(provider(), selection())}
            selection={selection()}
            disabled={props.disabled}
            onChange={(next) => props.onChange(next)}
          />
        )}
      </Show>
    </div>
  );
}

function ModelMenu(props: {
  trigger: HTMLElement;
  providers: IProviderOption[];
  selection: IWireModelSelection | null;
  onPick: (model: IPickerModel) => void;
  onClose: () => void;
}) {
  const environmentState = useEntity(useProvider(Environment));
  const [query, setQuery] = createSignal("");
  const list = (tab: string | null) =>
    pickerList({
      Providers: props.providers,
      Favorites: [],
      Tab: tab,
      Query: query(),
      LegacyExpanded:
        tab === props.selection?.instanceId &&
        legacyStartsExpanded(props.providers, [], props.selection),
      Active: props.selection,
    }).Models;
  const models = createMemo(() =>
    query().trim() === ""
      ? props.providers.flatMap((provider) => list(provider.InstanceId))
      : list(null),
  );
  const chosen = () =>
    props.selection === null ? null : keyOf(props.selection.instanceId, props.selection.model);
  return (
    <Combobox value={chosen()}>
      <ComboboxPopup
        anchor={props.trigger}
        align="start"
        side="bottom"
        class="w-80"
        keepsKeyboardDown
        onClose={props.onClose}
      >
        <ComboboxSearchInput
          placeholder="Search models..."
          value={query()}
          onInput={(event) => setQuery(event.currentTarget.value)}
        />
        <ComboboxEmpty>{models().length === 0 ? "No models found." : null}</ComboboxEmpty>
        <div class="flex max-h-72 min-h-0 flex-col">
          <ComboboxList>
            <For each={models()} keyed={(model) => keyOf(model.InstanceId, model.Slug)}>
              {(model) => (
                <ComboboxItem
                  value={keyOf(model().InstanceId, model().Slug)}
                  onClick={() => props.onPick(model())}
                >
                  <span class="flex min-w-0 items-center gap-2">
                    <ProviderIcon
                      driver={model().Driver}
                      badge={environmentState().Replica.InstanceBadges[model().InstanceId]}
                      surface="var(--popover)"
                    />
                    <span class="min-w-0 flex-1 truncate">
                      {model().Name}
                      <span class="sr-only">, {model().ProviderName}</span>
                    </span>
                    <Show when={model().IsUnavailable}>
                      <Badge variant="outline" size="sm">
                        Unavailable
                      </Badge>
                    </Show>
                    <Show when={chosen() === keyOf(model().InstanceId, model().Slug)}>
                      <Check aria-hidden="true" class="size-3.5 shrink-0" />
                    </Show>
                  </span>
                </ComboboxItem>
              )}
            </For>
          </ComboboxList>
        </div>
      </ComboboxPopup>
    </Combobox>
  );
}

const isSelect = (held: ITraits["Descriptors"][number]): held is ISelectDescriptor =>
  held.type === "select";
const isBoolean = (held: ITraits["Descriptors"][number]): held is IBooleanDescriptor =>
  held.type === "boolean";

function OptionsPicker(props: {
  traits: ITraits;
  selection: IWireModelSelection;
  disabled: boolean;
  onChange: (selection: IWireModelSelection) => void;
}) {
  const [open, setOpen] = createSignal<HTMLElement | null>(null);
  const selects = () => props.traits.Descriptors.filter(isSelect);
  const booleans = () => props.traits.Descriptors.filter(isBoolean);
  const label = () => triggerSuffix(props.traits, props.selection).Detail ?? "Options";
  return (
    <Show when={props.traits.Descriptors.length > 0}>
      <button
        type="button"
        class={TRIGGER}
        aria-label={`Model options: ${label()}`}
        aria-haspopup="menu"
        aria-expanded="false"
        disabled={props.disabled}
        onClick={(event) => setOpen(open() === null ? event.currentTarget : null)}
        onKeyDown={(event) => {
          const trigger = event.currentTarget;
          openMenuFromKeys(event, () => setOpen(trigger));
        }}
      >
        <Gauge aria-hidden="true" class="size-4" />
        <span class="min-w-0 truncate">{label()}</span>
      </button>
      <Presence when={open()} keyed>
        {(trigger) => (
          <MenuPopup
            anchor={trigger()}
            align="start"
            label="Model options"
            onClose={() => setOpen(null)}
          >
            <For each={selects()} keyed={(held) => held.id}>
              {(descriptor, index) => (
                <>
                  <Show when={index() > 0}>
                    <MenuSeparator />
                  </Show>
                  <MenuGroup>
                    <MenuGroupLabel>{descriptor().label}</MenuGroupLabel>
                    <MenuRadioGroup
                      value={selectValue(descriptor(), props.selection)}
                      aria-label={descriptor().label}
                      onValueChange={(value) => {
                        const next = withSelectValue(
                          props.traits,
                          props.selection,
                          descriptor(),
                          value,
                        );
                        setOpen(null);
                        if (next !== null) props.onChange(next);
                      }}
                    >
                      <For each={selectableProviderOptionChoices(descriptor())}>
                        {(option) => (
                          <MenuRadioItem value={option.id}>
                            <span class="flex w-full min-w-0 flex-col">
                              <span class="flex min-w-0 items-center gap-1">
                                <span class="min-w-0 truncate">{option.label}</span>
                                <Show when={option.isDefault}>
                                  <Badge variant="outline" size="sm" class="min-w-0">
                                    Default
                                  </Badge>
                                </Show>
                              </span>
                              <Show when={option.description}>
                                <span class="max-w-56 text-pretty text-muted-foreground/80 text-xs">
                                  {option.description}
                                </span>
                              </Show>
                            </span>
                          </MenuRadioItem>
                        )}
                      </For>
                    </MenuRadioGroup>
                  </MenuGroup>
                </>
              )}
            </For>
            <For each={booleans()} keyed={(held) => held.id}>
              {(descriptor, index) => (
                <>
                  <Show when={index() > 0 || selects().length > 0}>
                    <MenuSeparator />
                  </Show>
                  <MenuGroup>
                    <MenuGroupLabel>{descriptor().label}</MenuGroupLabel>
                    <MenuRadioGroup
                      value={descriptor().currentValue === true ? "on" : "off"}
                      aria-label={descriptor().label}
                      onValueChange={(value) => {
                        const next = withBooleanValue(
                          props.traits,
                          props.selection,
                          descriptor().id,
                          value === "on",
                        );
                        setOpen(null);
                        props.onChange(next);
                      }}
                    >
                      <MenuRadioItem value="on">On</MenuRadioItem>
                      <MenuRadioItem value="off">Off</MenuRadioItem>
                    </MenuRadioGroup>
                  </MenuGroup>
                </>
              )}
            </For>
          </MenuPopup>
        )}
      </Presence>
    </Show>
  );
}
