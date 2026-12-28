// Follows the model rows of ProjectDefaultsSettings.tsx, SettingsPanels.tsx and
// SourceControlWritingSettings.tsx in apps/web/src/components/settings.
import { createEffect, createMemo, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { generatorRows, textTargets } from "./generatorConfig";
import { generatorIconOf } from "./GeneratorIcon";
import type { IWireModelSelection } from "./Infrastructure/commandEffects";
import type { IWireServerConfig, IWireSettingsPatch } from "./Infrastructure/settings";
import {
  cleanupModelChoice,
  defaultModelChoice,
  fallbackModelChoice,
  guideModelChoice,
  guideModelSeed,
  type IModelChoice,
  type IModelSettingKey,
  textModelChoice,
  writerModelChoice,
  writingModel,
} from "./modelSettings";
import { saveServerSettings } from "./Settings";
import { TaskModelPicker } from "./TaskModelPicker";
import TextGenerators, { getDefaultTextGenerators, readGeneratorModels } from "./TextGenerators";
import { Switch } from "./ui/Switch";

/** The settings a switch turns on, and what that switch is called. */
const SEPARATE: Partial<Record<IModelSettingKey, string>> = {
  reviewGuideModelSelection: "Use a separate review guide model",
  sourceControlWriterModelSelection: "Use a separate source control writer model",
  speechPostProcessingModelSelection: "Use a separate cleanup model",
};

const THREAD_MODELS: readonly IModelSettingKey[] = [
  "defaultModelSelection",
  "fallbackModelSelection",
];

const TAKES_GENERATORS: readonly IModelSettingKey[] = [
  "textGenerationModelSelection",
  "sourceControlWriterModelSelection",
  "speechPostProcessingModelSelection",
];

const muted = "text-sm text-muted-foreground";

function useConfig(): () => IWireServerConfig | null {
  const environmentState = useEntity(useProvider(Environment));
  return () => environmentState().Replica.Config ?? null;
}

/** A model setting's picker, saved as it's picked. */
export function ModelSetting(props: { settingKey: IModelSettingKey; title: string }) {
  const config = useConfig();
  return (
    <Show when={config()}>
      {(held) => (
        <ModelSettingPicker settingKey={props.settingKey} title={props.title} config={held()} />
      )}
    </Show>
  );
}

function ModelSettingPicker(props: {
  settingKey: IModelSettingKey;
  title: string;
  config: IWireServerConfig;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const generators = useProvider(TextGenerators, () =>
    getDefaultTextGenerators(environmentState().EnvironmentId),
  );
  const generatorsState = useEntity(generators);
  createEffect(
    () =>
      TAKES_GENERATORS.includes(props.settingKey)
        ? JSON.stringify(
            generatorRows(props.config)
              .filter((row) => row.Config.enabled)
              .map(({ Id, Config }) => [Id, Config.kind, Config.baseUrl, Config.apiKey]),
          )
        : "[]",
    (connections) => {
      for (const [id] of JSON.parse(connections) as Array<[string]>)
        void dispatch(readGeneratorModels, generators, id, false);
    },
  );
  const saved = () => props.config.settings[props.settingKey] as IWireModelSelection | null;
  const lists = () => generatorsState().Models;
  const choice = createMemo((): IModelChoice => {
    switch (props.settingKey) {
      case "defaultModelSelection":
        return defaultModelChoice(props.config);
      case "fallbackModelSelection":
        return fallbackModelChoice(props.config);
      case "textGenerationModelSelection":
        return textModelChoice(props.config, lists());
      case "reviewGuideModelSelection":
        return guideModelChoice(props.config);
      case "sourceControlWriterModelSelection":
        return writerModelChoice(props.config, lists());
      case "speechPostProcessingModelSelection":
        return cleanupModelChoice(props.config, lists());
    }
  });
  const iconOf = createMemo(() => {
    const selection = choice().Selection;
    return selection === null || !TAKES_GENERATORS.includes(props.settingKey)
      ? undefined
      : generatorIconOf(
          generatorRows(props.config),
          textTargets(props.config, lists(), selection).Badges,
        );
  });
  const save = (selection: IWireModelSelection | null) =>
    void dispatch(saveServerSettings, environment, {
      [props.settingKey]: selection,
    } as IWireSettingsPatch);
  const pick = (next: IWireModelSelection) =>
    save(
      props.settingKey === "textGenerationModelSelection"
        ? writingModel(choice().Providers, next)
        : next,
    );
  const separate = () => SEPARATE[props.settingKey];
  const seed = () =>
    props.settingKey === "reviewGuideModelSelection"
      ? guideModelSeed(props.config)
      : textModelChoice(props.config, lists()).Selection;
  return (
    <>
      <Show when={separate() === undefined || saved() !== null}>
        <Show
          when={choice().Selection}
          fallback={
            <span class={muted}>
              {THREAD_MODELS.includes(props.settingKey)
                ? "No providers available"
                : "No text generation providers available."}
            </span>
          }
        >
          {(selection) => (
            <TaskModelPicker
              name={props.title}
              label={
                props.settingKey === "fallbackModelSelection" && saved() === null
                  ? "None"
                  : undefined
              }
              providers={choice().Providers}
              unusable={choice().Unusable}
              selection={selection()}
              disabled={false}
              offersOptions={
                choice().Note === null &&
                (props.settingKey !== "fallbackModelSelection" || saved() !== null)
              }
              picksCurrent={saved() === null}
              iconOf={iconOf()}
              onChange={pick}
            />
          )}
        </Show>
      </Show>
      <Show when={separate()}>
        {(label) => (
          <Switch
            checked={saved() !== null}
            disabled={saved() === null && seed() === null}
            aria-label={label()}
            onCheckedChange={(on) => save(on ? seed() : null)}
          />
        )}
      </Show>
    </>
  );
}

/** Why the default model can't run, under its description. */
export function ModelSettingNote(props: { settingKey: IModelSettingKey }) {
  const config = useConfig();
  const note = createMemo(() => {
    const held = config();
    return held === null || props.settingKey !== "defaultModelSelection"
      ? null
      : defaultModelChoice(held).Note;
  });
  return <Show when={note()}>{(text) => <span class="block pt-1">{text()}</span>}</Show>;
}
