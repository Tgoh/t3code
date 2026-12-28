// Follows apps/web/src/components/usage/UsagePriceOverrides.tsx, for this client's one environment.
import { AuthSettingsWriteScope, EnvironmentId, sessionGrantsScope } from "@t3tools/contracts";
import { mSource } from "gt-i18n";
import { createMemo, createSignal, createUniqueId, For, onSettled, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { Plus, RotateCcw, X } from "./icons";
import type { IWireSettingsPatch } from "./Infrastructure/settings";
import { machineName } from "./MaintenancePage";
import { trySettings } from "./Settings";
import {
  isEmptyUsagePriceDraft,
  isUsagePriceEdit,
  USAGE_PRICE_FIELDS,
  usageAliasCell,
  usagePriceCell,
  type UsagePriceDraft,
  type UsagePriceField,
  usagePriceTableChanges,
  usagePriceTableErrors,
  type UsagePriceTarget,
} from "./stockFiles";
import { Button } from "./ui/Button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/Dialog";
import { Input } from "./ui/Input";

// The table looks of apps/web/src/components/ui/table.tsx.
const ROW = "border-b transition-colors hover:bg-muted/50";
const HEAD = "h-10 px-2 text-left align-middle font-medium whitespace-nowrap text-foreground";
const CELL = "p-2 align-middle whitespace-nowrap";
const WRAPPING_CELL = "p-2 align-middle whitespace-normal";

const isBlank = (draft: UsagePriceDraft) =>
  (draft.alias ?? "").trim() === "" &&
  Object.values(draft.values).every((value) => value.trim() === "");

const has = (table: object | null, model: string) => Object.hasOwn(table ?? {}, model);

export function UsagePricesDialog(props: {
  /** The models the page's window reports, offered as they're typed. */
  usedModels: readonly string[];
  /** The model to price, or null to open on what's saved. */
  model: string | null;
  onClose: () => void;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const id = createUniqueId();
  const target = createMemo((): UsagePriceTarget => {
    const config = environmentState().Replica.Config;
    const settings = config?.settings;
    return {
      environmentId: EnvironmentId.make(environmentState().EnvironmentId),
      label: machineName(environmentState()),
      prices: settings?.usagePriceOverrides ?? null,
      aliases:
        config?.environment.capabilities.usageModelAliases === true
          ? (settings?.usageModelAliases ?? null)
          : null,
      unavailable: null,
    };
  });
  const targets = () => [target()];
  const canEdit = () => sessionGrantsScope(environmentState().Session, AuthSettingsWriteScope);
  const isCustom = (model: string) => has(target().prices, model) || has(target().aliases, model);

  const [drafts, setDrafts] = createSignal<readonly UsagePriceDraft[]>(
    untrack(() =>
      props.model === null || isCustom(props.model)
        ? []
        : [{ id: "new:initial", model: props.model, isNew: true, values: {} }],
    ),
  );
  const [saving, setSaving] = createSignal(false);
  const [outcome, setOutcome] = createSignal<{ Saved: boolean; Text: string } | null>(null);
  // Removing a focused row blurs it during the render, which writes this.
  const [editingRow, setEditingRow] = createSignal<string | null>(null, { ownedWrite: true });
  let nextRow = 0;
  let focusRow: string | null = null;

  const customModels = createMemo(() =>
    [
      ...new Set([...Object.keys(target().prices ?? {}), ...Object.keys(target().aliases ?? {})]),
    ].sort(),
  );
  const models = createMemo(() => [...new Set([...customModels(), ...props.usedModels])].sort());
  const rows = createMemo((): readonly UsagePriceDraft[] => {
    const added = drafts().filter((draft) => draft.isNew);
    // The stream can deliver a saved row before the save itself answers.
    const landing = new Set(saving() ? added.map((draft) => draft.model.trim()) : []);
    return [
      ...customModels()
        .filter((model) => !landing.has(model))
        .map(
          (model) =>
            drafts().find((draft) => draft.id === `model:${model}`) ?? {
              id: `model:${model}`,
              model,
              isNew: false,
              values: {},
            },
        ),
      ...added,
    ];
  });
  const staged = createMemo(() => drafts().filter((draft) => !isEmptyUsagePriceDraft(draft)));
  const errors = createMemo(() => {
    const found = usagePriceTableErrors(targets(), staged(), "en", mSource);
    for (const draft of staged()) {
      if (!draft.isNew) continue;
      const model = draft.model.trim();
      if (model === "") found.set(draft.id, { message: "Enter a model ID.", incomplete: false });
      else if (
        !saving() &&
        (customModels().includes(model) ||
          drafts().some((other) => other.id !== draft.id && other.model.trim() === model))
      )
        found.set(draft.id, {
          message: "This model already has a row. Edit its prices there.",
          incomplete: false,
        });
    }
    return found;
  });
  /** A row's error, held back while a new row has only its model, or a price is still to type. */
  const shownError = (row: UsagePriceDraft): string | null => {
    const error = errors().get(row.id);
    if (error === undefined) return null;
    if (error.incomplete && (editingRow() === row.id || (row.isNew && isBlank(row)))) return null;
    return error.message;
  };
  const hasChanges = () => staged().length > 0;
  const locked = () => saving() || !canEdit() || target().prices === null;

  const putDraft = (draft: UsagePriceDraft) => {
    setOutcome(null);
    const untouched =
      !draft.isNew &&
      draft.removed !== true &&
      draft.alias === undefined &&
      Object.keys(draft.values).length === 0;
    setDrafts((held) => {
      if (untouched) return held.filter((entry) => entry.id !== draft.id);
      return held.some((entry) => entry.id === draft.id)
        ? held.map((entry) => (entry.id === draft.id ? draft : entry))
        : [...held, draft];
    });
  };
  const editPrice = (row: UsagePriceDraft, field: UsagePriceField, value: string) => {
    const { [field]: _held, ...rest } = row.values;
    const saved = !row.isNew && usagePriceCell(targets(), row.model, field, mSource).value;
    putDraft({ ...row, values: value === saved ? rest : { ...rest, [field]: value } });
  };
  const editAlias = (row: UsagePriceDraft, value: string) => {
    const { alias: _alias, ...rest } = row;
    const saved = !row.isNew && usageAliasCell(targets(), row.model, mSource).value;
    if (value !== saved) return putDraft({ ...rest, alias: value });
    // A restored mapping hides the price fields, so what was typed in them goes too.
    putDraft({ ...rest, values: value === "" ? rest.values : {} });
  };
  const addRow = () => {
    const row = `new:${nextRow++}`;
    focusRow = row;
    putDraft({ id: row, model: "", isNew: true, values: {} });
  };
  const discard = () => {
    setDrafts([]);
    setOutcome(null);
  };
  const save = async () => {
    if (locked() || errors().size > 0 || !hasChanges()) return;
    const { changes } = usagePriceTableChanges(target(), staged());
    const prices = changes.flatMap((change) =>
      "price" in change ? [[change.model, change.price] as const] : [],
    );
    const aliases = changes.flatMap((change) =>
      "alias" in change ? [[change.model, change.alias] as const] : [],
    );
    if (aliases.length > 0 && target().aliases === null) {
      setOutcome({ Saved: false, Text: "Update server to map models" });
      return;
    }
    const patch: IWireSettingsPatch = {
      ...(prices.length > 0 ? { usagePriceOverrides: Object.fromEntries(prices) } : {}),
      ...(aliases.length > 0 ? { usageModelAliases: Object.fromEntries(aliases) } : {}),
    };
    setSaving(true);
    setOutcome(null);
    const refusal =
      changes.length === 0 ? null : ((await dispatch(trySettings, environment, patch)) ?? null);
    if (refusal === null) setDrafts([]);
    setSaving(false);
    setOutcome(
      refusal === null
        ? { Saved: true, Text: "Saved" }
        : { Saved: false, Text: `Not saved · ${refusal}` },
    );
  };

  const PriceRow = (rowProps: { row: UsagePriceDraft }) => {
    let modelInput: HTMLInputElement | undefined;
    const row = () => rowProps.row;
    const named = () => row().model || "new model";
    const aliasCell = () => usageAliasCell(targets(), row().model, mSource);
    const alias = () => (row().alias ?? aliasCell().value).trim();
    const error = () => shownError(row());
    const resetLabel = () =>
      row().removed === true ? "Undo reset" : row().isNew ? "Remove row" : "Reset to automatic";
    onSettled(() => {
      if (focusRow !== rowProps.row.id) return;
      focusRow = null;
      modelInput?.focus();
    });
    return (
      <tr
        class={`${ROW} last:border-0`}
        onFocusIn={() => setEditingRow(row().id)}
        onFocusOut={(event) => {
          const next = event.relatedTarget;
          if (!(next instanceof Node && event.currentTarget.contains(next))) setEditingRow(null);
        }}
      >
        <td class={WRAPPING_CELL}>
          <Show
            when={row().isNew}
            fallback={
              <span
                class={`block break-all ${row().removed === true ? "text-muted-foreground line-through" : ""}`}
              >
                {row().model}
              </span>
            }
          >
            <Input
              ref={(element) => (modelInput = element)}
              size="compact"
              value={row().model}
              aria-label="New model ID"
              aria-invalid={error() === null ? undefined : "true"}
              list={`${id}-models`}
              placeholder="Model ID"
              autocomplete="off"
              spellcheck="false"
              disabled={locked()}
              onInput={(event) => putDraft({ ...row(), model: event.currentTarget.value })}
            />
          </Show>
          <Show when={error()}>
            {(message) => (
              <p role="alert" class="mt-1 text-xs text-destructive">
                {message()}
              </p>
            )}
          </Show>
        </td>
        <Show
          when={row().removed !== true}
          fallback={
            <td colspan={5} class={`${CELL} text-muted-foreground`}>
              Automatic pricing after saving
            </td>
          }
        >
          <td class={CELL}>
            <Input
              size="compact"
              value={row().alias ?? aliasCell().value}
              aria-label={`Map ${named()} to model`}
              list={`${id}-aliases`}
              placeholder={row().isNew ? "Optional" : aliasCell().placeholder}
              autocomplete="off"
              spellcheck="false"
              disabled={locked()}
              onInput={(event) => editAlias(row(), event.currentTarget.value)}
            />
          </td>
          <Show
            when={alias() === ""}
            fallback={
              <td colspan={4} class={WRAPPING_CELL}>
                <span class="break-all text-muted-foreground">Counted as {alias()}</span>
              </td>
            }
          >
            <For each={USAGE_PRICE_FIELDS}>
              {(field) => {
                const cell = () => usagePriceCell(targets(), row().model, field.key, mSource);
                const value = () => row().values[field.key] ?? (row().isNew ? "" : cell().value);
                const placeholder = () => {
                  if (!row().isNew) return cell().placeholder;
                  return field.optional ? "Input rate" : "0.00";
                };
                return (
                  <td class={CELL}>
                    <Input
                      size="compact"
                      font="mono"
                      inputmode="decimal"
                      aria-label={`${mSource(field.label)} price for ${named()}`}
                      value={value()}
                      placeholder={placeholder()}
                      autocomplete="off"
                      disabled={locked()}
                      onInput={(event) => {
                        const input = event.currentTarget;
                        if (isUsagePriceEdit(value(), input.value))
                          editPrice(row(), field.key, input.value);
                        else input.value = value();
                      }}
                    />
                  </td>
                );
              }}
            </For>
          </Show>
        </Show>
        <td class={CELL}>
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={locked()}
            aria-label={`${resetLabel()}: ${named()}`}
            data-tip={resetLabel()}
            onClick={() => {
              if (row().isNew) setDrafts((held) => held.filter((entry) => entry.id !== row().id));
              else putDraft({ ...row(), removed: row().removed !== true });
            }}
          >
            <Show when={row().isNew} fallback={<RotateCcw />}>
              <X />
            </Show>
          </Button>
        </td>
      </tr>
    );
  };

  return (
    <Dialog
      keepsOnOutsidePress
      onClose={() => {
        if (!saving()) props.onClose();
      }}
    >
      <DialogPopup size="4xl">
        <DialogHeader>
          <DialogTitle>Custom model prices</DialogTitle>
          <DialogDescription>
            Prices and mappings apply to all past and future usage on {target().label}.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <p class="text-right text-xs text-muted-foreground">USD / million tokens</p>
          <div class="min-w-0 overflow-hidden rounded-lg border border-border">
            <div class="relative w-full overflow-x-auto">
              <table class="w-full min-w-180 table-fixed text-xs" aria-label="Custom model prices">
                <colgroup>
                  <col class="w-[22%]" />
                  <col class="w-[18%]" />
                  <For each={USAGE_PRICE_FIELDS}>{() => <col />}</For>
                  <col class="w-10" />
                </colgroup>
                <thead>
                  <tr class={ROW}>
                    <th class={HEAD}>Model ID</th>
                    <th class={HEAD}>Map to</th>
                    <For each={USAGE_PRICE_FIELDS}>
                      {(field) => <th class={HEAD}>{mSource(field.label)}</th>}
                    </For>
                    <th class={HEAD}>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label="Add model price"
                        data-tip="Add model price"
                        disabled={locked()}
                        onClick={addRow}
                      >
                        <Plus />
                      </Button>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <For
                    each={rows()}
                    keyed={(row) => row.id}
                    fallback={
                      <tr>
                        <td colspan={7} class="px-2 py-8 text-center text-muted-foreground">
                          {target().prices === null
                            ? "Prices not loaded"
                            : "No custom prices or mappings. Add a row to set one."}
                        </td>
                      </tr>
                    }
                  >
                    {(row) => <PriceRow row={row()} />}
                  </For>
                </tbody>
              </table>
            </div>
          </div>
          <datalist id={`${id}-models`}>
            <For each={models().filter((model) => !customModels().includes(model))}>
              {(model) => <option value={model} />}
            </For>
          </datalist>
          <datalist id={`${id}-aliases`}>
            <For each={models().filter((model) => !has(target().aliases, model))}>
              {(model) => <option value={model} />}
            </For>
          </datalist>
          <p class="text-xs text-muted-foreground">
            Blank cache rates use the input price. Enter 0 for free tokens. A mapped model’s usage
            counts as the model it maps to.
          </p>
          <Show when={!canEdit()}>
            <p class="text-xs text-muted-foreground">
              This connection lacks permission to change settings on {target().label}.
            </p>
          </Show>
        </DialogPanel>
        <DialogFooter variant="bare" class="items-center">
          <span
            role="status"
            class={`text-xs sm:flex-1 ${outcome()?.Saved === false ? "text-destructive" : "text-muted-foreground"}`}
          >
            {outcome()?.Text ?? (hasChanges() ? `Changes apply to ${target().label}` : "")}
          </span>
          <div class="flex w-full flex-wrap justify-end gap-2 sm:w-auto">
            <Show when={hasChanges()}>
              <Button variant="ghost" disabled={saving()} onClick={discard}>
                Discard changes
              </Button>
            </Show>
            <Button
              disabled={locked() || !hasChanges() || errors().size > 0}
              onClick={() => void save()}
            >
              {saving() ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
