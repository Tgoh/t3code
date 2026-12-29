import { providerRuntimeModeLimitMessage } from "@t3tools/client-runtime/contract-labels";
import { selectableProviderOptionChoices } from "@t3tools/client-runtime/model-traits";
import {
  AuthProvidersManageScope,
  type ManagedPolicySummary,
  MODEL_PICKER_JUMP_KEYBINDING_COMMANDS,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { Dynamic } from "@solidjs/web";
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import { canAddProviders } from "./addProvider";
import { hasProviderIcon, ProviderIcon } from "./brand";
import { formatContextTokens } from "./compaction";
import { type IChipStage, watchChipStage } from "./composerChipStage";
import { ComposerSetupDialogs, type IComposerSetup } from "./ComposerSetupDialogs";
import Environment from "./Environment";
import { useModeLimits } from "./FolderCatalog";
import {
  Check,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  Ellipsis,
  Lock,
  Minimize2,
  PenLine,
  Plus,
  ShieldCheck,
  ShieldOff,
  Star,
  Workflow,
  X,
  Zap,
} from "./icons";
import type { IWireRuntimeMode } from "./Infrastructure/commandEffects";
import { arrowStep, focusStep } from "./listNavigation";
import { useNavigation } from "./navigation";
import { Badge } from "./ui/Badge";
import { Button, InlineButton } from "./ui/Button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxListVirtualized,
  ComboboxSearchInput,
} from "./ui/Combobox";
import { Kbd } from "./ui/Kbd";
import { MenuPopup, MenuRadioGroup, MenuRadioItem, openMenuFromKeys } from "./ui/Menu";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";
import { createScrollEnds, getVirtualizedScrollFadeClassName } from "./ui/ScrollArea";
import { Switch } from "./ui/Switch";
import { COARSE_POINTER_QUERY, createMediaQuery, PHONE_QUERY } from "./viewport";
import {
  FAVORITES_TAB,
  type IBooleanDescriptor,
  type IColumnControl,
  initialPickerTab,
  type IPickerModel,
  type ISelectDescriptor,
  type ITraits,
  keepingModel,
  keepsUnavailable,
  legacyStartsExpanded,
  modelChangeBlock,
  modelTraits,
  pickerList,
  providerOf,
  providersKeeping,
  runtimeModeDenial,
  selectValue,
  triggerSuffix,
  withBooleanValue,
  withSelectValue,
} from "./modelOptions";
import { pickerProviders, registryIconUrl, updateNotices } from "./pickerProviders";
import ThreadSession from "./ThreadSession";
import {
  chooseModel,
  effectiveModel,
  effectiveModelDriver,
  effectiveModelName,
  effectiveRuntimeMode,
  modelSwitch,
  runtimeModes,
  setModelSelection,
  setRuntimeMode,
  toggleKeepFullHistory,
  toggleModel,
} from "./ThreadSession";
import { chosenModels, chosenModelsLabel, offersSeveralModels } from "./SeveralModels";
import { openView, toggleModelFavorite } from "./Settings";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

// Labels, descriptions and icons copy apps/web/src/components/chat/runtimeModeConfig.ts.
export const RUNTIME_MODE_CONFIG: Record<
  IWireRuntimeMode,
  { Label: string; Description: string; Icon: Component<{ class?: string }> }
> = {
  "approval-required": {
    Label: "Supervised",
    Description: "Ask before commands and file changes.",
    Icon: Lock,
  },
  "auto-accept-edits": {
    Label: "Auto-accept edits",
    Description: "Auto-approve edits, ask before other actions.",
    Icon: PenLine,
  },
  auto: {
    Label: "Auto",
    Description: "Supported providers approve routine actions; others still ask.",
    Icon: ShieldCheck,
  },
  "full-access": {
    Label: "Full access",
    Description: "Allow commands and edits without prompts.",
    Icon: ShieldOff,
  },
};

const PERMISSION_ITEM =
  "flex h-6 flex-1 cursor-pointer items-center justify-center text-muted-foreground outline-none first:rounded-l-md last:rounded-r-md data-disabled:cursor-not-allowed data-disabled:opacity-40 data-checked:bg-input/72 data-checked:text-foreground data-highlighted:text-foreground not-data-checked:data-highlighted:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

const SEGMENTS = "flex rounded-lg bg-input/40 p-0.5";
const FOOTER_SEGMENT =
  "flex h-6 cursor-pointer items-center justify-center gap-1 px-2 text-muted-foreground text-xs outline-none first:rounded-l-md last:rounded-r-md hover:text-foreground data-checked:bg-input/72 data-checked:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

const OPEN_HOVER =
  "hover:bg-foreground/9 hover:text-foreground aria-expanded:bg-foreground/9 aria-expanded:text-foreground";
const COMPOSER_CONTROL = `inline-flex h-7 min-w-0 flex-initial cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-transparent px-2 py-0 text-[0.875rem] leading-5 font-medium whitespace-nowrap text-foreground/80 ${OPEN_HOVER} [&>svg]:size-4 [&>svg]:flex-none`;
const LABEL = "min-w-0 overflow-hidden text-ellipsis";
const SMALL_MUTED = "text-[0.75rem] text-muted-foreground";
const EMPTY = "px-2 py-1.5 text-[0.875rem] text-muted-foreground";
const STACK = "flex flex-col gap-0.5";
const ROW_TEXT = "min-w-0 flex-1 truncate";
const COLUMN_HEAD = "mx-3 mt-2.5 mb-0 border-b border-border/70 pb-1.5 text-muted-foreground";
const MODEL_LIST = "relative min-h-0 overflow-hidden pr-px";
const MODEL_SCROLLER =
  "scrollbar-gutter-stable h-full overflow-x-hidden overscroll-y-contain py-1.5 [&::-webkit-scrollbar-track]:my-2";
const STAR_ON_HOVER =
  "opacity-0 group-hover:opacity-100 group-data-highlighted:opacity-100 in-focus-visible:opacity-100 pointer-coarse:opacity-100";
const EFFORT_ROW =
  "flex min-h-8 w-full flex-none cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 text-left text-[0.875rem] text-foreground hover:bg-foreground/9 focus-visible:bg-foreground/9 [&>svg]:size-3.5 [&>svg]:flex-none";
const PROVIDER_TAB =
  "relative flex aspect-square w-full flex-none cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-foreground enabled:hover:bg-foreground/10 focus-visible:bg-foreground/10 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 aria-pressed:after:absolute aria-pressed:after:top-[calc(50%-10px)] aria-pressed:after:right-0 aria-pressed:after:h-5 aria-pressed:after:w-[3px] aria-pressed:after:rounded-full aria-pressed:after:bg-primary [&_svg]:size-5 [--badge-surface:color-mix(in_oklab,var(--muted)_30%,transparent)] aria-pressed:not-hover:not-focus:[--badge-surface:var(--background)] enabled:hover:[--badge-surface:var(--muted)] enabled:focus:[--badge-surface:var(--muted)]";
const ADD_PROVIDER =
  "flex aspect-square w-full cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground outline-none hover:bg-foreground/10 hover:text-foreground focus-visible:bg-foreground/10 focus-visible:text-foreground [&_svg]:size-5";
const PICKER_GRID =
  "group/picker grid min-h-0 flex-1 grid-cols-[auto_minmax(0,1fr)_11.75rem] grid-rows-[minmax(0,1fr)_auto] [grid-template-areas:'providers_models_effort'_'footer_footer_footer'] data-searching:grid-cols-[minmax(0,1fr)_11.75rem] data-searching:[grid-template-areas:'models_effort'_'footer_footer'] max-sm:grid-cols-[auto_minmax(0,1fr)] max-sm:grid-rows-[minmax(0,1fr)_minmax(0,auto)_auto] max-sm:[grid-template-areas:'providers_models'_'providers_effort'_'footer_footer'] max-sm:data-searching:grid-cols-[minmax(0,1fr)_11.75rem] max-sm:data-searching:[grid-template-areas:'models_effort'_'footer_footer']";

const boltClass = (ultra: boolean) => (ultra ? "fill-current text-primary" : "fill-current");

function PermissionsSection(props: {
  mode: IWireRuntimeMode;
  modes: ReadonlyArray<IWireRuntimeMode>;
  /** Why the organization's policy or the provider's settings in this folder rule a mode out. */
  denial: (mode: IWireRuntimeMode) => string | null;
  onPick: (mode: IWireRuntimeMode) => void;
}) {
  const descriptionId = createUniqueId();
  const [preview, setPreview] = createSignal<IWireRuntimeMode | null>(null);
  const describe = (mode: IWireRuntimeMode) =>
    props.denial(mode) ?? RUNTIME_MODE_CONFIG[mode].Description;
  const shownMode = () => preview() ?? props.mode;
  const [section, setSection] = createSignal<HTMLDivElement>();
  onSettled(() => {
    section()
      ?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]')
      ?.focus({ preventScroll: true });
  });
  return (
    <div class="grid w-72 gap-1.5 px-2 py-1.5" ref={setSection}>
      <div class={`${SMALL_MUTED} font-medium`}>Permissions</div>
      <MenuRadioGroup
        aria-label="Permissions"
        value={props.mode}
        onValueChange={(value) => {
          const picked = props.modes.find((mode) => mode === value);
          if (picked !== undefined) props.onPick(picked);
        }}
        class="flex rounded-lg bg-input/40 p-0.5"
        // Menus navigate with Up/Down only; the row reads horizontally, so Left/Right move too.
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          const items = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
          );
          const index = items.findIndex((item) => item === document.activeElement);
          const next = items[index + (event.key === "ArrowRight" ? 1 : -1)];
          if (index < 0 || next === undefined) return;
          event.preventDefault();
          event.stopPropagation();
          next.focus();
        }}
      >
        <For each={props.modes}>
          {(mode) => (
            <MenuRadioItem
              value={mode}
              closeOnClick
              disabled={props.denial(mode) !== null}
              aria-describedby={`${descriptionId}-${mode}`}
              label={RUNTIME_MODE_CONFIG[mode].Label}
              aria-label={RUNTIME_MODE_CONFIG[mode].Label}
              class={PERMISSION_ITEM}
              onPointerEnter={() => setPreview(mode)}
              onPointerLeave={() => setPreview(null)}
              onFocus={() => setPreview(mode)}
              onBlur={() => setPreview(null)}
            >
              <Dynamic component={RUNTIME_MODE_CONFIG[mode].Icon} class="size-3.5" />
            </MenuRadioItem>
          )}
        </For>
      </MenuRadioGroup>
      <For each={props.modes}>
        {(mode) => (
          <span id={`${descriptionId}-${mode}`} class="sr-only">
            {describe(mode)}
          </span>
        )}
      </For>
      <div class="grid gap-0.5" aria-hidden="true">
        <span
          class="text-[0.875rem] text-muted-foreground data-current:text-foreground"
          data-current={shownMode() === props.mode ? "" : undefined}
        >
          {RUNTIME_MODE_CONFIG[shownMode()].Label}
        </span>
        <span class={`min-h-8 leading-4 ${SMALL_MUTED}`}>{describe(shownMode())}</span>
      </div>
    </div>
  );
}

function PermissionsPopup(props: {
  anchor: HTMLElement;
  align: "start" | "end";
  onClose: () => void;
}) {
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const sessionEffectiveRuntimeMode = useSelect(effectiveRuntimeMode, session);
  const sessionRuntimeModes = useSelect(runtimeModes, session);
  const environmentState = useEntity(useProvider(Environment));
  const { limits, refresh } = useModeLimits();
  onSettled(refresh);
  return (
    <MenuPopup anchor={props.anchor} side="top" align={props.align} onClose={props.onClose}>
      <PermissionsSection
        mode={sessionEffectiveRuntimeMode()}
        modes={sessionRuntimeModes()}
        denial={(mode) =>
          runtimeModeDenial(environmentState().Replica.Config, mode) ??
          providerRuntimeModeLimitMessage(limits(), mode) ??
          null
        }
        onPick={(picked) => dispatch(setRuntimeMode, session, picked)}
      />
    </MenuPopup>
  );
}

// Follows the compact-before-send toggle in apps/web/src/components/chat/ComposerPrimaryActions.tsx.
export function CompactToggle(props: { tokens: number }) {
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const sessionState = useEntity(session);
  const keep = () => sessionState().KeepFullHistory;
  const tokens = () => formatContextTokens(props.tokens);
  return (
    <button
      type="button"
      class={`${COMPOSER_CONTROL} tabular-nums aria-pressed:bg-foreground/9 aria-pressed:text-foreground [&>svg]:text-muted-foreground`}
      aria-pressed={!keep() ? "true" : "false"}
      aria-label={`Compact ${tokens()} tokens of history before sending`}
      data-tip={
        keep()
          ? `Next send keeps all ${tokens()} tokens. Click to compact first`
          : `Next send compacts ${tokens()} tokens first. Click to keep full history`
      }
      onClick={() => dispatch(toggleKeepFullHistory, session)}
    >
      <Minimize2 />
      <span class="max-sm:hidden">{keep() ? "Keep" : "Compact"}</span>
      <span class="text-muted-foreground">{tokens()}</span>
    </button>
  );
}

export function PermissionsChip(props: {
  context?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const session = useProvider(ThreadSession);
  const sessionEffectiveRuntimeMode = useSelect(effectiveRuntimeMode, session);
  const open = () => props.open;
  const setOpen = (next: boolean) => props.onOpenChange(next);
  const [trigger, setTrigger] = createSignal<HTMLButtonElement>();
  const [stage, setStage] = createSignal<IChipStage>("label");
  onSettled(() => {
    const element = trigger();
    if (!props.context && element !== undefined) return watchChipStage(element, setStage);
  });
  const mode = () => RUNTIME_MODE_CONFIG[sessionEffectiveRuntimeMode()];
  return (
    <>
      <button
        type="button"
        class={
          props.context
            ? `inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-2 py-0 text-[0.75rem] text-muted-foreground ${OPEN_HOVER} [&_svg]:size-3.5`
            : `${COMPOSER_CONTROL} relative flex-none! overflow-hidden in-data-collapsed:hidden`
        }
        ref={setTrigger}
        aria-label={
          stage() === "more"
            ? `More composer controls. Permissions: ${mode().Label}`
            : `Permissions: ${mode().Label}`
        }
        aria-haspopup="menu"
        aria-expanded={open() ? "true" : "false"}
        data-tip={
          stage() === "more"
            ? "More composer controls"
            : `Permissions: ${mode().Label}. ${mode().Description}`
        }
        onClick={() => setOpen(!open())}
        onKeyDown={(event) => openMenuFromKeys(event, () => setOpen(true))}
      >
        <Dynamic component={stage() === "more" ? Ellipsis : mode().Icon} />
        <span
          data-chip-label
          class={stage() === "label" ? LABEL : `${LABEL} pointer-events-none invisible absolute`}
        >
          {mode().Label}
        </span>
      </button>
      <Presence when={open() && trigger()}>
        {(anchor) => (
          <PermissionsPopup
            anchor={anchor()}
            align={props.context ? "end" : "start"}
            onClose={() => setOpen(false)}
          />
        )}
      </Presence>
    </>
  );
}

const STACKED_ICON =
  "flex size-4 items-center rounded-full bg-(--composer-surface) ring-2 ring-(--composer-surface)";

/** Where the model picker puts focus: a new object moves it there again while the picker is open. */
export interface IPickerTarget {
  readonly At: "models" | "effort" | "permissions";
}

export function ModelPicker(props: {
  target: IPickerTarget | null;
  onTarget: (target: IPickerTarget | null) => void;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const session = useProvider(ThreadSession);
  const sessionEffectiveModel = useSelect(effectiveModel, session);
  const sessionEffectiveModelName = useSelect(effectiveModelName, session);
  const sessionEffectiveModelDriver = useSelect(effectiveModelDriver, session);
  const navigation = useNavigation();
  const open = () => props.target !== null;
  const close = () => props.onTarget(null);
  // Kept while the picker plays its exit, when `props.target` is already null.
  const target = createMemo<IPickerTarget>((last) => props.target ?? last ?? { At: "models" });
  const tip = () =>
    [allNames(), suffix()?.Detail, navigation.shortcut("modelPicker.toggle")]
      .filter(Boolean)
      .join(" · ");
  const providers = () => environmentState().Replica.Providers;
  const selection = () => sessionEffectiveModel();
  const traits = createMemo(() => {
    const held = selection();
    return held === null
      ? null
      : modelTraits(keepingModel(providerOf(providers(), held), held.model), held);
  });
  const suffix = createMemo(() => {
    const held = selection();
    const shown = traits();
    return held === null || shown === null ? null : triggerSuffix(shown, held);
  });
  const [trigger, setTrigger] = createSignal<HTMLButtonElement>();
  const chosen = useSelect(chosenModels, session);
  const noProvider = () => environmentState().Replica.Config !== null && providers().length === 0;
  const firstSetup = () =>
    pickerProviders(environmentState().Replica.Config, [], null).find(
      (provider) => provider.Setup !== null,
    );
  const [settingUp, setSettingUp] = createSignal<IComposerSetup | null>(null);
  const unnamed = () => (environmentState().Replica.Config === null ? "" : "No model");
  const name = () => {
    const several = chosen();
    return several === null
      ? (sessionEffectiveModelName() ?? unnamed())
      : chosenModelsLabel(several);
  };
  const allNames = () =>
    chosen()
      ?.map((model) => model.Name)
      .join(", ") ?? name();
  return (
    <>
      {/* model-trigger has no rule: Composer.tsx keeps it visible in the collapsed phone composer. */}
      <Show when={noProvider()}>
        <button
          type="button"
          class={`model-trigger ${COMPOSER_CONTROL} disabled:cursor-not-allowed disabled:opacity-64`}
          disabled={firstSetup() === undefined}
          onClick={() => setSettingUp({ Kind: "setup", InstanceId: firstSetup()!.InstanceId })}
        >
          <CircleAlert />
          <span class={LABEL}>
            {firstSetup() === undefined ? "No provider available" : "Open provider setup"}
          </span>
        </button>
      </Show>
      <button
        hidden={noProvider()}
        type="button"
        class={`model-trigger group/trigger ${COMPOSER_CONTROL}`}
        ref={setTrigger}
        aria-label={`Model: ${allNames()}${suffix()?.Detail ? `, ${suffix()!.Detail}` : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open() ? "true" : "false"}
        data-tip={tip()}
        onClick={() => props.onTarget(open() ? null : { At: "models" })}
      >
        <Show
          when={chosen()}
          fallback={
            <ProviderIcon
              driver={sessionEffectiveModelDriver()}
              registryIcon={registryIconUrl(
                environmentState().Replica.Config,
                selection()?.instanceId,
              )}
              badge={environmentState().Replica.InstanceBadges[selection()?.instanceId ?? ""]}
              surface="var(--composer-surface)"
            />
          }
        >
          {(several) => (
            <span class="flex shrink-0 items-center -space-x-1" aria-hidden="true">
              <For each={several().slice(0, 3)}>
                {(model) => (
                  <Show when={hasProviderIcon(model.Driver)}>
                    <span class={STACKED_ICON}>
                      <ProviderIcon driver={model.Driver} />
                    </span>
                  </Show>
                )}
              </For>
              <Show when={several().length > 3}>
                <span class={`${STACKED_ICON} relative z-30 justify-center text-[0.625rem]`}>
                  +{several().length - 3}
                </span>
              </Show>
            </span>
          )}
        </Show>
        <span class={`${LABEL} ${chosen() === null ? "" : "max-w-56"}`}>{name()}</span>
        <Show when={suffix()}>
          {(shown) => (
            <span class="-ml-0.5 inline-flex max-w-40 min-w-0 flex-none items-center gap-1.5 text-muted-foreground group-hover/trigger:text-foreground group-aria-expanded/trigger:text-foreground [&_svg]:size-3">
              <Show when={shown().Word}>{(word) => <span class={LABEL}>{word()}</span>}</Show>
              <Show when={shown().Speed}>
                <Zap class={boltClass(shown().Speed === "Ultrafast")} />
              </Show>
              <Show when={shown().Ultracode}>
                <Workflow />
              </Show>
              <Show when={shown().ContextWindow}>
                {(window) => <span class={`${LABEL} text-[0.75rem]`}>{window()}</span>}
              </Show>
            </span>
          )}
        </Show>
      </button>
      <Presence when={open() && trigger()}>
        {(anchor) => (
          <PopoverPopup
            anchor={anchor()}
            side="top"
            align="end"
            collisionAvoidance={{ side: "shift", align: "shift" }}
            padding="none"
            touchBackdrop
            initialFocus={(popup) =>
              window.matchMedia("(pointer: coarse)").matches
                ? null
                : popup.querySelector<HTMLElement>("input")
            }
            label="Model"
            class="before:hidden"
            onClose={close}
          >
            <div class="flex h-96 max-h-(--available-height) w-[min(34rem,calc(100vw-16px))] flex-col max-sm:h-128">
              <PickerContent
                traits={traits()}
                target={target()}
                onClose={close}
                onSetup={(setup) => {
                  close();
                  setSettingUp(setup);
                }}
              />
            </div>
          </PopoverPopup>
        )}
      </Presence>
      <ComposerSetupDialogs shown={settingUp()} onClose={() => setSettingUp(null)} />
    </>
  );
}

function ProviderGlyph(props: {
  driver: string | undefined;
  instanceId: string;
  name: string;
  size: number;
  surface: string;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  return (
    <Show
      when={hasProviderIcon(props.driver)}
      fallback={<span class="text-[0.8125rem] font-semibold">{props.name.slice(0, 1)}</span>}
    >
      <ProviderIcon
        driver={props.driver}
        registryIcon={registryIconUrl(environmentState().Replica.Config, props.instanceId)}
        size={props.size}
        badge={environmentState().Replica.InstanceBadges[props.instanceId]}
        surface={props.surface}
      />
    </Show>
  );
}

const LEGACY_KEY = "legacy";

const modelKey = (instanceId: string, slug: string) => `${instanceId}\u0000${slug}`;

function ModelListRow(props: {
  model: IPickerModel;
  selected: boolean;
  /** In Favorites every row is starred, so the star shows only on hover. */
  favoriteStarOnHover: boolean;
  disabledReason: string | null;
  shortcut: string | null;
  onChoose: (event: MouseEvent) => void;
  onToggleFavorite: () => void;
}) {
  const favoriteLabel = () =>
    props.model.IsFavorite ? "Remove from favorites" : "Add to favorites";
  const starClass = () =>
    [
      "size-3.5 sm:size-3",
      props.model.IsFavorite && "fill-current text-warning",
      (!props.model.IsFavorite || props.favoriteStarOnHover) && STAR_ON_HOVER,
    ]
      .filter(Boolean)
      .join(" ");
  return (
    <ComboboxItem
      value={modelKey(props.model.InstanceId, props.model.Slug)}
      disabled={props.disabledReason !== null}
      pointerWhenDisabled={props.disabledReason !== null}
      selectedFill={false}
      class="group relative w-full !min-w-0 max-w-full cursor-pointer"
      data-tip={props.disabledReason ?? undefined}
      data-tip-side="left"
      onClick={props.onChoose}
    >
      <span class="inline-flex size-4 flex-none items-center justify-center">
        <ProviderGlyph
          driver={props.model.Driver}
          instanceId={props.model.InstanceId}
          name={props.model.ProviderName}
          size={16}
          surface="var(--popover)"
        />
      </span>
      <div class="flex min-w-0 flex-1 items-center gap-2 text-left">
        <div class="min-w-0 truncate text-sm font-normal leading-snug">
          {props.model.Name}
          <span class="sr-only">, {props.model.ProviderName}</span>
        </div>
        <Show when={props.selected}>
          <Check class="size-3.5 shrink-0" aria-hidden="true" />
        </Show>
        <Show when={props.model.IsNew}>
          <span
            class="shrink-0 rounded border border-update/35 bg-update/15 px-0.5 py-px text-3xs font-bold uppercase leading-none tracking-wide text-update-foreground"
            aria-label="New model"
          >
            New
          </span>
        </Show>
        <Show when={props.model.IsUnavailable}>
          <Badge variant="outline" size="sm">
            Unavailable
          </Badge>
        </Show>
      </div>
      <div class="flex shrink-0 items-center gap-1.5">
        <Show when={props.shortcut}>
          {(shortcut) => <Kbd class="pointer-coarse:hidden">{shortcut()}</Kbd>}
        </Show>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={favoriteLabel()}
          data-tip={favoriteLabel()}
          data-tip-side="top"
          disabled={props.disabledReason !== null}
          onClick={(event) => {
            event.stopPropagation();
            props.onToggleFavorite();
          }}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <Star class={starClass()} />
        </Button>
      </div>
    </ComboboxItem>
  );
}

function PickerContent(props: {
  traits: ITraits | null;
  target: IPickerTarget;
  onClose: () => void;
  onSetup: (setup: IComposerSetup) => void;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const session = useProvider(ThreadSession);
  const sessionEffectiveModel = useSelect(effectiveModel, session);
  const sessionModelSwitch = useSelect(modelSwitch, session);
  const sessionEffectiveModelName = useSelect(effectiveModelName, session);
  const providers = () => environmentState().Replica.Providers;
  const favorites = () => environmentState().Replica.ModelFavorites;
  const selection = () => sessionEffectiveModel();
  const offered = () => providersKeeping(providers(), selection());
  const config = () => environmentState().Replica.Config;
  const tabs = createMemo(() => pickerProviders(config(), offered(), selection()));
  const unready = createMemo(
    () =>
      new Set(
        tabs()
          .filter((provider) => !provider.Ready)
          .map((provider) => provider.InstanceId),
      ),
  );
  const [tab, setTab] = createSignal(
    untrack(() => {
      const active = tabs().find((held) => held.InstanceId === selection()?.instanceId);
      const option = offered().find((held) => held.InstanceId === active?.InstanceId);
      return initialPickerTab({
        Providers: offered(),
        Favorites: favorites(),
        ActiveInstanceId: selection()?.instanceId ?? null,
        Started: sessionModelSwitch().Started,
        Unready: unready(),
        ActiveNeedsAttention:
          active !== undefined &&
          (active.Setup !== null ||
            (option !== undefined && keepsUnavailable(option, selection()))),
      });
    }),
  );
  const [expanded, setExpanded] = createSignal<ReadonlySet<string>>(
    untrack(
      () =>
        new Set(
          legacyStartsExpanded(offered(), favorites(), selection())
            ? [selection()!.instanceId]
            : [],
        ),
    ),
  );
  const [query, setQuery] = createSignal("");
  const [highlighted, setHighlighted] = createSignal<string | null>(null);
  const list = createMemo(() =>
    pickerList({
      Providers: offered(),
      Unready: unready(),
      Favorites: favorites(),
      Tab: tab(),
      Query: query(),
      LegacyExpanded: expanded().has(tab() ?? ""),
      Active: selection(),
    }),
  );
  const models = () => list().Models;
  const rowCount = () => models().length + (list().Legacy === null ? 0 : 1);
  const toggleLegacy = () => {
    const held = tab();
    if (held === null) return;
    const next = new Set(expanded());
    if (next.has(held)) next.delete(held);
    else next.add(held);
    setExpanded(next);
  };
  const blockOf = (instanceId: string) =>
    modelChangeBlock({ ...sessionModelSwitch(), NextInstanceId: instanceId });
  const offersSeveral = useSelect(offersSeveralModels, session);
  const chosen = useSelect(chosenModels, session);
  const isActive = (model: IPickerModel) =>
    selection()?.instanceId === model.InstanceId && selection()?.model === model.Slug;
  const isSelected = (model: IPickerModel) =>
    chosen()?.some((held) => held.InstanceId === model.InstanceId && held.Model === model.Slug) ??
    isActive(model);
  const [search, setSearch] = createSignal<HTMLInputElement>();
  const [column, setColumn] = createSignal<HTMLDivElement>();
  const [rail, setRail] = createSignal<HTMLDivElement>();
  const searching = () => query().trim() !== "";
  const switchable = () =>
    tabs().filter(
      (provider) => blockOf(provider.InstanceId) === null || provider.InstanceId === tab(),
    );
  const setups = createMemo(() =>
    searching()
      ? []
      : switchable().filter(
          (provider) =>
            provider.Setup !== null &&
            (tab() === FAVORITES_TAB ? rowCount() === 0 : provider.InstanceId === tab()),
        ),
  );
  const updates = createMemo(() =>
    updateNotices(
      config(),
      new Set(
        switchable()
          .map((provider) => provider.InstanceId)
          .filter((id) => searching() || id === tab()),
      ),
      query(),
    ),
  );
  const addsProviders = () =>
    config() !== null &&
    sessionGrantsScope(environmentState().Session, AuthProvidersManageScope) &&
    canAddProviders(config()!.managedPolicy as ManagedPolicySummary | undefined);
  const openProviderSettings = () => {
    props.onClose();
    void dispatch(openView, environment, { Kind: "settings", Page: "providers" });
  };
  const { ends: scrollEnds, track: trackScroll } = createScrollEnds();
  const touch = createMediaQuery(`${PHONE_QUERY}, ${COARSE_POINTER_QUERY}`);
  const activeKey = () => {
    const held = selection();
    return held === null ? null : modelKey(held.instanceId, held.model);
  };

  const focusEffort = () => {
    const held = column();
    const row =
      held?.querySelector<HTMLElement>('[data-effort-level][aria-checked="true"]:not(:disabled)') ??
      held?.querySelector<HTMLElement>("[data-effort-level]:not(:disabled)") ??
      held?.querySelector<HTMLElement>("[data-effort-row]:not(:disabled)");
    row?.focus({ preventScroll: true });
    return row != null;
  };
  const choose = (model: IPickerModel, additive = false) => {
    if (blockOf(model.InstanceId) !== null) return;
    if (additive && offersSeveral()) {
      void dispatch(toggleModel, session, model.InstanceId, model.Slug);
      return;
    }
    void dispatch(chooseModel, session, model.InstanceId, model.Slug);
    requestAnimationFrame(() => {
      if (!focusEffort()) search()?.focus();
    });
  };
  const highlightedModel = () =>
    models().find((model) => modelKey(model.InstanceId, model.Slug) === highlighted());
  const pickTab = (next: string) => {
    setTab(next);
    setQuery("");
    search()?.focus();
  };
  const navigation = useNavigation();
  const jumps = () => models().filter((model) => blockOf(model.InstanceId) === null);
  const jumpShortcut = (model: IPickerModel) => {
    const command = MODEL_PICKER_JUMP_KEYBINDING_COMMANDS[jumps().indexOf(model)];
    return command === undefined ? null : navigation.shortcut(command, { modelPickerOpen: true });
  };
  // Follows onWindowKeyDown in apps/web/src/components/chat/ModelPickerContent.tsx.
  const onShortcut = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat || event.isComposing) return;
    const command = navigation.command(event);
    if (command === "modelPicker.previousProvider" || command === "modelPicker.nextProvider") {
      event.preventDefault();
      const open = [
        FAVORITES_TAB,
        ...tabs()
          .filter((provider) => provider.Opens && blockOf(provider.InstanceId) === null)
          .map((provider) => provider.InstanceId),
      ];
      const step = command === "modelPicker.nextProvider" ? 1 : -1;
      pickTab(open[(open.indexOf(tab() ?? FAVORITES_TAB) + step + open.length) % open.length]!);
      return;
    }
    const jump = MODEL_PICKER_JUMP_KEYBINDING_COMMANDS.findIndex((held) => held === command);
    if (jump === -1) return;
    event.preventDefault();
    const model = jumps()[jump];
    if (model !== undefined) choose(model);
  };
  const railButtons = () =>
    Array.from(rail()?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
  const focusRail = () => {
    const buttons = railButtons();
    (
      buttons.find((button) => button.getAttribute("aria-pressed") === "true") ?? buttons[0]
    )?.focus();
  };

  onSettled(() => {
    if (untrack(() => props.target).At !== "effort" || !focusEffort()) search()?.focus();
  });
  createEffect(
    () => props.target,
    (target) => {
      if (target.At === "effort") focusEffort();
    },
    { defer: true },
  );

  return (
    <div
      class={PICKER_GRID}
      onKeyDown={onShortcut}
      data-searching={searching() ? "" : undefined}
      data-model-picker
      data-tip-group
      data-tip-delay="0"
    >
      <div
        class="flex min-h-0 w-11 flex-col bg-muted/30 [grid-area:providers] group-data-searching/picker:hidden"
        role="toolbar"
        aria-label="Providers"
        aria-orientation="vertical"
        ref={setRail}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (event.key === "ArrowRight") {
            event.preventDefault();
            search()?.focus();
            return;
          }
          const step = arrowStep(event.key);
          if (step === null) return;
          if (focusStep(railButtons(), step, "wrap") !== undefined) event.preventDefault();
        }}
      >
        <div class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-1 [scrollbar-width:none]">
          <button
            type="button"
            class={`${PROVIDER_TAB} [&_svg]:fill-current`}
            aria-pressed={tab() === FAVORITES_TAB && query() === "" ? "true" : "false"}
            aria-label="Favorites"
            data-tip="Favorites"
            data-tip-side="right"
            onClick={() => pickTab(FAVORITES_TAB)}
          >
            <Star />
          </button>
          <span class="flex-none border-t border-border/70" />
          <For each={tabs()} keyed={(provider) => provider.InstanceId}>
            {(provider) => {
              const blocked = () => blockOf(provider().InstanceId) !== null;
              return (
                <button
                  type="button"
                  class={PROVIDER_TAB}
                  aria-pressed={
                    tab() === provider().InstanceId && query() === "" ? "true" : "false"
                  }
                  aria-label={provider().Tip}
                  data-tip={
                    blocked()
                      ? `${provider().Name} is unavailable in this thread. Start a new thread to switch providers.`
                      : provider().Tip
                  }
                  data-tip-side="right"
                  disabled={blocked() || !provider().Opens}
                  onClick={() => pickTab(provider().InstanceId)}
                >
                  <ProviderGlyph
                    driver={provider().Driver}
                    instanceId={provider().InstanceId}
                    name={provider().Name}
                    size={20}
                    surface="var(--badge-surface)"
                  />
                </button>
              );
            }}
          </For>
        </div>
        <Show when={addsProviders()}>
          <div class="shrink-0 p-1 pt-0">
            <button
              type="button"
              class={ADD_PROVIDER}
              aria-label="Add provider"
              data-tip="Add provider"
              data-tip-side="right"
              onClick={() => props.onSetup({ Kind: "add" })}
            >
              <Plus aria-hidden="true" />
            </button>
          </div>
        </Show>
      </div>
      <Combobox value={activeKey()} onItemHighlighted={setHighlighted}>
        <div class="flex min-h-0 flex-col border-r border-l border-border/70 bg-muted/40 [grid-area:models] group-data-searching/picker:border-l-0 max-sm:border-r-0">
          <div class="flex shrink-0 items-end">
            <div class="min-w-0 flex-1">
              <ComboboxSearchInput
                data-model-search
                ref={setSearch}
                type="text"
                placeholder="Search models..."
                aria-label="Search models"
                value={query()}
                onInput={(event) => setQuery(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
                  if (
                    !searching() &&
                    ((event.key === "ArrowLeft" && !event.shiftKey && query() === "") ||
                      (event.key === "Tab" && event.shiftKey))
                  ) {
                    event.preventDefault();
                    focusRail();
                  } else if (
                    event.key === "ArrowRight" &&
                    !event.shiftKey &&
                    event.currentTarget.selectionStart === query().length
                  ) {
                    const model = highlightedModel();
                    if (model !== undefined && !isActive(model)) choose(model);
                    else if (focusEffort()) event.preventDefault();
                  } else if (event.key === "Enter" && event.shiftKey) {
                    // The combobox answers Enter with a click, which carries no Shift.
                    const model = highlightedModel();
                    if (model === undefined) return;
                    event.preventDefault();
                    event.stopPropagation();
                    choose(model, true);
                  }
                }}
              />
            </div>
            <Show when={touch()}>
              <Button
                variant="ghost"
                size="icon-sm"
                class="me-2"
                aria-label="Close"
                onClick={props.onClose}
              >
                <X />
              </Button>
            </Show>
          </div>
          <div class={`${MODEL_LIST} ${rowCount() > 0 ? "flex-1" : "h-0"}`}>
            <ComboboxListVirtualized inline aria-label="Models">
              <div
                ref={trackScroll}
                class={`${MODEL_SCROLLER} ${getVirtualizedScrollFadeClassName(scrollEnds())}`}
                style={{ "overflow-y": "auto" }}
              >
                <div class="pl-2 pr-px">
                  <For each={models()} keyed={(model) => modelKey(model.InstanceId, model.Slug)}>
                    {(model, index) => (
                      <>
                        <Show when={index() > 0}>
                          <div class="h-0.5" />
                        </Show>
                        <ModelListRow
                          model={model()}
                          selected={isSelected(model())}
                          favoriteStarOnHover={tab() === FAVORITES_TAB && !searching()}
                          disabledReason={blockOf(model().InstanceId)}
                          shortcut={jumpShortcut(model())}
                          onChoose={(event) => choose(model(), event.shiftKey)}
                          onToggleFavorite={() =>
                            void dispatch(
                              toggleModelFavorite,
                              environment,
                              model().InstanceId,
                              model().Slug,
                            )
                          }
                        />
                      </>
                    )}
                  </For>
                  <Show when={list().Legacy}>
                    {(legacy) => (
                      <>
                        <Show when={models().length > 0}>
                          <div class="h-0.5" />
                        </Show>
                        <ComboboxItem
                          value={LEGACY_KEY}
                          aria-expanded={legacy().Expanded ? "true" : "false"}
                          class="group w-full cursor-pointer"
                          onClick={toggleLegacy}
                        >
                          <span class="text-sm leading-snug text-muted-foreground group-hover:text-foreground group-data-highlighted:text-foreground">
                            {legacy().Expanded ? "Show less" : "Show more"}
                          </span>
                        </ComboboxItem>
                      </>
                    )}
                  </Show>
                </div>
              </div>
            </ComboboxListVirtualized>
          </div>
          <Show
            when={setups().length > 0}
            fallback={
              <ComboboxEmpty class="empty:h-0">
                <Show when={rowCount() === 0}>
                  {tab() === FAVORITES_TAB && query() === ""
                    ? "No favorites yet"
                    : "No models found"}
                </Show>
              </ComboboxEmpty>
            }
          >
            <div class="max-h-44 shrink-0 overflow-y-auto border-t border-border/70 p-2">
              <For each={setups()}>
                {(provider) => (
                  <div class="px-1 py-1.5 text-xs leading-snug">
                    <p class="line-clamp-3 text-muted-foreground">{provider.Setup}</p>
                    <InlineButton
                      class="mt-1"
                      onClick={() =>
                        props.onSetup({ Kind: "setup", InstanceId: provider.InstanceId })
                      }
                    >
                      {setups().length > 1 ? `Set up ${provider.Name}` : "Open provider setup"}
                    </InlineButton>
                  </div>
                )}
              </For>
            </div>
          </Show>
          <For each={updates()}>
            {(notice) => (
              <p class="shrink-0 border-t border-border/70 px-3 py-2 text-xs leading-snug text-muted-foreground">
                {notice.Text}
                <Show when={notice.Updatable}>
                  {" "}
                  <InlineButton onClick={openProviderSettings}>Provider settings</InlineButton>
                </Show>
              </p>
            )}
          </For>
        </div>
      </Combobox>
      <div
        class="flex min-h-0 flex-col [grid-area:effort] max-sm:max-h-44 max-sm:border-t max-sm:border-l max-sm:border-border/70"
        ref={setColumn}
        onKeyDown={moveBetweenRows}
      >
        <div class={`${COLUMN_HEAD} flex h-8 items-center gap-2 text-[0.875rem]`}>
          <span>
            {props.traits?.Effort?.Descriptor.label ??
              (props.traits?.Others.length ? "Options" : "Effort")}
          </span>
          <span class="ml-auto min-w-0 truncate text-[0.75rem]">{sessionEffectiveModelName()}</span>
        </div>
        <div class="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain px-2 pt-2 pb-1.5">
          <Show
            when={
              props.traits !== null &&
              (props.traits.Effort !== null || props.traits.Others.length > 0)
            }
            fallback={<div class={EMPTY}>No effort levels</div>}
          >
            <Show when={props.traits!.Effort}>
              {(effort) => <EffortRows control={effort()} traits={props.traits!} />}
            </Show>
            <Show when={props.traits!.Others.length > 0}>
              <div
                class={`${STACK} ${props.traits!.Effort !== null ? "mt-1 border-t border-border/70 pt-1" : ""}`}
              >
                <For each={props.traits!.Others}>
                  {(control) =>
                    control.Kind === "boolean" ? (
                      <OptionSwitchRow descriptor={control.Descriptor} traits={props.traits!} />
                    ) : (
                      <OptionMenuRow descriptor={control.Descriptor} traits={props.traits!} />
                    )
                  }
                </For>
              </div>
            </Show>
          </Show>
        </div>
      </div>
      <PickerFooter traits={props.traits} target={props.target} />
    </div>
  );
}

function moveBetweenRows(event: KeyboardEvent & { currentTarget: HTMLElement }) {
  if (event.key === "ArrowLeft") {
    event.currentTarget
      .closest("[data-model-picker]")
      ?.querySelector<HTMLInputElement>("[data-model-search]")
      ?.focus();
    event.preventDefault();
    return;
  }
  const step = arrowStep(event.key);
  if (step === null) return;
  const rows = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>("[data-effort-row]:not(:disabled)"),
  );
  const next = focusStep(rows, step, "clamp");
  if (next === undefined) return;
  event.preventDefault();
  next.scrollIntoView({ block: "nearest" });
}

function usePick() {
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const sessionEffectiveModel = useSelect(effectiveModel, session);
  return {
    select: (traits: ITraits, descriptor: ISelectDescriptor, value: string) => {
      const current = sessionEffectiveModel();
      if (current === null) return;
      const next = withSelectValue(traits, current, descriptor, value);
      if (next !== null) void dispatch(setModelSelection, session, next);
    },
    toggle: (traits: ITraits, descriptorId: string, value: boolean) => {
      const current = sessionEffectiveModel();
      if (current === null) return;
      void dispatch(
        setModelSelection,
        session,
        withBooleanValue(traits, current, descriptorId, value),
      );
    },
    value: (descriptor: ISelectDescriptor) => {
      const current = sessionEffectiveModel();
      return current === null ? "" : selectValue(descriptor, current);
    },
  };
}

function EffortRows(props: { control: IColumnControl; traits: ITraits }) {
  const pick = usePick();
  return (
    <div role="radiogroup" aria-label={props.control.Descriptor.label} class={STACK}>
      <Show
        when={
          props.control.Kind === "select" ? (props.control.Descriptor as ISelectDescriptor) : null
        }
        fallback={
          <For each={[true, false]}>
            {(value) => {
              const checked = () =>
                ((props.control.Descriptor as IBooleanDescriptor).currentValue === true) === value;
              return (
                <EffortRow
                  label={value ? "On" : "Off"}
                  selected={checked()}
                  onPick={() => pick.toggle(props.traits, props.control.Descriptor.id, value)}
                />
              );
            }}
          </For>
        }
      >
        {(descriptor) => (
          <For each={selectableProviderOptionChoices(descriptor())}>
            {(option) => (
              <EffortRow
                label={option.label}
                description={option.description}
                isDefault={option.isDefault === true}
                selected={pick.value(descriptor()) === option.id}
                onPick={() => pick.select(props.traits, descriptor(), option.id)}
              />
            )}
          </For>
        )}
      </Show>
    </div>
  );
}

function EffortRow(props: {
  label: string;
  description?: string | undefined;
  isDefault?: boolean;
  selected: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      class={`${EFFORT_ROW} py-0`}
      aria-checked={props.selected ? "true" : "false"}
      tabindex={props.selected ? 0 : -1}
      data-effort-row
      data-effort-level
      data-tip={props.description}
      data-tip-side="right"
      onClick={props.onPick}
    >
      <span class={ROW_TEXT}>{props.label}</span>
      <Show
        when={props.selected}
        fallback={
          <Show when={props.isDefault}>
            <span class="text-[0.75rem] text-muted-foreground/70">Default</span>
          </Show>
        }
      >
        <Check />
      </Show>
    </button>
  );
}

function OptionMenuRow(props: { descriptor: ISelectDescriptor; traits: ITraits }) {
  const pick = usePick();
  const [open, setOpen] = createSignal(false);
  const choices = () => selectableProviderOptionChoices(props.descriptor);
  const current = () =>
    choices().find((choice) => choice.id === pick.value(props.descriptor))?.label ?? "";
  return (
    <>
      <button
        type="button"
        class={`${EFFORT_ROW} py-1`}
        data-effort-row
        tabindex={-1}
        aria-expanded={open() ? "true" : "false"}
        aria-label={`${props.descriptor.label}: ${current()}`}
        onClick={() => setOpen(!open())}
      >
        <span class={`${ROW_TEXT} flex flex-col`}>
          <span class={SMALL_MUTED}>{props.descriptor.label}</span>
          <span>{current()}</span>
        </span>
        <ChevronRight class={open() ? "rotate-90" : ""} />
      </button>
      <Show when={open()}>
        <div role="radiogroup" aria-label={props.descriptor.label} class={`${STACK} pl-2`}>
          <For each={choices()}>
            {(choice) => (
              <EffortRow
                label={choice.label}
                description={choice.description}
                isDefault={choice.isDefault === true}
                selected={pick.value(props.descriptor) === choice.id}
                onPick={() => {
                  pick.select(props.traits, props.descriptor, choice.id);
                  setOpen(false);
                }}
              />
            )}
          </For>
        </div>
      </Show>
    </>
  );
}

function OptionSwitchRow(props: { descriptor: IBooleanDescriptor; traits: ITraits }) {
  const pick = usePick();
  const checked = () => props.descriptor.currentValue === true;
  return (
    <label class={`${EFFORT_ROW} py-1 has-focus-visible:bg-foreground/9`}>
      <span class={`${ROW_TEXT} flex flex-col`}>
        <span class={SMALL_MUTED}>{props.descriptor.label}</span>
        <span>{checked() ? "On" : "Off"}</span>
      </span>
      <Switch
        size="sm"
        checked={checked()}
        aria-label={props.descriptor.label}
        data-effort-row
        tabindex={-1}
        onCheckedChange={(next) => pick.toggle(props.traits, props.descriptor.id, next)}
      />
    </label>
  );
}

function SpeedSegment(props: {
  checked: boolean;
  label: string;
  tip?: string | undefined;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={props.checked ? "true" : "false"}
      data-checked={props.checked ? "true" : undefined}
      class={FOOTER_SEGMENT}
      data-tip={props.tip}
      onClick={props.onPick}
    >
      <Show when={props.label === "Fast" || props.label === "Ultrafast"}>
        <Zap class={`size-3 ${boltClass(props.label === "Ultrafast")}`} />
      </Show>
      {props.label}
    </button>
  );
}

function PickerFooter(props: { traits: ITraits | null; target: IPickerTarget }) {
  const session = useProvider(ThreadSession);
  const sessionEffectiveRuntimeMode = useSelect(effectiveRuntimeMode, session);
  const pick = usePick();
  const [permissionsOpen, setPermissionsOpen] = createSignal(false);
  createEffect(
    () => props.target,
    (target) => {
      if (target.At === "permissions") setPermissionsOpen(true);
    },
  );
  const mode = () => RUNTIME_MODE_CONFIG[sessionEffectiveRuntimeMode()];
  const [permissions, setPermissions] = createSignal<HTMLButtonElement>();
  return (
    <div class="flex flex-wrap items-center gap-2 border-t border-border/70 bg-muted/40 px-3 py-2 [grid-area:footer]">
      <Show when={props.traits?.Speed ?? null}>
        {(speed) => (
          <div role="radiogroup" aria-label={speed().label} class={SEGMENTS}>
            <For each={selectableProviderOptionChoices(speed())}>
              {(option) => (
                <SpeedSegment
                  checked={pick.value(speed()) === option.id}
                  label={option.label}
                  tip={option.description}
                  onPick={() => pick.select(props.traits!, speed(), option.id)}
                />
              )}
            </For>
          </div>
        )}
      </Show>
      <Show when={props.traits?.Speed === null ? props.traits.Fast : null}>
        {(fast) => (
          <div role="radiogroup" aria-label={fast().label} class={SEGMENTS}>
            <For each={[false, true]}>
              {(value) => (
                <SpeedSegment
                  checked={(fast().currentValue === true) === value}
                  label={value ? "Fast" : "Standard"}
                  onPick={() => pick.toggle(props.traits!, fast().id, value)}
                />
              )}
            </For>
          </div>
        )}
      </Show>
      <Show when={props.traits?.Ultracode ?? null}>
        {(ultracode) => (
          <div class={SEGMENTS}>
            <button
              type="button"
              class={FOOTER_SEGMENT}
              aria-pressed={ultracode().currentValue === true ? "true" : "false"}
              data-checked={ultracode().currentValue === true ? "true" : undefined}
              onClick={() =>
                pick.toggle(props.traits!, ultracode().id, ultracode().currentValue !== true)
              }
            >
              <Workflow class="size-3" />
              {ultracode().label}
            </button>
          </div>
        )}
      </Show>
      <button
        type="button"
        class={`ml-auto flex h-7 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-2 py-0 text-[0.75rem] text-muted-foreground ${OPEN_HOVER} [&_svg]:size-3.5 [&_svg:last-child]:size-3`}
        ref={setPermissions}
        aria-label={`Permissions: ${mode().Label}`}
        aria-haspopup="menu"
        aria-expanded={permissionsOpen() ? "true" : "false"}
        onClick={() => setPermissionsOpen(!permissionsOpen())}
        onKeyDown={(event) => openMenuFromKeys(event, () => setPermissionsOpen(true))}
      >
        <Dynamic component={mode().Icon} />
        {mode().Label}
        <ChevronUp />
      </button>
      <Presence when={permissionsOpen() && permissions()}>
        {(anchor) => (
          <PermissionsPopup
            anchor={anchor()}
            align="end"
            onClose={() => setPermissionsOpen(false)}
          />
        )}
      </Presence>
    </div>
  );
}
