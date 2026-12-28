// Follows apps/web/src/components/settings/McpServerDialog.tsx.
import type { JSX } from "@solidjs/web";
import {
  draftProblem,
  draftProblemCopy,
  initialDraft,
  keepsSavedValue,
  type McpServerDraft,
  type McpServerDraftProblem,
  type McpServerFormMode,
  type McpVariableDraft,
  newVariableDraft,
  takenServerNames,
} from "@t3tools/client-runtime/mcp-server-form";
import { mSource } from "gt-i18n";
import { createMemo, createSignal, createUniqueId, For, onCleanup, Show } from "solid-js";
import { useDispatch, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { Plus, X } from "./icons";
import { SecretInput } from "./SecretInput";
import { saveServer } from "./ToolsPage";
import { Button } from "./ui/Button";
import { Checkbox } from "./ui/Checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/Dialog";
import { Input, type InputProps } from "./ui/Input";
import { Textarea } from "./ui/Textarea";
import { Toggle, ToggleGroup } from "./ui/ToggleGroup";

const PLAIN = {
  autocomplete: "off",
  autocapitalize: "off",
  spellcheck: "false",
} as const satisfies InputProps;

/** Adds, edits or imports one of the environment's MCP servers, which every agent there gets. */
export function McpServerDialog(props: {
  mode: McpServerFormMode;
  /** The environment's server names, as they are now. */
  names: ReadonlySet<string>;
  /** After a server is added, by hand or from an agent's config. */
  onAdded: (name: string, http: boolean) => void;
  onClose: () => void;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const formId = createUniqueId();
  const mode = props.mode;
  const [draft, setDraft] = createSignal<McpServerDraft>(initialDraft(mode));
  const [attempted, setAttempted] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [failure, setFailure] = createSignal<string | null>(null);
  const [refusedAsGone, setRefusedAsGone] = createSignal(false);
  let closed = false;
  onCleanup(() => (closed = true));
  const taken = () => takenServerNames(mode, props.names);
  // Once gone it stays gone, so a replacement with the same name is never overwritten.
  const gone = createMemo<boolean>(
    (was) => was === true || (mode.kind === "edit" && !props.names.has(mode.name)),
  );
  const removed = () => gone() || refusedAsGone();
  const problem = () => (attempted() ? draftProblem(draft(), taken()) : undefined);
  const problemOf = (field: McpServerDraftProblem["field"]) => {
    const held = problem();
    return held?.field === field ? held : undefined;
  };
  const variableProblem = (id: number) => {
    const held = problem();
    return held?.field === "variable" && held.id === id ? held : undefined;
  };

  const update = (patch: Partial<McpServerDraft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const updateOauth = (patch: Partial<McpServerDraft["oauth"]>) =>
    setDraft((current) => ({ ...current, oauth: { ...current.oauth, ...patch } }));
  const updateVariable = (id: number, patch: Partial<McpVariableDraft>) =>
    setDraft((current) => ({
      ...current,
      variables: current.variables.map((variable) =>
        variable.id === id ? { ...variable, ...patch } : variable,
      ),
    }));

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (saving()) return;
    setAttempted(true);
    if (removed() || draftProblem(draft(), taken()) !== undefined) return;
    setSaving(true);
    setFailure(null);
    const answer = await dispatch(saveServer, environment, mode, draft()).catch(() => null);
    if (answer?.Kind === "saved" && mode.kind !== "edit") props.onAdded(answer.Name, answer.Http);
    if (closed) return;
    setSaving(false);
    if (answer?.Kind === "saved") props.onClose();
    else if (answer?.Kind === "removed") setRefusedAsGone(true);
    else setFailure(answer?.Message ?? "Could not save the server. Try again.");
  };

  const http = () => draft().kind === "http";
  return (
    <Dialog keepsOnOutsidePress onClose={props.onClose}>
      <DialogPopup class="w-full sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {mode.kind === "add"
              ? "Add an MCP server"
              : mode.kind === "edit"
                ? `Edit ${mode.name}`
                : `Add ${mode.name} to T3 Code`}
          </DialogTitle>
          <DialogDescription>
            {mode.kind === "import"
              ? "Every agent gets it from T3 Code. The agent's own config stays as it is."
              : "Every agent in this environment gets it."}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <form id={formId} class="grid gap-4" novalidate onSubmit={(event) => void submit(event)}>
            <Field label="Name" problem={problemOf("name")}>
              <Input
                {...PLAIN}
                value={draft().name}
                disabled={mode.kind === "edit"}
                aria-invalid={problemOf("name") ? "true" : undefined}
                onInput={(event) => update({ name: event.currentTarget.value })}
              />
            </Field>
            <Show when={mode.kind === "add"}>
              <ToggleGroup
                aria-label="How T3 Code reaches it"
                value={[draft().kind]}
                onValueChange={([kind]) => {
                  if (kind === "stdio" || kind === "http") update({ kind });
                }}
              >
                <Toggle value="stdio">Command</Toggle>
                <Toggle value="http">URL</Toggle>
              </ToggleGroup>
            </Show>
            <Show
              when={http()}
              fallback={
                <>
                  <Field label="Command" problem={problemOf("command")}>
                    <Input
                      {...PLAIN}
                      dir="ltr"
                      value={draft().command}
                      placeholder="npx"
                      aria-invalid={problemOf("command") ? "true" : undefined}
                      onInput={(event) => update({ command: event.currentTarget.value })}
                    />
                  </Field>
                  <Field label="Arguments, one per line">
                    <Textarea
                      dir="ltr"
                      value={draft().args}
                      rows={3}
                      autocapitalize="off"
                      spellcheck="false"
                      onInput={(event) => update({ args: event.currentTarget.value })}
                    />
                  </Field>
                </>
              }
            >
              <Field label="URL" problem={problemOf("url")}>
                <Input
                  {...PLAIN}
                  value={draft().url}
                  inputmode="url"
                  placeholder="https://"
                  aria-invalid={problemOf("url") ? "true" : undefined}
                  onInput={(event) => update({ url: event.currentTarget.value })}
                />
              </Field>
            </Show>
            <div class="grid gap-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="grow basis-0 text-sm font-medium">
                  {http() ? "Headers" : "Environment variables"}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setDraft((current) => ({
                      ...current,
                      variables: [...current.variables, newVariableDraft()],
                    }))
                  }
                >
                  <Plus aria-hidden="true" />
                  {http() ? "Add header" : "Add variable"}
                </Button>
              </div>
              <For each={draft().variables} keyed={(variable) => variable.id}>
                {(variable) => (
                  <VariableRow
                    variable={variable()}
                    http={http()}
                    problem={variableProblem(variable().id)}
                    onChange={(patch) => updateVariable(variable().id, patch)}
                    onRemove={() => {
                      const { id } = variable();
                      setDraft((current) => ({
                        ...current,
                        variables: current.variables.filter((held) => held.id !== id),
                      }));
                    }}
                  />
                )}
              </For>
              <p class="m-0 text-xs text-muted-foreground">
                Write <code>{"${NAME}"}</code> to read a value from the environment's variables
                instead of saving it here.
              </p>
            </div>
            <Show when={http()}>
              <ClientRegistration
                oauth={draft().oauth}
                problemOf={problemOf}
                onChange={updateOauth}
              />
            </Show>
            <Show when={mode.kind === "import" && mode.server.dropped.length > 0 && mode.server}>
              {(server) => (
                <p class="m-0 text-xs text-muted-foreground">
                  T3 Code doesn't keep these settings: {server().dropped.join(", ")}.
                </p>
              )}
            </Show>
            <Show when={removed()}>
              <p role="alert" class="m-0 text-sm text-destructive-foreground">
                This MCP server no longer exists.
              </p>
            </Show>
            <Show when={failure()}>
              {(message) => (
                <p role="alert" class="m-0 text-sm wrap-anywhere text-destructive-foreground">
                  {message()}
                </p>
              )}
            </Show>
          </form>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" onClick={props.onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            disabled={saving() || removed()}
            aria-busy={saving() ? "true" : undefined}
          >
            {mode.kind === "edit" ? "Save" : "Add server"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function Field(props: {
  label: string;
  problem?: McpServerDraftProblem | undefined;
  children: JSX.Element;
}) {
  return (
    <label class="grid gap-1.5 text-sm">
      <span class="font-medium">{props.label}</span>
      {props.children}
      <ProblemText problem={props.problem} />
    </label>
  );
}

const ProblemText = (props: { problem: McpServerDraftProblem | undefined }) => (
  <Show when={props.problem}>
    {(problem) => (
      <span role="alert" class="text-xs text-destructive-foreground">
        {mSource(draftProblemCopy(problem()))}
      </span>
    )}
  </Show>
);

function ClientRegistration(props: {
  oauth: McpServerDraft["oauth"];
  problemOf: (field: McpServerDraftProblem["field"]) => McpServerDraftProblem | undefined;
  onChange: (patch: Partial<McpServerDraft["oauth"]>) => void;
}) {
  const url = (field: "issuer" | "tokenEndpoint", label: string) => (
    <Field label={label} problem={props.problemOf(field)}>
      <Input
        {...PLAIN}
        value={props.oauth[field]}
        inputmode="url"
        placeholder="https://"
        aria-invalid={props.problemOf(field) ? "true" : undefined}
        onInput={(event) => props.onChange({ [field]: event.currentTarget.value })}
      />
    </Field>
  );
  return (
    <div class="grid gap-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-sm font-medium">Client registration</span>
        <ToggleGroup
          aria-label="Client registration"
          value={[props.oauth.manual ? "manual" : "automatic"]}
          onValueChange={([choice]) => {
            if (choice === "automatic" || choice === "manual") {
              props.onChange({ manual: choice === "manual" });
            }
          }}
        >
          <Toggle value="automatic">Automatic</Toggle>
          <Toggle value="manual">Manual</Toggle>
        </ToggleGroup>
      </div>
      <p class="m-0 text-xs text-muted-foreground">
        {props.oauth.manual
          ? "Use a client you registered with the server, for servers such as Google's that don't let T3 Code register one."
          : "T3 Code registers a client itself when the server signs in with OAuth and allows it."}
      </p>
      <Show when={props.oauth.manual}>
        <Field label="Client ID" problem={props.problemOf("clientId")}>
          <Input
            {...PLAIN}
            value={props.oauth.clientId}
            aria-invalid={props.problemOf("clientId") ? "true" : undefined}
            onInput={(event) => props.onChange({ clientId: event.currentTarget.value })}
          />
        </Field>
        <Field label="Client secret">
          <SecretInput
            value={props.oauth.clientSecret}
            configured={props.oauth.secretSaved}
            placeholder="Only if the client has one"
            onInput={(event) => props.onChange({ clientSecret: event.currentTarget.value })}
          />
        </Field>
        {url("issuer", "Issuer, if not the server's own")}
        {url("tokenEndpoint", "Token endpoint, if not on the issuer's address")}
      </Show>
    </div>
  );
}

function VariableRow(props: {
  variable: McpVariableDraft;
  http: boolean;
  problem: Extract<McpServerDraftProblem, { field: "variable" }> | undefined;
  onChange: (patch: Partial<McpVariableDraft>) => void;
  onRemove: () => void;
}) {
  const saved = () => keepsSavedValue(props.variable);
  const value = () => ({
    size: "sm" as const,
    dir: "ltr" as const,
    class: "w-auto min-w-0 flex-1",
    value: props.variable.value,
    "aria-label": props.http
      ? `Value of header ${props.variable.name}`
      : `Value of ${props.variable.name}`,
    "aria-invalid": props.problem?.reason === "value" ? ("true" as const) : undefined,
    onInput: (event: { currentTarget: HTMLInputElement }) =>
      props.onChange({ value: event.currentTarget.value }),
  });
  return (
    <div class="grid gap-1">
      <div class="flex min-w-0 flex-wrap items-center gap-2 sm:flex-nowrap">
        <Input
          {...PLAIN}
          size="sm"
          class="w-full sm:w-44 sm:shrink-0"
          value={props.variable.name}
          placeholder={props.http ? "Authorization" : "API_KEY"}
          aria-label={props.http ? "Header name" : "Variable name"}
          aria-invalid={
            props.problem?.reason === "name" || props.problem?.reason === "duplicate"
              ? "true"
              : undefined
          }
          onInput={(event) => props.onChange({ name: event.currentTarget.value })}
        />
        <Show
          when={props.variable.sensitive}
          fallback={<Input {...PLAIN} {...value()} data-broadcast-field="" placeholder="Value" />}
        >
          <SecretInput {...value()} configured={saved()} placeholder="Value" />
        </Show>
        <label class="flex shrink-0 items-center gap-2 text-sm">
          <Checkbox
            checked={props.variable.sensitive}
            // A saved secret becomes plain text only once its value is typed again.
            disabled={saved()}
            onCheckedChange={(sensitive) => props.onChange({ sensitive })}
          />
          Secret
        </label>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost-destructive"
          aria-label={props.http ? "Remove header" : "Remove variable"}
          onClick={props.onRemove}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      <ProblemText problem={props.problem} />
    </div>
  );
}
