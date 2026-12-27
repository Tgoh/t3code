import {
  AuthOrchestrationOperateScope,
  AuthTerminalOperateScope,
  type ProjectScript,
  sessionGrantsScope,
  type T3ProjectFileScript,
} from "@t3tools/contracts";
import { projectScriptMenuLabel } from "@t3tools/shared/projectScriptsCopy";
import { createSignal, For, onCleanup, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import Environment, { keybindings } from "./Environment";
import { Download, Plus, Settings, Wrench } from "./icons";
import { useNavigation } from "./navigation";
import { type IScriptRequest, ProjectScriptDialog, ScriptIcon } from "./ProjectScriptDialog";
import {
  EMPTY_SCRIPT,
  fileScriptInput,
  importableScripts,
  type IScriptInput,
  primaryScript,
  scriptCommand,
  scriptInput,
} from "./projectScripts";
import { deleteScript, saveScript, threadScripts } from "./ScriptEdits";
import ThreadDetails, { readFileScripts } from "./ThreadDetails";
import { type IMenuAnchor, SplitRow } from "./ThreadDetailsSplitRow";
import { LABEL, ROW } from "./threadDetailsStyles";
import ThreadSession, { projectId, runScript } from "./ThreadSession";
import { Button } from "./ui/Button";
import {
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
} from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { toastManager } from "./ui/toastStore";

const NO_FILE_SCRIPTS: readonly T3ProjectFileScript[] = [];

/** The details card's project scripts, following apps/web/src/components/ProjectScriptsControl.tsx. */
export function createScriptsRow() {
  const session = useProvider(ThreadSession);
  const scripts = useSelect(threadScripts, session);
  const sessionProjectId = useSelect(projectId, session);
  const details = useProvider(ThreadDetails);
  const detailsState = useEntity(details);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const bindings = useSelect(keybindings, environment);
  const navigation = useNavigation();
  const dispatch = useDispatch();
  const [menu, setMenu] = createSignal<IMenuAnchor | null>(null);
  const [request, setRequest] = createSignal<IScriptRequest | null>(null);
  let latestRequest = 0;
  onCleanup(() => {
    latestRequest = -1;
  });

  const grants = (scope: Parameters<typeof sessionGrantsScope>[1]) =>
    sessionGrantsScope(environmentState().Session, scope);
  const canRun = () => grants(AuthTerminalOperateScope);
  const edits = () => environmentState().Local.ScriptEdits;
  const importable = () =>
    importableScripts(detailsState().FileScripts ?? NO_FILE_SCRIPTS, scripts());
  const primary = () =>
    primaryScript(
      scripts(),
      environmentState().Local.Preferences.LastScripts[sessionProjectId() ?? ""] ?? null,
    );

  const close = () => setMenu(null);
  const toggle = (anchor: IMenuAnchor) => {
    if (menu()?.Trigger === anchor.Trigger) return close();
    void dispatch(readFileScripts, details);
    setMenu(anchor);
  };
  const run = (script: ProjectScript) => {
    close();
    void dispatch(runScript, session, script);
  };
  const ask = (next: IScriptRequest) => {
    latestRequest += 1;
    close();
    setRequest(next);
  };
  const add = () => ask({ ScriptId: null, Initial: EMPTY_SCRIPT });
  const save = (scriptId: string | null, input: IScriptInput, created: boolean) =>
    dispatch(saveScript, edits().$Id, sessionProjectId() ?? "", scriptId, input, created);
  const importScript = async (script: T3ProjectFileScript) => {
    const asked = ++latestRequest;
    const input = { ...fileScriptInput(script), ...(edits().MayBind ? { Keybinding: null } : {}) };
    const refused = (await save(null, input, false))?.Error ?? null;
    if (refused === null) return;
    if (asked === latestRequest) setRequest({ ScriptId: null, Initial: input, Error: refused });
    else
      toastManager.add({
        type: "error",
        title: `Failed to import ${script.name}.`,
        description: refused,
      });
  };

  const Row = () => (
    <Show
      when={scripts().length > 0 || importable().length > 0}
      fallback={
        <button class={ROW} onClick={add}>
          <Plus />
          <span class={LABEL}>Add project script</span>
        </button>
      }
    >
      <Show
        when={primary()}
        fallback={
          <SplitRow
            label="Actions"
            icon={<Wrench />}
            menuLabel="Choose project action"
            onRun={toggle}
            onMenu={toggle}
          />
        }
      >
        {(script) => (
          <SplitRow
            label={script().name}
            icon={<ScriptIcon icon={script().icon} />}
            disabled={!canRun()}
            tip={
              canRun()
                ? script().command
                : "Pair this client again with permission to run terminal commands."
            }
            menuLabel="Project scripts"
            onRun={() => run(script())}
            onMenu={toggle}
          />
        )}
      </Show>
    </Show>
  );

  const ScriptItem = (props: { script: ProjectScript }) => {
    const shortcut = () => {
      const command = scriptCommand(props.script.id);
      return command === null ? null : navigation.shortcut(command);
    };
    return (
      <MenuItem
        data-tip={props.script.command}
        data-script-row=""
        disabled={!canRun()}
        onClick={() => run(props.script)}
      >
        <ScriptIcon icon={props.script.icon} />
        <MenuItemLabel>{projectScriptMenuLabel(props.script)}</MenuItemLabel>
        <span class="relative ms-auto flex h-6 min-w-6 flex-none items-center justify-end pointer-coarse:gap-2">
          <Show when={shortcut()}>
            {(keys) => (
              <span class="transition-opacity pointer-fine:in-[[data-script-row]:hover]:opacity-0 pointer-fine:in-[[data-script-row]:focus-visible]:opacity-0">
                <MenuShortcut>{keys()}</MenuShortcut>
              </span>
            )}
          </Show>
          <span class="pointer-events-auto flex transition-opacity pointer-fine:pointer-events-none pointer-fine:absolute pointer-fine:top-1/2 pointer-fine:right-0 pointer-fine:-translate-y-1/2 pointer-fine:opacity-0 pointer-fine:in-[[data-script-row]:hover]:pointer-events-auto pointer-fine:in-[[data-script-row]:hover]:opacity-100 pointer-fine:in-[[data-script-row]:focus-visible]:pointer-events-auto pointer-fine:in-[[data-script-row]:focus-visible]:opacity-100">
            <Button
              variant="ghost"
              size="icon-xs"
              class="size-6"
              aria-label={`Edit ${props.script.name}`}
              onPointerDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                ask({
                  ScriptId: props.script.id,
                  Initial: scriptInput(props.script, bindings()),
                });
              }}
            >
              <Settings class="size-3.5" />
            </Button>
          </span>
        </span>
      </MenuItem>
    );
  };

  const Popups = () => (
    <>
      <Presence when={menu()} keyed>
        {(anchor) => (
          <MenuPopup
            anchor={anchor().Row}
            trigger={anchor().Trigger}
            align="end"
            class="w-(--anchor-width)"
            onClose={close}
          >
            <For each={scripts()}>{(script) => <ScriptItem script={script} />}</For>
            <Show when={importable().length > 0}>
              <Show when={scripts().length > 0}>
                <MenuSeparator />
              </Show>
              <MenuGroup>
                <MenuGroupLabel>From t3.json</MenuGroupLabel>
                <For each={importable()}>
                  {(script) => (
                    <MenuItem data-tip={script.command} onClick={() => void importScript(script)}>
                      <ScriptIcon icon={script.icon ?? "play"} />
                      <MenuItemLabel>{script.name}</MenuItemLabel>
                      <MenuShortcut>
                        <Download class="size-3.5" aria-label="Import" />
                      </MenuShortcut>
                    </MenuItem>
                  )}
                </For>
              </MenuGroup>
            </Show>
            <MenuItem onClick={add}>
              <Plus />
              <MenuItemLabel>Add project script</MenuItemLabel>
            </MenuItem>
          </MenuPopup>
        )}
      </Presence>
      <Presence when={request()} keyed>
        {(held) => (
          <ProjectScriptDialog
            request={held()}
            scripts={scripts()}
            canEdit={grants(AuthOrchestrationOperateScope)}
            canBind={edits().MayBind}
            onSave={save}
            onDelete={(scriptId) =>
              void dispatch(deleteScript, edits().$Id, sessionProjectId() ?? "", scriptId)
            }
            onClose={() => setRequest(null)}
          />
        )}
      </Presence>
    </>
  );

  return { Row, Popups, close };
}
