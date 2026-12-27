// Follows apps/web/src/components/settings/ProviderSettingsForm.tsx.
import type { SecretRequestSource } from "@t3tools/client-runtime/secret-request";
import { isSecretReference, type SecretReference } from "@t3tools/contracts";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, Match, Show, Switch as SolidSwitch } from "solid-js";

import { Plus, X } from "./icons";
import {
  commandArguments,
  configOf,
  configText,
  type IFormDefinition,
  type IProviderField,
  isLocalAcp,
  providerFields,
  rejectsText,
  selectValue,
  withField,
} from "./providerFields";
import {
  type IInstanceEdit,
  type IInstanceLocks,
  type IWireInstance,
  withConfig,
} from "./providerSettings";
import {
  argumentRow,
  argumentRows,
  type IArgumentRow,
  type IRowsDraft,
  reconcileRows,
  seedRows,
} from "./rowsDraft";
import { SecretInput } from "./SecretInput";
import { SecretSourceInput } from "./SecretSourceInput";
import { SettingsRowFrame } from "./SettingsView";
import { Button, inlineButtonVariants } from "./ui/Button";
import { DraftInput } from "./ui/DraftInput";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";
import { Switch } from "./ui/Switch";
import { Textarea } from "./ui/Textarea";

const CONTROL_WIDTH = "w-full md:w-56";

/** A setting whose control is off, with the reason, while the organization's policy pins it. */
export function LockableRow(props: {
  title: JSX.Element;
  description?: JSX.Element;
  control: JSX.Element;
  locked: string | undefined;
  children?: JSX.Element;
}) {
  return (
    <SettingsRowFrame
      title={props.title}
      description={
        props.locked === undefined ? (
          props.description
        ) : (
          <>
            {props.description} {props.locked}
          </>
        )
      }
      control={
        <Show when={props.locked !== undefined} fallback={props.control}>
          <div inert aria-disabled="true" class="flex min-w-0 opacity-50 select-none max-md:w-full">
            {props.control}
          </div>
        </Show>
      }
    >
      {props.children}
    </SettingsRowFrame>
  );
}

export function ProviderForm(props: {
  definition: IFormDefinition;
  instance: IWireInstance;
  idPrefix: string;
  locks: IInstanceLocks | null;
  sources: readonly SecretRequestSource[];
  onEdit: (edit: IInstanceEdit) => void;
}) {
  const fields = createMemo(() => providerFields(props.definition, props.instance.config));
  const locked = (key: string) =>
    props.locks?.Config.has(key) === true ? props.locks.Reason : undefined;
  return (
    <>
      <For each={fields()} keyed={(field) => field.Key}>
        {(field) => (
          <FieldRow
            field={field()}
            config={props.instance.config}
            id={`${props.idPrefix}-${field().Key}`}
            locked={locked(field().Key)}
            sources={props.sources}
            onChange={(value) => {
              const changed = field();
              props.onEdit((instance) =>
                withConfig(instance, withField(instance.config, changed, value)),
              );
            }}
          />
        )}
      </For>
      <Show when={isLocalAcp(props.definition, props.instance.config)}>
        <ArgumentRows
          args={commandArguments(props.instance.config)}
          locked={locked("commandArgs")}
          onSave={(args) =>
            props.onEdit((instance) =>
              withConfig(instance, { ...configOf(instance.config), commandArgs: args }),
            )
          }
        />
      </Show>
    </>
  );
}

function FieldRow(props: {
  field: IProviderField;
  config: unknown;
  id: string;
  locked: string | undefined;
  sources: readonly SecretRequestSource[];
  onChange: (value: string | boolean | SecretReference) => void;
}) {
  const field = () => props.field;
  const text = () => configText(props.config, field().Key);
  const descriptionId = () =>
    field().Description !== null || field().Link !== null ? `${props.id}-description` : undefined;
  const on = () => {
    const held = configOf(props.config)[field().Key];
    return typeof held === "boolean" ? held : field().DefaultOn;
  };
  const chosen = () => selectValue(props.config, field().Key, field().Options);
  return (
    <LockableRow
      title={
        <Show when={field().Control !== "switch"} fallback={<span>{field().Label}</span>}>
          <label for={props.id}>{field().Label}</label>
        </Show>
      }
      description={
        <Show when={descriptionId()}>
          {(id) => (
            <span id={id()}>
              {field().Description}
              <Show when={field().Link}>
                {(link) => (
                  <>
                    {" "}
                    <a
                      class={inlineButtonVariants()}
                      href={link().href}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      {link().label}
                    </a>
                  </>
                )}
              </Show>
            </span>
          )}
        </Show>
      }
      locked={props.locked}
      control={
        <SolidSwitch
          fallback={
            <TextField
              field={field()}
              value={text()}
              id={props.id}
              describedBy={descriptionId()}
              onChange={props.onChange}
            />
          }
        >
          <Match when={field().Control === "switch"}>
            <Switch
              checked={on()}
              aria-label={field().Label}
              aria-describedby={descriptionId()}
              onCheckedChange={(checked) => props.onChange(checked)}
            />
          </Match>
          <Match when={field().Control === "select"}>
            <Select
              value={chosen()}
              onValueChange={(next) =>
                props.onChange(next === field().Options[0]?.value ? "" : next)
              }
            >
              <SelectTrigger
                id={props.id}
                size="sm"
                class={CONTROL_WIDTH}
                aria-label={field().Label}
              >
                <SelectValue>
                  {field().Options.find((option) => option.value === chosen())?.label ?? chosen()}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="start" alignItemWithTrigger={false}>
                <For each={field().Options} keyed={(option) => option.value}>
                  {(option) => <SelectItem value={option().value}>{option().label}</SelectItem>}
                </For>
              </SelectPopup>
            </Select>
          </Match>
          <Match when={field().Control === "textarea"}>
            <Textarea
              dir="ltr"
              id={props.id}
              class="w-full md:w-96"
              aria-describedby={descriptionId()}
              value={text()}
              placeholder={field().Placeholder}
              spellcheck="false"
              onBlur={(event) => {
                if (event.currentTarget.value !== text()) props.onChange(event.currentTarget.value);
              }}
            />
          </Match>
          <Match when={field().Secret || field().ReadsReference}>
            <SecretField
              field={field()}
              value={configOf(props.config)[field().Key]}
              id={props.id}
              sources={props.sources}
              onChange={props.onChange}
            />
          </Match>
        </SolidSwitch>
      }
    />
  );
}

export function ClearButton(props: { label: string; onClick: () => void }) {
  return (
    <Button
      size="icon-sm"
      variant="ghost-destructive"
      aria-label={`Clear ${props.label}`}
      onClick={props.onClick}
    >
      <X class="size-3.5" />
    </Button>
  );
}

function SecretField(props: {
  field: IProviderField;
  value: unknown;
  id: string;
  sources: readonly SecretRequestSource[];
  onChange: (value: string | SecretReference) => void;
}) {
  const reference = () => (isSecretReference(props.value) ? props.value : null);
  const typed = () => typeof props.value === "string" && props.value !== "";
  return (
    <div class="flex w-full min-w-0 items-start gap-2 md:w-80">
      <Show
        when={props.field.ReadsReference}
        fallback={
          <SecretInput
            id={props.id}
            size="sm"
            class="min-w-0 flex-1"
            configured={typed()}
            onCommit={props.onChange}
          />
        }
      >
        <SecretSourceInput
          id={props.id}
          label={props.field.Label}
          value={reference() ?? ""}
          configured={typed()}
          sources={props.sources}
          onCommit={props.onChange}
          onSecretChange={(secret) => props.onChange(secret ?? "")}
        />
      </Show>
      <Show when={typed() || reference() !== null}>
        <ClearButton label={props.field.Label} onClick={() => props.onChange("")} />
      </Show>
    </div>
  );
}

function TextField(props: {
  field: IProviderField;
  value: string;
  id: string;
  describedBy: string | undefined;
  onChange: (value: string) => void;
}) {
  const [refused, setRefused] = createSignal<{ Held: string; Text: string } | null>(null);
  const rejected = () => (refused()?.Held === props.value ? refused()!.Text : null);
  const password = () => props.field.Control === "password";
  return (
    <div class={`flex min-w-0 flex-col gap-1 ${CONTROL_WIDTH}`}>
      <DraftInput
        dir="ltr"
        id={props.id}
        size="sm"
        aria-describedby={props.describedBy}
        type={password() ? "password" : undefined}
        autocomplete={password() ? "off" : undefined}
        value={rejected() ?? props.value}
        placeholder={props.field.Placeholder}
        aria-invalid={rejected() !== null ? "true" : undefined}
        spellcheck="false"
        onCommit={(next) => {
          if (rejectsText(props.field, next)) {
            setRefused({ Held: props.value, Text: next });
            return;
          }
          setRefused(null);
          if (next !== props.value) props.onChange(next);
        }}
      />
      <Show when={rejected() !== null}>
        <p role="alert" class="m-0 text-2xs text-destructive">
          Enter a valid value. It was not saved.
        </p>
      </Show>
    </div>
  );
}

function ArgumentRows(props: {
  args: readonly string[];
  locked: string | undefined;
  onSave: (args: string[]) => void;
}) {
  const [draft, setDraft] = createSignal<IRowsDraft<readonly string[], IArgumentRow>>((held) =>
    held === undefined
      ? seedRows(props.args, (args) => argumentRows(args))
      : reconcileRows(held, props.args, (args) => argumentRows(args, held.Rows)),
  );
  const save = (rows: readonly IArgumentRow[]) => {
    const args = rows.map((row) => row.Value);
    setDraft((held) => ({ ...held, Rows: rows, Sent: args }));
    props.onSave(args);
  };
  return (
    <LockableRow
      title="Arguments"
      description="One literal argument per row, in launch order."
      locked={props.locked}
      control={
        <Button
          size="sm"
          variant="outline"
          onClick={() => save([...draft().Rows, argumentRow("")])}
        >
          <Plus />
          Add argument
        </Button>
      }
    >
      <Show when={draft().Rows.length > 0}>
        <div class="mt-3 min-w-0 space-y-2 pb-3.5">
          <For each={draft().Rows} keyed={(row) => row.Id}>
            {(row, index) => (
              <Show
                when={props.locked === undefined}
                fallback={<code class="block min-w-0 truncate text-xs">{row().Value}</code>}
              >
                <div class="flex min-w-0 items-center gap-1.5">
                  <DraftInput
                    size="sm"
                    font="mono"
                    value={row().Value}
                    aria-label={`Argument ${index() + 1}`}
                    spellcheck="false"
                    onCommit={(next) =>
                      save(
                        draft().Rows.map((held) =>
                          held.Id === row().Id ? { ...held, Value: next } : held,
                        ),
                      )
                    }
                  />
                  <Button
                    size="icon-micro"
                    variant="ghost-destructive"
                    aria-label={`Remove argument ${index() + 1}`}
                    onClick={() => save(draft().Rows.filter((held) => held.Id !== row().Id))}
                  >
                    <X />
                  </Button>
                </div>
              </Show>
            )}
          </For>
        </div>
      </Show>
    </LockableRow>
  );
}
