import {
  T3_PROJECT_FILE_NAME,
  type T3ProjectFileScript,
  type ThreadEnvMode,
} from "@t3tools/contracts";
import { parseT3ProjectFile } from "@t3tools/shared/t3ProjectFile";
import { action, type ActionGenerator, attempt, type Entity } from "treflex";
import { createProvider } from "treflex-solid";

import { readProjectFileEffect } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";

/** What a checkout's `t3.json` declares, for the settings page that shows it. */
export interface IProjectFile extends Entity<IProjectFile> {
  Scripts: readonly T3ProjectFileScript[];
  /** The file is there but doesn't parse. */
  Invalid: boolean;
  /** Where it starts new threads, or null when it doesn't say. */
  EnvMode: ThreadEnvMode | null;
}

export const emptyProjectFile = (): Omit<IProjectFile, "$Id"> => ({
  Scripts: [],
  Invalid: false,
  EnvMode: null,
});

const ProjectFile = createProvider<IProjectFile>("ProjectFile", { component: true });
export default ProjectFile;

// Follows useT3ProjectFileState in apps/web/src/hooks/useT3ProjectFileScripts.ts.
export const readProjectFile = action(
  function* readProjectFile(
    draft: IProjectFile,
    environmentId: string,
    root: string,
  ): ActionGenerator {
    const [failure, read] = yield* attempt(
      readProjectFileEffect({
        EnvironmentId: environmentId,
        Cwd: root,
        Path: T3_PROJECT_FILE_NAME,
      }),
      ServerError,
    );
    if (failure || read.Kind !== "text" || read.Truncated) return;
    const file = parseT3ProjectFile(read.Contents);
    draft.Scripts = file?.scripts ?? [];
    draft.Invalid = file === null;
    draft.EnvMode = file?.defaultThreadEnvMode ?? null;
  },
  { whileRunning: "restart" },
);
