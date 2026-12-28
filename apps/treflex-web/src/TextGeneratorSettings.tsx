// Follows apps/web/src/components/settings/TextGeneratorsSettings.tsx.
import { createMemo, createSignal, For, lazy, Loading, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { generatorPatch, generatorRows, type IGeneratorRow } from "./generatorConfig";
import { GeneratorIcon } from "./GeneratorIcon";
import { EllipsisVertical, Plus } from "./icons";
import type { IWireServerConfig, IWireSettingsPatch } from "./Infrastructure/settings";
import { saveSecretSettings, saveServerSettings } from "./Settings";
import { TEXT_GENERATORS_ID } from "./settingsPages";
import { SettingsRowFrame, SettingsSection } from "./SettingsView";
import TextGenerators, { getDefaultTextGenerators, readGeneratorModels } from "./TextGenerators";
import { Button } from "./ui/Button";
import { Caught } from "./ui/Caught";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { keepFocus } from "./ui/keepFocus";
import { MenuItem, MenuPopup, openMenuFromKeys } from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { Switch } from "./ui/Switch";

const TextGeneratorWizard = lazy(() => import("./TextGeneratorWizard"));
const TextGeneratorModels = lazy(() => import("./TextGeneratorModels"));

/** A null row adds one. */
type IOpened = { Kind: "edit"; Row: IGeneratorRow | null } | IOpenedRow;
type IOpenedRow = { Kind: "models" | "remove"; Row: IGeneratorRow };

/** Model APIs that write short text without starting a coding agent. */
export function TextGeneratorSettings(props: { config: IWireServerConfig; canManage: boolean }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const generators = useProvider(TextGenerators, () =>
    getDefaultTextGenerators(environmentState().EnvironmentId),
  );
  const [opened, setOpened] = createSignal<IOpened | null>(null);
  const rows = createMemo(() => generatorRows(props.config));
  const close = () => setOpened(null);
  const editing = () => {
    const held = opened();
    return held?.Kind === "edit" ? held : null;
  };
  const at = (kind: IOpenedRow["Kind"]) => {
    const held = opened();
    return held?.Kind === kind ? (held as IOpenedRow).Row : null;
  };
  return (
    <TextGenerators value={generators}>
      <div
        data-setting-id={TEXT_GENERATORS_ID}
        ref={keepFocus((section) => section.querySelector<HTMLElement>("button"))}
      >
        <SettingsSection
          title="Text generators"
          action={
            <Show when={props.canManage}>
              <Button
                size="xs"
                variant="outline"
                onClick={() => setOpened({ Kind: "edit", Row: null })}
              >
                <Plus class="size-3" aria-hidden="true" />
                Add generator
              </Button>
            </Show>
          }
        >
          <For
            each={rows()}
            keyed={(row) => row.Id}
            fallback={
              <SettingsRowFrame
                title="No text generators yet"
                description="Add a model API to write thread titles, commit messages, and other short text without starting a coding agent."
              />
            }
          >
            {(row) => (
              <GeneratorRow
                row={row()}
                canManage={props.canManage}
                onEdit={() => setOpened({ Kind: "edit", Row: row() })}
                onModels={() => {
                  void dispatch(readGeneratorModels, generators, row().Id, false);
                  setOpened({ Kind: "models", Row: row() });
                }}
                onRemove={() => setOpened({ Kind: "remove", Row: row() })}
                onEnable={(enabled) =>
                  void dispatch(
                    saveSecretSettings,
                    environment,
                    generatorPatch(props.config, row().Id, { ...row().Config, enabled }, false),
                  )
                }
              />
            )}
          </For>
        </SettingsSection>
        <Caught
          fallback={
            <p role="alert" class="mx-0 mt-3 mb-0 px-4 text-[0.8125rem] text-destructive">
              Couldn't load the dialog. Reload to try again.
            </p>
          }
        >
          <Loading fallback={null}>
            <Presence when={editing()}>
              {(held) => (
                <TextGeneratorWizard config={props.config} editing={held().Row} onClose={close} />
              )}
            </Presence>
            <Presence when={at("models")}>
              {(row) => <TextGeneratorModels id={row().Id} name={row().Name} onClose={close} />}
            </Presence>
          </Loading>
        </Caught>
        <Presence when={at("remove")}>
          {(row) => (
            <ConfirmDialog
              question={`Remove ${row().Name}?`}
              consequence={`This deletes the API key stored on ${environmentState().Label || "this environment"}. Anything set to use this generator falls back to the text generation model.`}
              action="Remove"
              onConfirm={() =>
                void dispatch(saveServerSettings, environment, {
                  textGenerators: { [row().Id]: null },
                } as IWireSettingsPatch)
              }
              onClose={close}
            />
          )}
        </Presence>
      </div>
    </TextGenerators>
  );
}

function GeneratorRow(props: {
  row: IGeneratorRow;
  canManage: boolean;
  onEdit: () => void;
  onModels: () => void;
  onRemove: () => void;
  onEnable: (enabled: boolean) => void;
}) {
  const [menu, setMenu] = createSignal<HTMLElement | null>(null);
  const toggle = (trigger: HTMLElement) => setMenu((held) => (held === null ? trigger : null));
  return (
    <SettingsRowFrame
      title={
        <span class="inline-flex min-w-0 items-center gap-2.5">
          <GeneratorIcon brand={props.row.Brand} name={props.row.Name} size={20} />
          <span class="wrap-anywhere">{props.row.Name}</span>
        </span>
      }
      description={
        <span class="block truncate ps-7.5">
          {props.row.Config.enabled ? "" : "Off · "}
          {props.row.Config.baseUrl.replace(/^https?:\/\//, "")}
        </span>
      }
      control={
        <Show when={props.canManage}>
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={`More actions for ${props.row.Name}`}
            aria-haspopup="menu"
            aria-expanded={menu() === null ? "false" : "true"}
            onClick={(event) => toggle(event.currentTarget)}
            onKeyDown={(event) => {
              const trigger = event.currentTarget;
              openMenuFromKeys(event, () => toggle(trigger));
            }}
          >
            <EllipsisVertical />
          </Button>
          <Presence when={menu()} keyed>
            {(trigger) => (
              <MenuPopup anchor={trigger()} align="end" onClose={() => setMenu(null)}>
                <MenuItem onClick={() => props.onEdit()}>Edit</MenuItem>
                <MenuItem disabled={!props.row.Config.enabled} onClick={() => props.onModels()}>
                  Show models
                </MenuItem>
                <MenuItem variant="destructive" onClick={() => props.onRemove()}>
                  Remove
                </MenuItem>
              </MenuPopup>
            )}
          </Presence>
          <Switch
            checked={props.row.Config.enabled}
            aria-label={`Enable ${props.row.Name}`}
            onCheckedChange={(enabled) => props.onEnable(enabled)}
          />
        </Show>
      }
    />
  );
}
