// oxlint-disable-next-line t3code/no-rpc-permission-bypass -- this client has no atom command boundary (issues.md, "the command path assumes atoms"); the server authorizes each request
import { requestGuarded, RpcPermissionGuard } from "@t3tools/client-runtime/rpc";
import {
  type ListTextGeneratorModelsInput,
  ProviderInstanceId,
  type TextGeneratorConfig,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { implementation } from "treflex";

import { inEnvironment } from "./commandsImpl";
import { answerOf } from "./serverError";
import {
  checkGeneratorEffect,
  generatorModelsEffect,
  type IGeneratorModel,
  testGeneratorEffect,
} from "./textGenerators";

const allowAll = { authorize: () => Effect.void };

async function listed(
  target: { EnvironmentId: string; GeneratorId: string },
  input: Omit<ListTextGeneratorModelsInput, "id">,
): Promise<IGeneratorModel[]> {
  const { models } = await inEnvironment(
    target.EnvironmentId,
    requestGuarded(WS_METHODS.serverListTextGeneratorModels, {
      id: ProviderInstanceId.make(target.GeneratorId),
      ...input,
    }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
  );
  return models.map(({ id, name }) => ({ id, name }));
}

export const textGeneratorImplementations = [
  implementation(generatorModelsEffect, (input) =>
    listed(input, input.Refresh ? { refresh: true } : {}),
  ),
  implementation(checkGeneratorEffect, (input) =>
    answerOf(listed(input, { config: input.Config as TextGeneratorConfig })),
  ),
  implementation(testGeneratorEffect, async (input) => {
    await listed(input, { test: true, model: input.Model });
  }),
];
