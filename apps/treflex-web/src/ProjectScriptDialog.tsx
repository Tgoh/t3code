import type { ProjectScript, ProjectScriptIcon } from "@t3tools/contracts";
import {
  type Component,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
  untrack,
} from "solid-js";
import { Dynamic } from "@solidjs/web";

import { Bug, FlaskConical, Hammer, ListChecks, Play, Wrench } from "./icons";
import type { IScriptInput } from "./projectScripts";
import { recordedShortcut } from "./recordedShortcut";
import type { IScriptResult } from "./ScriptEdits";
import { Button } from "./ui/Button";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import {
  Dialog,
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
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";
import { Switch } from "./ui/Switch";
import { Textarea } from "./ui/Textarea";

// Follows apps/web/src/components/projectScriptEditor.tsx.

const ICONS: Record<
  ProjectScriptIcon,
  { Icon: Component<{ class?: string | undefined }>; Label: string }
> = {
  play: { Icon: Play, Label: "Play" },
  test: { Icon: FlaskConical, Label: "Test" },
  lint: { Icon: ListChecks, Label: "Lint" },
  configure: { Icon: Wrench, Label: "Configure" },
  build: { Icon: Hammer, Label: "Build" },
  debug: { Icon: Bug, Label: "Debug" },
};

export const ScriptIcon = (props: { icon: ProjectScriptIcon; class?: string }) => (
  <Dynamic component={ICONS[props.icon].Icon} class={props.class} />
);

export interface IScriptRequest {
  /** Null adds a script. */
  ScriptId: string | null;
  Initial: IScriptInput;
  Error?: string;
}

const NOTE = "text-xs text-muted-foreground";
const SWITCH_ROW =
  "flex items-center justify-between gap-3 rounded-md border border-border/70 px-3 py-2 text-sm dark:border-transparent dark:bg-white/[0.035]";

function SwitchRow(props: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label class={`${SWITCH_ROW} ${props.disabled === true ? "opacity-60" : ""}`}>
      <span>{props.label}</span>
      <Switch
        checked={props.checked}
        disabled={props.disabled === true}
        onCheckedChange={props.onChange}
      />
    </label>
  );
}

/** Adds or edits a project script. Render it in a `Presence`, keyed by its request. */
export function ProjectScriptDialog(props: {
  request: IScriptRequest;
  scripts: readonly ProjectScript[];
  canEdit: boolean;
  canBind: boolean;
  onSave: (
    scriptId: string | null,
    input: IScriptInput,
    created: boolean,
  ) => Promise<IScriptResult | undefined>;
  onDelete: (scriptId: string) => void;
  onClose: () => void;
}) {
  const { ScriptId: scriptId, Initial: initial, Error: refused } = untrack(() => props.request);
  const formId = createUniqueId();
  const [name, setName] = createSignal(initial.Name);
  const [command, setCommand] = createSignal(initial.Command);
  const [icon, setIcon] = createSignal<ProjectScriptIcon>(initial.Icon);
  const [keys, setKeys] = createSignal(initial.Keybinding ?? "");
  const [previewUrl, setPreviewUrl] = createSignal(initial.PreviewUrl ?? "");
  const [autoOpen, setAutoOpen] = createSignal(initial.AutoOpenPreview);
  const [onCreate, setOnCreate] = createSignal(initial.RunOnWorktreeCreate);
  const [waits, setWaits] = createSignal(initial.WaitForSetup);
  const [onSettle, setOnSettle] = createSignal(initial.RunOnSettle);
  const [stops, setStops] = createSignal(initial.StopOnSettle);
  const [error, setError] = createSignal<string | null>(refused ?? null);
  const [saving, setSaving] = createSignal(false);
  const [picking, setPicking] = createSignal<HTMLElement | null>(null);
  const [deleting, setDeleting] = createSignal(false);
  // Another window can delete the script and add one with its name, so its id: once gone it stays
  // gone, and a save can't overwrite the new one.
  const removed = createMemo<boolean>(
    (gone) =>
      gone === true || (scriptId !== null && !props.scripts.some((held) => held.id === scriptId)),
  );
  let created: string | null = null;
  let closed = false;
  onCleanup(() => {
    closed = true;
  });

  const save = async () => {
    if (saving()) return;
    const url = previewUrl().trim();
    const keybinding = keys().trim() || null;
    const rebinds = keybinding !== (initial.Keybinding?.trim() || null);
    const input: IScriptInput = {
      Name: name().trim(),
      Command: command().trim(),
      Icon: icon(),
      RunOnWorktreeCreate: onCreate(),
      WaitForSetup: onCreate() && waits(),
      RunOnSettle: onSettle(),
      StopOnSettle: stops(),
      ...(rebinds || (scriptId === null && props.canBind) ? { Keybinding: keybinding } : {}),
      PreviewUrl: url === "" ? null : url,
      AutoOpenPreview: url !== "" && autoOpen(),
    };
    if (input.Name === "") return void setError("Name is required.");
    if (input.Command === "") return void setError("Command is required.");
    if (removed()) return void setError("Script not found.");
    setError(null);
    setPicking(null);
    setSaving(true);
    const result = await props.onSave(scriptId ?? created, input, created !== null);
    if (closed || result === undefined) return;
    setSaving(false);
    if (scriptId === null && result.ScriptId !== null) created = result.ScriptId;
    if (result.Error === null) props.onClose();
    else setError(result.Error);
  };

  const captureKeys = (event: KeyboardEvent) => {
    if (event.isComposing || event.key === "Tab") return;
    const plain = !(event.shiftKey || event.altKey || event.ctrlKey || event.metaKey);
    if (event.key === "Escape" && plain) return;
    event.preventDefault();
    event.stopPropagation();
    if ((event.key === "Backspace" || event.key === "Delete") && plain) return void setKeys("");
    const next = recordedShortcut(event, navigator.platform);
    if (next !== null) setKeys(next);
  };

  return (
    <>
      <Dialog keepsOnOutsidePress onClose={props.onClose}>
        <DialogPopup initialFocus={focusInput}>
          <DialogHeader>
            <DialogTitle>{scriptId === null ? "Add Action" : "Edit Action"}</DialogTitle>
            <DialogDescription>
              Actions are project-scoped commands you can run from the thread's details or
              keybindings.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <form
              id={formId}
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <fieldset class="space-y-4" disabled={saving() || !props.canEdit}>
                <div class="space-y-1.5">
                  <Label for="script-name">Name</Label>
                  <div class="flex items-center gap-2">
                    <Button
                      variant="outline"
                      class="size-9 shrink-0"
                      aria-label="Choose icon"
                      aria-haspopup="dialog"
                      onClick={(event) => {
                        const trigger = event.currentTarget;
                        setPicking((held) => (held === null ? trigger : null));
                      }}
                    >
                      <ScriptIcon icon={icon()} class="size-4.5" />
                    </Button>
                    <Input
                      id="script-name"
                      placeholder="Test"
                      value={name()}
                      onInput={(event) => setName(event.currentTarget.value)}
                    />
                  </div>
                </div>
                <div class="space-y-1.5">
                  <Label for="script-keybinding">Keybinding</Label>
                  <Input
                    id="script-keybinding"
                    placeholder="Press shortcut"
                    value={keys()}
                    readonly
                    disabled={!props.canBind}
                    onKeyDown={captureKeys}
                  />
                  <p class={NOTE}>
                    Press a shortcut. Use <code>Backspace</code> to clear. Shortcuts are
                    environment-wide. Projects using the same action share its shortcut.
                  </p>
                </div>
                <div class="space-y-1.5">
                  <Label for="script-command">Command</Label>
                  <Textarea
                    id="script-command"
                    dir="ltr"
                    placeholder="bun test"
                    value={command()}
                    onInput={(event) => setCommand(event.currentTarget.value)}
                  />
                </div>
                <div class="space-y-1.5">
                  <Label for="script-preview-url">Preview URL (optional)</Label>
                  <Input
                    id="script-preview-url"
                    placeholder="http://localhost:5173"
                    value={previewUrl()}
                    onInput={(event) => setPreviewUrl(event.currentTarget.value)}
                  />
                  <p class={NOTE}>
                    The T3 Code app opens this URL in its preview when this action runs. This client
                    doesn't.
                  </p>
                </div>
                <SwitchRow
                  label="Run automatically on worktree creation"
                  checked={onCreate()}
                  onChange={setOnCreate}
                />
                <SwitchRow
                  label="Wait for it to finish before the agent starts"
                  checked={waits()}
                  disabled={!onCreate()}
                  onChange={setWaits}
                />
                <SwitchRow
                  label="Run in the thread's worktree when the thread settles"
                  checked={onSettle()}
                  onChange={setOnSettle}
                />
                <SwitchRow
                  label="Stop this action when the thread settles"
                  checked={stops()}
                  onChange={setStops}
                />
                <SwitchRow
                  label="Open preview automatically when this action runs"
                  checked={autoOpen()}
                  disabled={previewUrl().trim() === ""}
                  onChange={setAutoOpen}
                />
              </fieldset>
            </form>
          </DialogPanel>
          <Show when={error()}>
            {(text) => (
              <p role="alert" class="px-6 pt-3 text-sm text-error-foreground">
                {text()}
              </p>
            )}
          </Show>
          <DialogFooter variant="bare">
            <Show when={scriptId !== null}>
              <Button
                variant="destructive-outline"
                class="mr-auto"
                disabled={saving() || !props.canEdit}
                onClick={() => setDeleting(true)}
              >
                Delete
              </Button>
            </Show>
            <Button variant="outline" onClick={() => props.onClose()}>
              Cancel
            </Button>
            <Button form={formId} type="submit" disabled={saving() || !props.canEdit}>
              {saving() ? "Saving…" : scriptId === null ? "Save action" : "Save changes"}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>

      <Presence when={picking()} keyed>
        {(trigger) => (
          <PopoverPopup
            anchor={trigger()}
            align="start"
            label="Choose icon"
            onClose={() => setPicking(null)}
          >
            <div class="grid grid-cols-3 gap-2">
              <For each={Object.keys(ICONS) as ProjectScriptIcon[]}>
                {(id) => (
                  <button
                    type="button"
                    aria-pressed={id === icon() ? "true" : "false"}
                    class={`relative flex flex-col items-center gap-2 rounded-md border px-2 py-2 text-xs dark:border-transparent ${
                      id === icon()
                        ? "border-primary/70 bg-primary/10 ring-inset dark:ring-1 dark:ring-primary/30"
                        : "border-border/70 hover:bg-accent/60 dark:bg-white/[0.035]"
                    }`}
                    onClick={() => {
                      setIcon(id);
                      setPicking(null);
                    }}
                  >
                    <ScriptIcon icon={id} class="size-4" />
                    <span>{ICONS[id].Label}</span>
                  </button>
                )}
              </For>
            </div>
          </PopoverPopup>
        )}
      </Presence>

      <Presence when={deleting()}>
        {() => (
          <ConfirmDialog
            question={`Delete action "${initial.Name}"?`}
            consequence="This action cannot be undone."
            action="Delete action"
            onConfirm={() => {
              props.onClose();
              if (scriptId !== null) props.onDelete(scriptId);
            }}
            onClose={() => setDeleting(false)}
          />
        )}
      </Presence>
    </>
  );
}
