// Follows apps/web/src/components/settings/ProviderModelsSection.tsx.
import type { ModelCapabilities } from "@t3tools/contracts";
import { createMemo, createSignal, createUniqueId, flush, For, onSettled, Show } from "solid-js";
import { useDispatch, useProvider } from "treflex-solid";

import { newModelSlug, SLUG_PLACEHOLDERS } from "./customModelEditor";
import { CustomModelForm, type ICopyableModel } from "./CustomModelForm";
import Environment from "./Environment";
import { ArrowDown, ArrowUp, Pencil, Plus, Star, X } from "./icons";
import type { IWireServerConfig, IWireSettingsPatch } from "./Infrastructure/settings";
import type { IEditInstance } from "./instanceEdits";
import {
  allBuiltInHidden,
  bulkHiddenPatch,
  customModels,
  filterModels,
  groupModels,
  type IGroupedModel,
  type IModelGroup,
  instanceOf,
  type IProviderRow,
  MODEL_FILTER_THRESHOLD,
  modelFavoritePatch,
  modelHiddenPatch,
  modelMovePatch,
  removedModelPatch,
  withCustomModels,
} from "./providerSettings";
import { updateServerSettings } from "./Settings";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { Switch } from "./ui/Switch";

const GROUP_LABELS: Record<IModelGroup, string> = {
  favorite: "Favorites",
  visible: "All",
  hidden: "Hidden from picker",
};

const count = (value: number, one: string) => `${value} ${value === 1 ? one : `${one}s`}`;

function modelCount({ Models: models }: IProviderRow): string {
  const favorites = models.filter((model) => model.Favorite).length;
  const hidden = models.filter((model) => model.Hidden).length;
  return [
    count(models.filter((model) => model.Reported).length, "model"),
    ...(favorites > 0 ? [count(favorites, "favorite")] : []),
    ...(hidden > 0 ? [`${hidden} hidden`] : []),
  ].join(" · ");
}

export function ProviderModels(props: {
  row: IProviderRow;
  config: IWireServerConfig;
  /** Whether custom models can change, and whether the order, stars and picker choices can. */
  canManage: boolean;
  canPrefer: boolean;
  onEdit: IEditInstance;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const errorId = createUniqueId();
  const [filter, setFilter] = createSignal("");
  const [held, setHeld] = createSignal<ReadonlyMap<string, boolean>>(new Map());
  const [adding, setAdding] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [slug, setSlug] = createSignal("");
  const [error, setError] = createSignal<string | null>(null);
  const [editing, setEditing] = createSignal<string | null>(null);
  let addAttempt = 0;
  let editAttempt = 0;
  let awaited: string | null = null;
  let list: HTMLDivElement | undefined;

  const reported = () => props.row.Models.filter((model) => model.Reported).length;
  const filters = () => reported() > MODEL_FILTER_THRESHOLD;
  const filtering = () => filters() && filter().trim() !== "";
  const models = createMemo(() => groupModels(props.row.Models, held()));
  const shown = createMemo(() => (filtering() ? filterModels(models(), filter()) : models()));
  const hasFavorites = () => models().some((model) => model.Favorite);
  const heading = (index: number): string | null => {
    const group = shown()[index]?.Group;
    if (group === undefined || group === shown()[index - 1]?.Group) return null;
    return group === "hidden" || hasFavorites() ? GROUP_LABELS[group] : null;
  };
  const own = () => customModels(instanceOf(props.config.settings, props.row));
  const builtIn = (): ICopyableModel[] =>
    (
      props.config.providers.find((provider) => provider.instanceId === props.row.InstanceId)
        ?.models ?? []
    )
      .filter((model) => model.isCustom !== true)
      .map((model) => ({
        slug: model.slug,
        name: model.name,
        capabilities: model.capabilities as ModelCapabilities | null | undefined,
      }));
  const takesCustom = () => props.canManage && props.row.Driver !== "antigravity";
  const update = (patch: IWireSettingsPatch | null) => {
    if (patch !== null) void dispatch(updateServerSettings, environment, patch);
  };

  const scrollTo = (row: HTMLElement) => {
    awaited = null;
    row.scrollIntoView({ block: "nearest" });
  };
  const closeAdd = () => {
    addAttempt += 1;
    setSlug("");
    setError(null);
    setAdding(false);
  };
  const add = async () => {
    if (saving()) return;
    const typed = newModelSlug(slug(), props.row.Models);
    if ("Error" in typed) {
      setError(typed.Error);
      return;
    }
    const attempt = ++addAttempt;
    awaited = typed.Slug;
    setSaving(true);
    const saved = await props.onEdit(
      props.row,
      withCustomModels((entries) => [
        ...entries.filter((entry) => entry.slug !== typed.Slug),
        { slug: typed.Slug, name: typed.Slug, capabilities: null },
      ]),
    );
    setSaving(false);
    if (!saved) awaited = null;
    // Canceling bumps the attempt, so a late save can't close a box opened after it.
    if (!saved || attempt !== addAttempt) return;
    setFilter("");
    closeAdd();
    flush();
    const row = list?.querySelector<HTMLElement>(`[data-model-slug="${CSS.escape(typed.Slug)}"]`);
    if (awaited !== null && row) scrollTo(row);
  };
  const closeEditor = () => {
    editAttempt += 1;
    setEditing(null);
  };
  const remove = (model: string) => {
    if (editing() === model) closeEditor();
    setError(null);
    void props.onEdit(
      props.row,
      withCustomModels((entries) => entries.filter((entry) => entry.slug !== model)),
      props.canPrefer
        ? removedModelPatch(props.config.settings, props.row.InstanceId, model)
        : undefined,
    );
  };

  return (
    <>
      <div class="flex flex-wrap items-center gap-2 px-4 pt-3 pb-2">
        <Show when={filters()}>
          <Input
            size="sm"
            class="w-56 max-w-full"
            placeholder="Filter models"
            aria-label="Filter models"
            spellcheck="false"
            value={filter()}
            onInput={(event) => setFilter(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
              if (filter() === "" && !event.repeat) return;
              event.stopPropagation();
              setFilter("");
            }}
          />
        </Show>
        <Show when={props.row.Models.some((model) => !model.Custom && model.Reported)}>
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={!props.canPrefer}
            onClick={() => {
              setHeld(new Map());
              update(bulkHiddenPatch(props.row));
            }}
          >
            {allBuiltInHidden(props.row) ? "Enable all" : "Disable all"}
          </Button>
        </Show>
        <span class="text-[0.75rem] text-muted-foreground">{modelCount(props.row)}</span>
        <Show when={takesCustom() && !adding()}>
          <Button
            size="xs"
            variant="ghost-muted"
            class="-me-2 ml-auto"
            onClick={() => setAdding(true)}
          >
            <Plus class="size-3" />
            Add custom model
          </Button>
        </Show>
      </div>
      <div
        ref={(element) => {
          list = element;
        }}
      >
        <Show when={shown().length === 0}>
          <p class="m-0 px-4 py-3 text-xs text-muted-foreground">
            {filtering() ? "No models match." : "No models reported for this provider yet."}
          </p>
        </Show>
        <For each={shown()} keyed={(model) => model.Slug}>
          {(model, index) => (
            <>
              <Show when={heading(index())}>
                {(label) => (
                  <div
                    class={`px-4 pb-1.5 text-2xs text-muted-foreground ${index() === 0 ? "pt-3" : "pt-5"}`}
                  >
                    {label()}
                  </div>
                )}
              </Show>
              <ModelRow
                model={model()}
                canManage={props.canManage}
                canPrefer={props.canPrefer}
                movable={!filtering() && !model().Hidden}
                onMove={(direction) =>
                  modelMovePatch(props.row.InstanceId, models(), model().Slug, direction)
                }
                onPatch={update}
                onFavorite={() =>
                  update(modelFavoritePatch(props.row.InstanceId, model().Slug, !model().Favorite))
                }
                onShow={(visible) => {
                  const { Slug: toggled, Hidden: hidden } = model();
                  setHeld((places) =>
                    places.has(toggled) ? places : new Map(places).set(toggled, hidden),
                  );
                  update(modelHiddenPatch(props.row.InstanceId, toggled, !visible));
                }}
                onEdit={() => {
                  editAttempt += 1;
                  const toggled = model().Slug;
                  setEditing((open) => (open === toggled ? null : toggled));
                }}
                onRemove={() => remove(model().Slug)}
                onMounted={(row) => {
                  if (row.dataset.modelSlug === awaited) scrollTo(row);
                }}
              />
              <Show
                when={
                  takesCustom() && editing() === model().Slug
                    ? own().find((entry) => entry.slug === model().Slug)
                    : undefined
                }
              >
                {(entry) => (
                  <CustomModelForm
                    driver={props.row.Driver}
                    entry={entry()}
                    builtIn={builtIn()}
                    onEdited={() => {
                      editAttempt += 1;
                    }}
                    onCancel={closeEditor}
                    onSave={(next) => {
                      const attempt = ++editAttempt;
                      void props
                        .onEdit(
                          props.row,
                          withCustomModels((entries) =>
                            entries.map((held) => (held.slug === next.slug ? next : held)),
                          ),
                        )
                        .then((saved) => {
                          if (saved && attempt === editAttempt) setEditing(null);
                        });
                    }}
                  />
                )}
              </Show>
            </>
          )}
        </For>
      </div>
      <Show when={takesCustom() && adding()}>
        <div>
          <NewModelBox
            value={slug()}
            placeholder={SLUG_PLACEHOLDERS[props.row.Driver] ?? "model-slug"}
            saving={saving()}
            errorId={error() === null ? undefined : errorId}
            onInput={(next) => {
              setSlug(next);
              setError(null);
            }}
            onAdd={() => void add()}
            onCancel={closeAdd}
          />
          <Show when={error()}>
            {(problem) => (
              <p id={errorId} role="alert" class="m-0 px-4 pb-3 text-xs text-destructive">
                {problem()}
              </p>
            )}
          </Show>
        </div>
      </Show>
    </>
  );
}

function NewModelBox(props: {
  value: string;
  placeholder: string;
  saving: boolean;
  errorId: string | undefined;
  onInput: (value: string) => void;
  onAdd: () => void;
  onCancel: () => void;
}) {
  let input: HTMLInputElement | undefined;
  onSettled(() => {
    input?.focus();
  });
  return (
    <div class="flex flex-col gap-2 px-4 py-3 sm:flex-row">
      <Input
        ref={(element) => {
          input = element;
        }}
        size="sm"
        aria-label="Model ID"
        aria-invalid={props.errorId === undefined ? undefined : "true"}
        aria-describedby={props.errorId}
        readonly={props.saving}
        value={props.value}
        placeholder={props.placeholder}
        spellcheck="false"
        onInput={(event) => props.onInput(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.isComposing || event.keyCode === 229) return;
          if (event.key !== "Escape" && event.key !== "Enter") return;
          event.preventDefault();
          event.stopPropagation();
          if (event.key === "Enter") props.onAdd();
          else props.onCancel();
        }}
      />
      <div class="flex shrink-0 gap-2">
        <Button size="sm" variant="outline" disabled={props.saving} onClick={() => props.onAdd()}>
          Add
        </Button>
        <Button size="sm" variant="ghost" onClick={() => props.onCancel()}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

const NOTE = "font-mono text-[0.6875rem] font-normal text-muted-foreground";

function ModelRow(props: {
  model: IGroupedModel;
  canManage: boolean;
  canPrefer: boolean;
  /** Whether the row offers its place in the order: not while hidden, or in a filtered list. */
  movable: boolean;
  onMove: (direction: -1 | 1) => IWireSettingsPatch | null;
  onPatch: (patch: IWireSettingsPatch | null) => void;
  onFavorite: () => void;
  onShow: (visible: boolean) => void;
  onEdit: () => void;
  onRemove: () => void;
  onMounted: (row: HTMLElement) => void;
}) {
  const model = () => props.model;
  let element: HTMLDivElement | undefined;
  onSettled(() => {
    if (element !== undefined) props.onMounted(element);
  });
  return (
    <div
      ref={(held) => {
        element = held;
      }}
      data-model-slug={model().Slug}
      class="flex items-center gap-1 py-1.5 pr-4 pl-2.5 max-md:flex-wrap"
    >
      <Button
        variant="ghost-muted"
        size="icon-micro"
        disabled={!props.canPrefer}
        aria-label={
          model().Favorite
            ? `Remove ${model().Name} from favorites`
            : `Add ${model().Name} to favorites`
        }
        aria-pressed={model().Favorite ? "true" : "false"}
        data-tip={model().Favorite ? "Remove from favorites" : "Add to favorites"}
        onClick={() => props.onFavorite()}
      >
        <Star class={model().Favorite ? "size-3 fill-current text-warning" : "size-3"} />
      </Button>
      <span
        class={`flex min-w-0 flex-1 items-center gap-2 pl-1 text-[0.875rem] max-md:flex-col max-md:items-start max-md:gap-0 ${model().Hidden ? "text-muted-foreground" : ""}`}
      >
        {model().Name}
        <Show when={model().Name !== model().Slug}>
          <code class={`${NOTE} max-md:max-w-full max-md:truncate`}>{model().Slug}</code>
        </Show>
        <Show when={model().Custom}>
          <span class="shrink-0 text-2xs text-muted-foreground/70">custom</span>
        </Show>
      </span>
      <span class="contents max-md:order-last max-md:flex max-md:basis-full max-md:pl-7 max-md:empty:hidden">
        <For each={model().Tags}>
          {(tag) => (
            <span class="mr-3 text-[0.75rem] whitespace-nowrap text-muted-foreground">{tag}</span>
          )}
        </For>
      </span>
      <Show when={props.movable}>
        <Button
          variant="ghost-muted"
          size="icon-micro"
          aria-label={`Move ${model().Name} up`}
          data-tip="Move up"
          disabled={!props.canPrefer || props.onMove(-1) === null}
          onClick={() => props.onPatch(props.onMove(-1))}
        >
          <ArrowUp class="size-3" />
        </Button>
        <Button
          variant="ghost-muted"
          size="icon-micro"
          aria-label={`Move ${model().Name} down`}
          data-tip="Move down"
          disabled={!props.canPrefer || props.onMove(1) === null}
          onClick={() => props.onPatch(props.onMove(1))}
        >
          <ArrowDown class="size-3" />
        </Button>
      </Show>
      <Show when={model().Custom}>
        <Button
          variant="ghost-muted"
          size="icon-micro"
          disabled={!props.canManage}
          aria-label={`Edit ${model().Slug}`}
          data-tip="Edit name and options"
          onClick={() => props.onEdit()}
        >
          <Pencil class="size-3" />
        </Button>
        <Button
          variant="ghost-muted"
          size="icon-micro"
          disabled={!props.canManage}
          aria-label={`Remove ${model().Slug}`}
          data-tip="Remove custom model"
          onClick={() => props.onRemove()}
        >
          <X class="size-3" />
        </Button>
      </Show>
      <span
        class="ml-2 inline-flex shrink-0"
        data-tip={
          model().Custom
            ? "Custom models are always shown in the picker"
            : model().Hidden
              ? "Hidden from picker"
              : "Shown in picker"
        }
      >
        <Switch
          size="sm"
          checked={!model().Hidden}
          aria-label={`Show ${model().Name} in the model picker`}
          disabled={!props.canPrefer || model().Custom}
          onCheckedChange={(visible) => props.onShow(visible)}
        />
      </span>
    </div>
  );
}
