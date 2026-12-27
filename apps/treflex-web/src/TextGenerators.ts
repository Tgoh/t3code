import { action, attempt, type Entity, open, type OpenGenerator } from "treflex";
import { createProvider } from "treflex-solid";

import { ServerError } from "./Infrastructure/serverError";
import {
  checkGeneratorEffect,
  generatorModelsEffect,
  type IGeneratorConfig,
  type IGeneratorModel,
  testGeneratorEffect,
} from "./Infrastructure/textGenerators";

interface IGeneratorModels {
  /** Null until the service first answers. */
  List: IGeneratorModel[] | null;
  Error: string | null;
}

/** What the text generators' services list, while the settings show them. */
export interface ITextGenerators extends Entity<ITextGenerators> {
  EnvironmentId: string;
  Models: Record<string, IGeneratorModels>;
}

export const getDefaultTextGenerators = (environmentId: string): Omit<ITextGenerators, "$Id"> => ({
  EnvironmentId: environmentId,
  Models: {},
});

export const readGeneratorModels = action(function* readGeneratorModels(
  draft: ITextGenerators,
  generatorId: string,
  refresh: boolean,
): OpenGenerator {
  const [failure, models] = yield* attempt(
    open(
      generatorModelsEffect({
        EnvironmentId: draft.EnvironmentId,
        GeneratorId: generatorId,
        Refresh: refresh,
      }),
    ),
    ServerError,
  );
  draft.Models[generatorId] = failure
    ? { List: draft.Models[generatorId]?.List ?? null, Error: failure.message }
    : { List: models, Error: null };
});

/** Lists the models a config reaches, before it's saved. Answers why it couldn't, or null. */
export const checkGenerator = action(
  function* checkGenerator(
    draft: ITextGenerators,
    generatorId: string,
    config: IGeneratorConfig,
  ): OpenGenerator<string | null> {
    const answer = yield* open(
      checkGeneratorEffect({
        EnvironmentId: draft.EnvironmentId,
        GeneratorId: generatorId,
        Config: config,
      }),
    );
    if (answer.Error !== null) return answer.Error;
    draft.Models[generatorId] = { List: answer.Data, Error: null };
    return null;
  },
  { redactArgs: true },
);

/** Some services list models without checking the key, so this asks one. Answers why it failed, or null. */
export const testGenerator = action(function* testGenerator(
  draft: ITextGenerators,
  generatorId: string,
  model: string,
): OpenGenerator<string | null> {
  const [failure] = yield* attempt(
    open(
      testGeneratorEffect({
        EnvironmentId: draft.EnvironmentId,
        GeneratorId: generatorId,
        Model: model,
      }),
    ),
    ServerError,
  );
  return failure ? failure.message : null;
});

export default createProvider<ITextGenerators>("TextGenerators", { component: true });
