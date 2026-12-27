// Follows ProviderEnvironmentSection and ProviderEnvironmentFieldRow in
// apps/web/src/components/settings/ProviderInstanceCard.tsx.
import type { SecretRequestSource } from "@t3tools/client-runtime/secret-request";
import type { SecretReference } from "@t3tools/contracts";
import { createSignal, createUniqueId, For, Show } from "solid-js";

import { Lock, LockOpen, Plus, X } from "./icons";
import { ClearButton, LockableRow } from "./ProviderForm";
import type { IInstanceLocks } from "./providerSettings";
import {
  blocksSave,
  type IVariable,
  type IVariableRow,
  type IVariablesDraft,
  newVariableRow,
  type ProviderEnvironmentField,
  reconcileVariables,
  renameVariable,
  setVariableSecret,
  setVariableValue,
  toggleSensitive,
  variableRows,
  variablesToSave,
} from "./providerVariables";
import { seedRows } from "./rowsDraft";
import { SecretSourceInput } from "./SecretSourceInput";
import { SettingsRowFrame } from "./SettingsView";
import { Button } from "./ui/Button";
import { DraftInput } from "./ui/DraftInput";

const typedValue = (variable: IVariable | undefined) =>
  variable === undefined || variable.valueRedacted === true ? "" : variable.value;

/** A variable the driver asks for by name, such as an API key. */
export function VariableFieldRow(props: {
  field: ProviderEnvironmentField;
  variable: IVariable | undefined;
  idPrefix: string;
  locked: string | undefined;
  sources: readonly SecretRequestSource[];
  onChange: (value: string | SecretReference | null) => void;
}) {
  const id = () => `${props.idPrefix}-environment-${props.field.name}`;
  const text = () => {
    const value = typedValue(props.variable);
    return typeof value === "string" ? value : "";
  };
  return (
    <LockableRow
      title={<label for={id()}>{props.field.label}</label>}
      description={props.field.description}
      locked={props.locked}
      control={
        <div class="flex w-full min-w-0 items-start gap-2 md:w-80">
          <Show
            when={props.field.sensitive === false}
            fallback={
              <SecretSourceInput
                id={id()}
                label={props.field.label}
                value={typedValue(props.variable)}
                configured={props.variable?.valueRedacted === true}
                sources={props.sources}
                placeholder={props.field.placeholder}
                onCommit={props.onChange}
                onSecretChange={props.onChange}
              />
            }
          >
            <DraftInput
              dir="ltr"
              id={id()}
              size="sm"
              class="min-w-0 flex-1"
              autocomplete="off"
              value={text()}
              placeholder={props.field.placeholder}
              spellcheck="false"
              onCommit={props.onChange}
            />
          </Show>
          <Show when={props.variable}>
            <ClearButton label={props.field.label} onClick={() => props.onChange(null)} />
          </Show>
        </div>
      }
    />
  );
}

export function VariablesRow(props: {
  variables: readonly IVariable[];
  locks: IInstanceLocks | null;
  sources: readonly SecretRequestSource[];
  onSave: (variables: IVariable[]) => void;
}) {
  const id = createUniqueId();
  const [draft, setDraft] = createSignal<IVariablesDraft>((held) =>
    held === undefined
      ? seedRows(props.variables, (variables) => variableRows(variables))
      : reconcileVariables(held, props.variables),
  );
  const rows = () => draft().Rows;
  const pinned = (row: IVariableRow) => props.locks?.Variables.has(row.Variable.name) === true;
  const change = (next: readonly IVariableRow[]) => {
    const saved = variablesToSave(next);
    setDraft((held) => ({ ...held, Rows: next, ...(saved === null ? {} : { Sent: saved }) }));
    if (saved !== null) props.onSave(saved);
  };
  return (
    <SettingsRowFrame
      title="Variables"
      description="API keys, base URLs, and other per-instance CLI settings."
      control={
        <Button
          size="sm"
          variant="outline"
          onClick={() => setDraft((held) => ({ ...held, Rows: [...held.Rows, newVariableRow()] }))}
        >
          <Plus class="size-3" />
          Add variable
        </Button>
      }
    >
      <Show when={rows().length > 0}>
        <div class="mt-3 min-w-0 space-y-2 pb-3.5">
          <For each={rows()} keyed={(row) => row.Id}>
            {(row, index) => (
              <Show
                when={!pinned(row())}
                fallback={
                  <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                    <code class="min-w-0 truncate text-xs sm:w-44 sm:shrink-0">
                      {row().Variable.name}
                    </code>
                    <span class="text-xs text-muted-foreground">{props.locks?.Reason}</span>
                  </div>
                }
              >
                <VariableRow
                  row={row()}
                  id={`${id}-${row().Id}`}
                  number={index() + 1}
                  sources={props.sources}
                  onName={(name) => {
                    // Named like a pinned variable, the row would show as the policy's for good.
                    if (props.locks?.Variables.has(name.trim()) === true) return;
                    change(renameVariable(rows(), row().Id, name));
                  }}
                  onValue={(value) => change(setVariableValue(rows(), row().Id, value))}
                  onSecret={(secret) => change(setVariableSecret(rows(), row().Id, secret))}
                  onToggle={() => change(toggleSensitive(rows(), row().Id))}
                  onRemove={() => change(rows().filter((held) => held.Id !== row().Id))}
                />
              </Show>
            )}
          </For>
          <p class="m-0 text-xs text-muted-foreground">
            Sensitive values are stored separately and never returned to the app.
            <Show when={rows().some((row) => row.Variable.valueRedacted === true)}>
              {" "}
              Enter a new value to rename a saved one or make it plain text.
            </Show>
          </p>
        </div>
      </Show>
    </SettingsRowFrame>
  );
}

function VariableRow(props: {
  row: IVariableRow;
  id: string;
  number: number;
  sources: readonly SecretRequestSource[];
  onName: (name: string) => void;
  onValue: (value: string) => void;
  onSecret: (secret: SecretReference | null) => void;
  onToggle: () => void;
  onRemove: () => void;
}) {
  const variable = () => props.row.Variable;
  const stored = () => variable().valueRedacted === true;
  const name = () => variable().name || props.number;
  return (
    <div class="flex min-w-0 flex-col gap-1.5 rounded-lg border p-2">
      <div class="flex min-w-0 items-center gap-1.5">
        <DraftInput
          size="sm"
          font="mono"
          class="min-w-0 flex-1"
          value={variable().name}
          disabled={stored()}
          placeholder="VARIABLE_NAME"
          spellcheck="false"
          aria-label={`Environment variable name ${props.number}`}
          aria-invalid={!stored() && blocksSave(props.row) ? "true" : undefined}
          onCommit={props.onName}
        />
        <Button
          size="icon-micro"
          variant="ghost-destructive"
          aria-label={`Remove environment variable ${name()}`}
          onClick={props.onRemove}
        >
          <X class="size-3" />
        </Button>
      </div>
      <div class="flex min-w-0 items-start gap-1.5">
        <Show
          when={variable().sensitive}
          fallback={
            <DraftInput
              size="sm"
              font="mono"
              class="min-w-0 flex-1"
              value={typeof variable().value === "string" ? (variable().value as string) : ""}
              autocomplete="off"
              placeholder="value"
              spellcheck="false"
              aria-label={`Environment variable value ${props.number}`}
              onCommit={props.onValue}
            />
          }
        >
          <SecretSourceInput
            id={props.id}
            label={`Environment variable value ${props.number}`}
            value={typedValue(variable())}
            configured={stored()}
            sources={props.sources}
            placeholder="value"
            onCommit={props.onValue}
            onSecretChange={props.onSecret}
          />
        </Show>
        <Show when={typeof variable().value === "string"}>
          <span
            class="inline-flex self-center"
            data-tip={variable().sensitive ? "Sensitive, stored separately" : "Plain text"}
          >
            <Button
              size="icon-micro"
              variant="ghost-muted"
              disabled={stored()}
              aria-pressed={variable().sensitive ? "true" : "false"}
              aria-label={`Mark environment variable ${name()} as sensitive`}
              onClick={props.onToggle}
            >
              <Show when={variable().sensitive} fallback={<LockOpen class="size-3" />}>
                <Lock class="size-3" />
              </Show>
            </Button>
          </span>
        </Show>
      </div>
    </div>
  );
}
