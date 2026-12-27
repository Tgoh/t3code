import type { TextGeneratorConfig, TextGeneratorModel } from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

import type { IAnswer } from "./serverError";
import type { Wire } from "./wire";

export type IGeneratorModel = Wire<TextGeneratorModel>;
export type IGeneratorConfig = Wire<TextGeneratorConfig>;

interface IGenerator extends Effect {
  EnvironmentId: string;
  GeneratorId: string;
}

/** The models a saved text generator offers. */
export const generatorModelsEffect = defineEffect<
  IGenerator & {
    $Type: "generatorModels";
    /** Asks the service again, past the server's cached list. */
    Refresh: boolean;
  },
  IGeneratorModel[]
>("generatorModels");

/** The models an unsaved config, which can hold an API key, reaches. */
export const checkGeneratorEffect = defineEffect<
  IGenerator & { $Type: "checkGenerator"; Config: IGeneratorConfig },
  IAnswer<IGeneratorModel[]>
>("checkGenerator", { redact: true });

/** Has one of a saved generator's models answer a tiny prompt. */
export const testGeneratorEffect = defineEffect<
  IGenerator & { $Type: "testGenerator"; Model: string },
  void
>("testGenerator");
