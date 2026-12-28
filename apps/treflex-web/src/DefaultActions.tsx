import type { ProjectScript } from "@t3tools/contracts";
import { createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import Environment, { keybindings } from "./Environment";
import { Plus, Settings } from "./icons";
import { useNavigation } from "./navigation";
import { type IScriptRequest, ProjectScriptDialog, ScriptIcon } from "./ProjectScriptDialog";
import { EMPTY_SCRIPT, scriptCommand, scriptInput } from "./projectScripts";
import { defaultScripts, deleteScript, saveScript } from "./ScriptEdits";
import { DEFAULT_ACTIONS_ID } from "./settingsPages";
import { SettingsRowFrame, SettingsSection } from "./SettingsView";
import { Button } from "./ui/Button";
import { Presence } from "./ui/Presence";

const TAG =
  "shrink-0 rounded-sm border border-border/60 px-1.5 py-px text-2xs font-normal text-muted-foreground";

/**
 * The scripts every project inherits unless it has its own, following the environment's half of
 * ProjectActionsSettings.tsx and ProjectActionsList.tsx in apps/web/src/components/settings.
 */
export function DefaultActions() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const scripts = useSelect(defaultScripts, environment);
  const bindings = useSelect(keybindings, environment);
  const navigation = useNavigation();
  const dispatch = useDispatch();
  const [request, setRequest] = createSignal<IScriptRequest | null>(null);
  const edits = () => environmentState().Local.ScriptEdits;

  const ActionRow = (props: { script: ProjectScript }) => {
    const shortcut = () => {
      const command = scriptCommand(props.script.id);
      return command === null ? null : navigation.shortcut(command);
    };
    return (
      <div class="group">
        <SettingsRowFrame
          title={
            <span class="flex min-w-0 items-center gap-2">
              <ScriptIcon icon={props.script.icon} class="size-4 shrink-0 text-muted-foreground" />
              <span dir="auto" class="min-w-0 truncate">
                {props.script.name}
              </span>
              <Show when={props.script.runOnWorktreeCreate}>
                <span class={TAG}>setup</span>
              </Show>
              <Show when={props.script.runOnSettle}>
                <span class={TAG}>on settle</span>
              </Show>
              <Show when={props.script.previewUrl}>
                <span class={`${TAG} max-sm:hidden`}>preview · desktop only</span>
              </Show>
            </span>
          }
          description={
            <code class="block max-w-full truncate font-mono">{props.script.command}</code>
          }
          control={
            <>
              <Show when={shortcut()}>
                {(keys) => <span class="text-xs text-muted-foreground">{keys()}</span>}
              </Show>
              <span class="flex shrink-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={`Edit ${props.script.name}`}
                  disabled={!edits().MayBind}
                  onClick={() =>
                    setRequest({
                      ScriptId: props.script.id,
                      Initial: scriptInput(props.script, bindings()),
                    })
                  }
                >
                  <Settings class="size-3.5" />
                </Button>
              </span>
            </>
          }
        />
      </div>
    );
  };

  return (
    <>
      <SettingsSection
        title="Default actions"
        description="Inherited by every project on this environment unless overridden."
      >
        <Show
          when={scripts().length > 0}
          fallback={
            <p class="m-0 px-4 py-2 text-sm text-muted-foreground">No actions configured.</p>
          }
        >
          <For each={scripts()}>{(script) => <ActionRow script={script} />}</For>
        </Show>
        <SettingsRowFrame
          settingId={DEFAULT_ACTIONS_ID}
          title={
            <span class="inline-flex items-center gap-2">
              <Plus class="size-3.5 text-muted-foreground" />
              Add action
            </span>
          }
          description="Runs in each project's checkout or worktree, with an optional shortcut."
          control={
            <Button
              size="sm"
              variant="outline"
              disabled={!edits().MayBind}
              onClick={() => setRequest({ ScriptId: null, Initial: EMPTY_SCRIPT })}
            >
              <Plus class="size-3.5" />
              Add
            </Button>
          }
        />
      </SettingsSection>
      <Presence when={request()} keyed>
        {(held) => (
          <ProjectScriptDialog
            request={held()}
            scripts={scripts()}
            canEdit={edits().MayBind}
            canBind={edits().MayBind}
            onSave={(scriptId, input, created) =>
              dispatch(saveScript, edits().$Id, null, scriptId, input, created)
            }
            onDelete={(scriptId) => void dispatch(deleteScript, edits().$Id, null, scriptId)}
            onClose={() => setRequest(null)}
          />
        )}
      </Presence>
    </>
  );
}
