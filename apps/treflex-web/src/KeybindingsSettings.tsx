import {
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  type KeybindingCommand,
  type KeybindingRule,
  type ResolvedKeybindingsConfig,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { groupBy } from "effect/Array";
import { createMemo, createSignal, flush, For, onSettled, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import Environment, { openInEditor } from "./Environment";
import { Ellipsis, FileJson, Plus, Search, TriangleAlert, X } from "./icons";
import { removeKeybinding, saveKeybinding } from "./KeybindingEdits";
import {
  commandChoices,
  commandLabel,
  commandMatches,
  conflictLabels,
  groupKeybindingRows,
  type IKeybindingRow,
  keybindingRows,
  matchingKeybindingRows,
  rowRule,
} from "./keybindingRows";
import { formatShortcutKeyParts, formatShortcutLabel } from "./keybindings";
import { recordedShortcut } from "./recordedShortcut";
import { sendShortcut } from "./Settings";
import { keybindingSettingId } from "./settingsSearch";
import { SettingsRowFrame, SettingsSection } from "./SettingsView";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "./ui/Combobox";
import { Input } from "./ui/Input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/InputGroup";
import { Kbd, KbdGroup } from "./ui/Kbd";
import { MenuItem, MenuPopup, openMenuFromKeys } from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { SelectChevron, selectTriggerClass } from "./ui/Select";
import { WarningIcon, WhenControl } from "./WhenEditor";
import { type IWhen, parseWhen, whenText } from "./whenExpression";

// Follows apps/web/src/components/settings/KeybindingsSettings.tsx.

const PLATFORM = navigator.platform;
const NOTE = "m-0 px-4 text-xs text-muted-foreground";
const WHEN_LINE = "flex h-6 items-center gap-1.5";
const WHEN_LABEL = "text-xs leading-none text-muted-foreground/70";
const PILL =
  "-mr-1.5 inline-flex h-8 cursor-pointer items-center rounded-md border border-transparent bg-transparent px-1.5 outline-none transition-colors hover:border-border/70 hover:bg-accent focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/24 sm:h-7";
const BROWSER_NOTE =
  "The browser may claim some shortcuts first. The desktop app receives them all.";

const isBareEscape = (event: KeyboardEvent) =>
  event.key === "Escape" && !(event.shiftKey || event.altKey || event.ctrlKey || event.metaKey);

interface IEditing {
  rows: () => readonly IKeybindingRow[];
  /** The command whose change the server hasn't answered yet. */
  saving: () => KeybindingCommand | null;
  save: (rule: KeybindingRule, replace: KeybindingRule | null) => Promise<boolean>;
  remove: (row: IKeybindingRow) => void;
}

function ConflictWarning(props: { labels: readonly string[] }) {
  const text = () =>
    `Conflicts with ${props.labels.slice(0, 3).join(", ")}${props.labels.length > 3 ? ", and more" : ""}.`;
  return (
    <Show when={props.labels.length > 0}>
      <WarningIcon
        label={text()}
        tip={`${text()} The most recent matching binding wins when both conditions can apply.`}
      />
    </Show>
  );
}

/** A field that takes the next chord pressed in it; Tab leaves it once a chord is held. */
function KeyInput(props: {
  label: string;
  value: string;
  recording: boolean;
  autofocus?: boolean;
  onRecording: (recording: boolean) => void;
  onKeys: (keys: string) => void;
  onCancel: (field: HTMLInputElement) => void;
}) {
  let input: HTMLInputElement | undefined;
  onSettled(() => {
    if (props.autofocus === true) input?.focus();
  });
  return (
    <Input
      ref={(element: HTMLInputElement) => {
        input = element;
      }}
      data-keybinding-capture=""
      size="sm"
      font="mono"
      class="w-44"
      autocomplete="off"
      spellcheck="false"
      aria-label={props.label}
      placeholder={props.recording ? "Press shortcut" : "Unassigned"}
      value={props.recording ? "" : props.value}
      onFocus={() => props.onRecording(true)}
      onBlur={() => props.onRecording(false)}
      onInput={(event) => props.onKeys(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === "Tab" && !props.recording) return;
        event.preventDefault();
        event.stopPropagation();
        if (isBareEscape(event)) return props.onCancel(event.currentTarget);
        const next = recordedShortcut(event, PLATFORM);
        if (next !== null) props.onKeys(next);
      }}
    />
  );
}

function Row(props: { row: IKeybindingRow; editing: IEditing }) {
  const row = () => props.row;
  const [keys, setKeys] = createSignal(untrack(() => props.row.Key));
  const [when, setWhen] = createSignal<IWhen>(untrack(() => props.row.Binding?.whenAst));
  const [recording, setRecording] = createSignal(false);
  const [whenValid, setWhenValid] = createSignal(true);
  const [menu, setMenu] = createSignal<HTMLElement | null>(null);
  let pill: HTMLButtonElement | undefined;
  const dirty = () => keys() !== row().Key || whenText(when()) !== row().When;
  const saving = () => props.editing.saving() === row().Command;
  const conflicts = createMemo(() =>
    conflictLabels(
      props.editing.rows(),
      { RowId: row().Id, Key: keys(), When: whenText(when()) },
      PLATFORM,
    ),
  );
  const takeKeys = (next: string) => {
    setKeys(next);
    setRecording(false);
    // A shortcut for an unassigned row brings back its default condition.
    if (row().Unassigned && whenText(when()) === "false")
      setWhen(parseWhen(row().DefaultWhen)?.When);
  };
  const cancel = (field: HTMLInputElement) => {
    setKeys(row().Key);
    setRecording(false);
    if (row().Unassigned && whenText(when()) === row().DefaultWhen)
      setWhen(parseWhen(row().When)?.When);
    flush();
    if (pill?.isConnected === true) pill.focus();
    else field.blur();
  };
  const save = () => {
    const text = whenText(when()).trim();
    void props.editing.save(
      { command: row().Command, key: keys().trim(), ...(text === "" ? {} : { when: text }) },
      row().Binding === null ? null : rowRule(row()),
    );
  };
  const canReset = () => row().Source === "Custom" && row().DefaultKey !== null;
  const canUnassign = () => row().Source === "Default" && row().Binding !== null;
  // Reset to default is the way back; removing would drop the default for good.
  const canRemove = () => row().Source !== "Default" && !row().Unassigned;
  const shortcut = () => (row().Unassigned ? null : (row().Binding?.shortcut ?? null));
  const toggleMenu = (trigger: HTMLElement) => setMenu((held) => (held === null ? trigger : null));
  return (
    <div class="group/row" data-setting-id={keybindingSettingId(row().Command)}>
      <SettingsRowFrame
        title={
          <span class="flex items-center gap-2" data-tip={row().Command}>
            {row().Label}
            <Show when={row().Source !== "Default"}>
              <Badge variant="outline" size="sm">
                {row().Source}
              </Badge>
            </Show>
          </span>
        }
        description={
          <Show
            when={row().Unassigned && !dirty()}
            fallback={
              <span class={WHEN_LINE}>
                <span class={WHEN_LABEL}>When</span>
                <WhenControl
                  label={`Edit when clause for ${row().Label}`}
                  value={when()}
                  onChange={setWhen}
                  onValidity={setWhenValid}
                />
              </span>
            }
          >
            No keyboard shortcut assigned. Click Unassigned to set one.
          </Show>
        }
        control={
          <div class="flex flex-wrap items-center justify-end gap-1.5">
            <ConflictWarning labels={conflicts()} />
            <Show when={canReset() || canUnassign() || canRemove()}>
              <span class="flex items-center opacity-0 transition-opacity group-focus-within/row:opacity-100 group-hover/row:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:opacity-100">
                <Button
                  variant="ghost-muted"
                  size="icon-sm"
                  disabled={saving()}
                  aria-label={`Actions for ${row().Label}`}
                  aria-haspopup="menu"
                  aria-expanded="false"
                  onClick={(event) => toggleMenu(event.currentTarget)}
                  onKeyDown={(event) => {
                    const trigger = event.currentTarget;
                    openMenuFromKeys(event, () => toggleMenu(trigger));
                  }}
                >
                  <Ellipsis class="size-3.5" />
                </Button>
              </span>
            </Show>
            <Show when={dirty()}>
              <Button
                size="sm"
                disabled={saving() || keys().trim() === "" || !whenValid()}
                onClick={save}
              >
                {saving() ? "Saving" : "Save"}
              </Button>
            </Show>
            <Show
              when={!recording() && !dirty()}
              fallback={
                <KeyInput
                  label={`Keybinding for ${row().Label}`}
                  value={keys()}
                  recording={recording()}
                  autofocus={untrack(recording)}
                  onRecording={setRecording}
                  onKeys={takeKeys}
                  onCancel={cancel}
                />
              }
            >
              <button
                ref={(element) => {
                  pill = element;
                }}
                type="button"
                class={PILL}
                aria-label={`Edit shortcut for ${row().Label}: ${
                  shortcut() === null ? "Unassigned" : formatShortcutLabel(shortcut()!, PLATFORM)
                }`}
                onClick={() => setRecording(true)}
              >
                <Show
                  when={shortcut()}
                  fallback={<span class="text-sm text-muted-foreground">Unassigned</span>}
                >
                  {(held) => (
                    <KbdGroup>
                      <For each={formatShortcutKeyParts(held(), PLATFORM)}>
                        {(cap) => <Kbd>{cap}</Kbd>}
                      </For>
                    </KbdGroup>
                  )}
                </Show>
              </button>
            </Show>
          </div>
        }
      />
      <Presence when={menu()} keyed>
        {(trigger) => (
          <MenuPopup anchor={trigger()} align="end" onClose={() => setMenu(null)}>
            <Show when={canReset()}>
              <MenuItem
                onClick={() =>
                  void props.editing.save(
                    rowRule({
                      Command: row().Command,
                      Key: row().DefaultKey!,
                      When: row().DefaultWhen,
                    }),
                    rowRule(row()),
                  )
                }
              >
                Reset to default
              </MenuItem>
            </Show>
            <Show when={canUnassign()}>
              <MenuItem
                variant="destructive"
                onClick={() =>
                  void props.editing.save({ ...rowRule(row()), when: "false" }, rowRule(row()))
                }
              >
                Unassign
              </MenuItem>
            </Show>
            <Show when={canRemove()}>
              <MenuItem variant="destructive" onClick={() => props.editing.remove(row())}>
                Remove
              </MenuItem>
            </Show>
          </MenuPopup>
        )}
      </Presence>
    </div>
  );
}

function CommandPicker(props: {
  rows: readonly IKeybindingRow[];
  value: KeybindingCommand | null;
  onPick: (command: KeybindingCommand) => void;
}) {
  const [trigger, setTrigger] = createSignal<HTMLElement | null>(null);
  const [query, setQuery] = createSignal("");
  const choices = createMemo(() =>
    commandChoices(props.rows).filter((choice) => commandMatches(choice, query())),
  );
  const shortcuts = createMemo(() => groupBy(props.rows, (row) => row.Command));
  const open = (element: HTMLElement) => {
    setQuery("");
    setTrigger((held) => (held === null ? element : null));
  };
  let button: HTMLButtonElement | undefined;
  onSettled(() => {
    if (button !== undefined) setTrigger(button);
  });
  return (
    <>
      <ComboboxTrigger
        ref={(element) => {
          button = element;
        }}
        class={selectTriggerClass("sm", "w-56")}
        aria-label={props.value === null ? "Command" : `Command: ${commandLabel(props.value)}`}
        onOpen={open}
      >
        <span class="min-w-0 flex-1 truncate text-left">
          {props.value === null ? "Command" : commandLabel(props.value)}
        </span>
        <SelectChevron />
      </ComboboxTrigger>
      <Presence when={trigger()} keyed>
        {(anchor) => (
          <Combobox value={props.value}>
            <ComboboxPopup anchor={anchor()} class="w-96" onClose={() => setTrigger(null)}>
              <ComboboxSearchInput
                placeholder="Search"
                aria-label="Search commands"
                value={query()}
                onInput={(event) => setQuery(event.currentTarget.value)}
              />
              <ComboboxEmpty>{choices().length === 0 ? "No results found." : null}</ComboboxEmpty>
              <ComboboxList>
                <For each={choices()} keyed={(choice) => choice.Command}>
                  {(choice) => (
                    <ComboboxItem
                      value={choice().Command}
                      onClick={() => {
                        props.onPick(choice().Command);
                        setTrigger(null);
                      }}
                    >
                      <div class="flex min-w-0 flex-1 items-center justify-between gap-3">
                        <span>{choice().Label}</span>
                        <span class="flex shrink-0 flex-col items-end gap-1">
                          <For each={shortcuts()[choice().Command] ?? []}>
                            {(row) => (
                              <For each={row.Previews}>
                                {(label) => <Kbd title={row.When || undefined}>{label}</Kbd>}
                              </For>
                            )}
                          </For>
                        </span>
                      </div>
                    </ComboboxItem>
                  )}
                </For>
              </ComboboxList>
            </ComboboxPopup>
          </Combobox>
        )}
      </Presence>
    </>
  );
}

function NewRow(props: { editing: IEditing; onClose: () => void }) {
  const [command, setCommand] = createSignal<KeybindingCommand | null>(null);
  const [keys, setKeys] = createSignal("");
  const [when, setWhen] = createSignal<IWhen>(undefined);
  const [recording, setRecording] = createSignal(false);
  const [whenValid, setWhenValid] = createSignal(true);
  const label = () => (command() === null ? "new keybinding" : commandLabel(command()!));
  const saving = () => props.editing.saving() !== null;
  const conflicts = createMemo(() =>
    conflictLabels(
      props.editing.rows(),
      { RowId: null, Key: keys(), When: whenText(when()) },
      PLATFORM,
    ),
  );
  const save = async () => {
    const chosen = command();
    if (chosen === null) return;
    const rule = rowRule({ Command: chosen, Key: keys().trim(), When: whenText(when()) });
    if (await props.editing.save(rule, null)) props.onClose();
  };
  return (
    <div class="rounded-xl border border-border/60 bg-muted/15">
      <SettingsRowFrame
        title="New keybinding"
        description={
          <span class={WHEN_LINE}>
            <span class={WHEN_LABEL}>When</span>
            <WhenControl
              label={`Edit when clause for ${label()}`}
              value={when()}
              onChange={setWhen}
              onValidity={setWhenValid}
            />
          </span>
        }
        control={
          <div class="flex flex-wrap items-center gap-2">
            <CommandPicker rows={props.editing.rows()} value={command()} onPick={setCommand} />
            <ConflictWarning labels={conflicts()} />
            <KeyInput
              label={`Keybinding for ${label()}`}
              value={keys()}
              recording={recording()}
              onRecording={setRecording}
              onKeys={(next) => {
                setKeys(next);
                setRecording(false);
              }}
              onCancel={(field) => {
                setKeys("");
                field.blur();
              }}
            />
            <Button
              size="sm"
              disabled={saving() || command() === null || keys().trim() === "" || !whenValid()}
              onClick={() => void save()}
            >
              {saving() ? "Saving" : "Save"}
            </Button>
            <Button
              variant="ghost-muted"
              size="icon-sm"
              disabled={saving()}
              aria-label="Cancel new keybinding"
              data-tip="Cancel"
              onClick={() => props.onClose()}
            >
              <X class="size-3.5" />
            </Button>
          </div>
        }
      />
    </div>
  );
}

export function KeybindingsSettings(props: { jumps: number }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const environmentSendShortcut = useSelect(sendShortcut, environment);
  // A jump from settings search clears this page's own, which could be hiding the row.
  const [query, setQuery] = createSignal(() => {
    void props.jumps;
    return "";
  });
  const [adding, setAdding] = createSignal(false);
  const [saving, setSaving] = createSignal<KeybindingCommand | null>(null);
  const config = () => environmentState().Replica.Config;
  const grants = (scope: Parameters<typeof sessionGrantsScope>[1]) =>
    sessionGrantsScope(environmentState().Session, scope);
  const canWrite = () => grants(AuthSettingsWriteScope);
  const rows = createMemo(() =>
    keybindingRows(
      (config()?.keybindings ?? []) as unknown as ResolvedKeybindingsConfig,
      PLATFORM,
      environmentSendShortcut(),
    ),
  );
  const groups = createMemo(() =>
    groupKeybindingRows(matchingKeybindingRows(rows(), query(), PLATFORM)),
  );
  const change = async (command: KeybindingCommand, work: Promise<boolean | undefined>) => {
    setSaving(command);
    const saved = (await work) === true;
    setSaving(null);
    return saved;
  };
  const editing: IEditing = {
    rows,
    saving,
    save: (rule, replace) =>
      change(rule.command, dispatch(saveKeybinding, environment, rule, replace)),
    remove: (row) =>
      void change(row.Command, dispatch(removeKeybinding, environment, rowRule(row))),
  };
  return (
    <Show when={config()} fallback={<p class={NOTE}>Loading keybindings…</p>}>
      {(held) => (
        <>
          <SettingsSection
            title="Keybindings"
            action={
              <Button
                size="icon-micro"
                variant="ghost-muted"
                aria-label={BROWSER_NOTE}
                data-tip={BROWSER_NOTE}
              >
                <TriangleAlert class="size-3.5 text-warning" />
              </Button>
            }
          >
            <div class="flex flex-wrap items-center gap-2 px-3 py-3 sm:px-4">
              <InputGroup class="min-w-0 basis-full **:[input]:h-9 sm:basis-0 sm:flex-1 sm:**:[input]:h-8">
                <InputGroupAddon>
                  <Search aria-hidden="true" class="size-3.5" />
                </InputGroupAddon>
                <InputGroupInput
                  size="sm"
                  type="text"
                  role="searchbox"
                  enterkeyhint="search"
                  placeholder="Search keybindings"
                  aria-label="Search keybindings"
                  value={query()}
                  onInput={(event) => setQuery(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (!isBareEscape(event) || event.isComposing) return;
                    event.preventDefault();
                    if (query() === "") event.currentTarget.blur();
                    else setQuery("");
                  }}
                />
              </InputGroup>
              <Button
                variant="outline"
                size="multiline"
                class="max-w-full"
                disabled={adding() || !canWrite()}
                onClick={() => setAdding(true)}
              >
                <Plus aria-hidden="true" class="size-4" />
                Add keybinding
              </Button>
              <Button
                variant="outline"
                size="icon"
                disabled={!grants(AuthOrchestrationOperateScope)}
                aria-label="Open keybindings.json"
                data-tip="Open keybindings.json"
                onClick={() =>
                  void dispatch(
                    openInEditor,
                    environment,
                    held().keybindingsConfigPath,
                    null,
                    "Unable to open keybindings file",
                  )
                }
              >
                <FileJson aria-hidden="true" class="size-4" />
              </Button>
            </div>
          </SettingsSection>
          <Show when={!canWrite()}>
            <p class={NOTE}>This connection can view keybindings but cannot change them.</p>
          </Show>
          <div inert={!canWrite()} class="flex flex-col gap-8">
            <Show when={adding()}>
              <NewRow editing={editing} onClose={() => setAdding(false)} />
            </Show>
            <For each={groups()} keyed={(group) => group.Id}>
              {(group) => (
                <SettingsSection title={group().Title}>
                  <For each={group().Rows} keyed={(row) => row.Id}>
                    {(row) => <Row row={row()} editing={editing} />}
                  </For>
                </SettingsSection>
              )}
            </For>
            <Show when={groups().length === 0}>
              <p class="m-0 rounded-xl border border-border/60 bg-card/40 px-4 py-12 text-center text-sm text-muted-foreground">
                No keybindings match your search.
              </p>
            </Show>
          </div>
        </>
      )}
    </Show>
  );
}
