// Follows planScopedSettingsPatch and planScopedSettingsClear in
// apps/web/src/components/settings/scopedSettings.ts, for one project, and
// withProjectGroupingOverride in apps/web/src/sidebarProjectGrouping.ts.
import { derivePhysicalProjectKey } from "@t3tools/client-runtime/state/project-grouping";
import type {
  EnvironmentId,
  ProjectId,
  ProjectScript,
  ServerSettings,
  SpeechCustomWords,
  ThreadEnvMode,
} from "@t3tools/contracts";
import {
  type LegacyProjectSettingsFields,
  resolveProjectSettings,
} from "@t3tools/shared/projectSettings";

import type { IWireModelSelection } from "./Infrastructure/commandEffects";
import type {
  IWireClientSettings,
  IWireServerConfig,
  IWireSettingsPatch,
} from "./Infrastructure/settings";
import type { IWireProject } from "./Infrastructure/wire";
import { defaultModelChoice, type IModelChoice } from "./modelSettings";

export interface IProjectOverrides {
  defaultModelSelection: IWireModelSelection;
  defaultThreadEnvMode: ThreadEnvMode;
  defaultProjectScripts: readonly ProjectScript[];
  speechProjectCustomWords: SpeechCustomWords;
}

export type IGroupingMode = IWireClientSettings["sidebarProjectGroupingMode"];

export const GROUPING_LABELS: Record<IGroupingMode, string> = {
  repository: "Group by repository",
  repository_path: "Group by repository path",
  separate: "Keep separate",
};

function resolved(
  config: IWireServerConfig,
  project: IWireProject,
  fileMode: ThreadEnvMode | null = null,
) {
  // The server leaves an unset mode out, where the resolver expects null.
  const settings = {
    ...config.settings,
    defaultThreadEnvMode: config.settings.defaultThreadEnvMode ?? null,
  } as unknown as ServerSettings;
  return resolveProjectSettings(
    settings,
    project.id as ProjectId,
    project as LegacyProjectSettingsFields,
    fileMode === null ? null : { defaultThreadEnvMode: fileMode },
  );
}

export const projectOverrides = (config: IWireServerConfig, project: IWireProject) =>
  resolved(config, project).overrides;

export function projectModelChoice(config: IWireServerConfig, project: IWireProject): IModelChoice {
  const settings = resolved(config, project).settings as unknown as IWireServerConfig["settings"];
  return defaultModelChoice({ ...config, settings }, project.id);
}

/** Where the project's new threads start; `fileMode` is what its `t3.json` says. */
export const projectWorkspace = (
  config: IWireServerConfig,
  project: IWireProject,
  fileMode: ThreadEnvMode | null,
): ThreadEnvMode => resolved(config, project, fileMode).settings.defaultThreadEnvMode;

/** The words everyone who dictates in a project shares: its own, or the server's until it has some. */
export const sharedWords = (
  config: IWireServerConfig | null,
  project: IWireProject | undefined,
): SpeechCustomWords => {
  if (config === null) return [];
  return project === undefined
    ? config.settings.speechProjectCustomWords
    : resolved(config, project).settings.speechProjectCustomWords;
};

/** Saves the project's own value, or with undefined goes back to the environment's. */
export function projectOverridePatch<K extends keyof IProjectOverrides>(
  config: IWireServerConfig,
  projectId: string,
  key: K,
  value: IProjectOverrides[K] | undefined,
): IWireSettingsPatch {
  const all = config.settings.projectSettingsOverrides as Record<string, Record<string, unknown>>;
  const { [key]: _held, ...others } = all[projectId] ?? {};
  return {
    projectSettingsOverrides: {
      [projectId]: value === undefined ? others : { ...others, [key]: value },
    },
  } as unknown as IWireSettingsPatch;
}

export const groupingKey = (environmentId: string, project: IWireProject): string =>
  derivePhysicalProjectKey({
    environmentId: environmentId as EnvironmentId,
    workspaceRoot: project.workspaceRoot,
  });

export function withGroupingOverride(
  overrides: IWireClientSettings["sidebarProjectGroupingOverrides"] | undefined,
  key: string,
  mode: IGroupingMode | "inherit",
): Record<string, IGroupingMode> {
  const { [key]: _held, ...others } = overrides ?? {};
  return mode === "inherit" ? others : { ...others, [key]: mode };
}
