import type { EnvironmentSpeechStatus } from "@t3tools/contracts";
import {
  type ActionGenerator,
  attempt,
  type Entity,
  handOff,
  inFlight,
  type OpenGenerator,
  open,
  startTimer,
  stopTimer,
  transientKind,
  named,
  action,
} from "treflex";
import { createProvider } from "treflex-solid";

import type { IDictation } from "./Dictation";
import {
  type IVoiceEngineCommand,
  type IVoiceModel,
  voiceEngineEffect,
  voiceModelCommandEffect,
  voiceModelLinkEffect,
  voiceModelsEffect,
  voiceStatusEffect,
} from "./Infrastructure/dictation";
import { ServerError } from "./Infrastructure/serverError";
import { toastFailure } from "./Infrastructure/toasts";

// Follows the progress poll in apps/web/src/components/settings/VoiceSettingsPanel.tsx.
export const POLL_MS = 1_000;

export const megabytes = (bytes: number) =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;

const busy = (model: IVoiceModel) => model.state === "downloading" || model.state === "verifying";

const listMark = transientKind("Voice/ModelList", { Asked: 0, Shown: 0 });

/** Numbers a read of the list as it's sent, for `followList` to place its answer by. */
export function* askList(draft: IDictation): ActionGenerator<number> {
  const mark = yield* listMark(draft);
  mark.Asked += 1;
  return mark.Asked;
}

/** Shows a read's list unless `Models` already holds a later read's or a command's answer. */
export function* followList(
  draft: IDictation,
  asked: number,
  models: IVoiceModel[],
): ActionGenerator {
  const mark = yield* listMark(draft);
  if (asked <= mark.Shown) return;
  mark.Shown = asked;
  yield* follow(draft, models);
}

function* followCommand(draft: IDictation, models: IVoiceModel[]): ActionGenerator {
  yield* handOff(readStatus(draft));
  yield* followList(draft, yield* askList(draft), models);
}

function* follow(draft: IDictation, models: IVoiceModel[]): ActionGenerator {
  const scores = new Map(draft.Models?.map((held) => [held.id, held.benchmark]));
  draft.Models = models.map((held) => {
    const benchmark = held.benchmark ?? scores.get(held.id);
    return benchmark === undefined ? held : { ...held, benchmark };
  });
  if (models.some(busy)) yield* startTimer(Poll, draft, { everyMs: POLL_MS });
}

// The failure toasts here follow the model list and its `run` actions in VoiceSettingsPanel.tsx.
export const loadModels = action(
  function* loadModels(draft: IDictation): OpenGenerator {
    const asked = yield* askList(draft);
    yield* handOff(readStatus(draft));
    const [failure, models] = yield* attempt(
      open(voiceModelsEffect({ Benchmarks: true })),
      ServerError,
    );
    if (failure) yield* toastFailure("Could not load transcription models", failure);
    else yield* followList(draft, asked, models);
  },
  { whileRunning: "restart" },
);

const statusMark = transientKind("Voice/Status", { Changes: 0 });

/** Reads how the server transcribes, for Voice settings. A failure is quiet and keeps the last. */
export const readStatus = action(
  function* readStatus(draft: IDictation): OpenGenerator {
    const { Changes } = yield* statusMark(draft);
    const [failure, status] = yield* attempt(open(voiceStatusEffect()), ServerError);
    if (!failure && (yield* statusMark(draft)).Changes === Changes) draft.Status = status;
  },
  { whileRunning: "restart" },
);

const ENGINE_FAILURES: Record<IVoiceEngineCommand["Command"], string> = {
  acceleration: "Could not change transcription hardware",
  unloadTimeout: "Could not change when the model unloads",
  unload: "Could not unload the model",
};

export const changeEngine = action(
  function* changeEngine(draft: IDictation, command: IVoiceEngineCommand): OpenGenerator {
    const { Command } = command;
    const [failure, status] = yield* attempt(open(voiceEngineEffect({ Do: command })), ServerError);
    (yield* statusMark(draft)).Changes += 1;
    if (failure) yield* toastFailure(ENGINE_FAILURES[Command], failure);
    else draft.Status = status;
  },
  { whileRunning: "ignore" },
);

type ISupportedStatus = Extract<EnvironmentSpeechStatus, { supported: true }>;

/** Whether the server's model is in memory, asked each second while Voice settings shows it. */
export interface ISpeechMemory extends Entity<ISpeechMemory> {
  /** Undefined until the first answer, and null when the server didn't say. */
  LoadState: ISupportedStatus["modelLoadState"] | null;
}

export const SpeechMemory = createProvider<ISpeechMemory>("SpeechMemory", { component: true });

export const PollMemory = action(function* PollMemory(draft: ISpeechMemory): OpenGenerator {
  const [failure, status] = yield* attempt(open(voiceStatusEffect()), ServerError);
  draft.LoadState = failure || !status.supported ? null : (status.modelLoadState ?? null);
});

export const followMemory = action(function* followMemory(draft: ISpeechMemory): ActionGenerator {
  yield* startTimer(PollMemory, draft, { everyMs: POLL_MS });
  yield* handOff(PollMemory(draft));
});

function* download(modelId: string, use: boolean): OpenGenerator<IVoiceModel[]> {
  const result = yield* open(voiceModelCommandEffect({ Command: "download", ModelId: modelId }));
  if (!use) return result.Models;
  // Follows getSpeechModelDownloadOutcome in packages/client-runtime/src/voice-input/environment.ts.
  const model = result.Models.find((held) => held.id === modelId);
  if (result.Cancelled || model?.state !== "installed" || model.active) return result.Models;
  return (yield* open(voiceModelCommandEffect({ Command: "select", ModelId: modelId }))).Models;
}

/**
 * A model just downloaded is put in use unless it already is, as stock's setup does. With `use`
 * off it's only downloaded, as from stock's list of models.
 */
export const downloadModel = action(
  function* downloadModel(draft: IDictation, modelId: string, use = true): OpenGenerator {
    yield* startTimer(Poll, draft, { everyMs: POLL_MS });
    const [failure, models] = yield* attempt(download(modelId, use), ServerError);
    if (failure) yield* toastFailure("Could not download the model", failure);
    else yield* followCommand(draft, models);
  },
  { whileRunning: "ignore" },
);

export const selectModel = action(
  function* selectModel(draft: IDictation, modelId: string): OpenGenerator {
    yield* command(draft, "select", modelId);
  },
  { whileRunning: "ignore" },
);

export const cancelDownload = action(
  function* cancelDownload(draft: IDictation, modelId: string): OpenGenerator {
    yield* command(draft, "cancel", modelId);
  },
  { whileRunning: "ignore" },
);

/** Deletes a downloaded model, or stops using a linked file, which stays on disk. */
export const removeModel = action(
  function* removeModel(draft: IDictation, modelId: string): OpenGenerator {
    yield* command(draft, "remove", modelId);
  },
  { whileRunning: "ignore" },
);

/** Uses the model files at a path on the server. Answers whether it found any. */
export const linkModels = action(
  function* linkModels(draft: IDictation, path: string): OpenGenerator<boolean> {
    const [failure, models] = yield* attempt(
      open(voiceModelLinkEffect({ Path: path })),
      ServerError,
    );
    if (failure) {
      yield* toastFailure("Could not use a model from that path", failure);
      return false;
    }
    yield* followCommand(draft, models);
    return true;
  },
  { whileRunning: "ignore" },
);

const COMMAND_FAILURES = {
  select: "Could not select the model",
  cancel: "Could not cancel the download",
  remove: "Could not delete the model",
};

function* command(
  draft: IDictation,
  kind: keyof typeof COMMAND_FAILURES,
  modelId: string,
): OpenGenerator {
  const [failure, result] = yield* attempt(
    open(voiceModelCommandEffect({ Command: kind, ModelId: modelId })),
    ServerError,
  );
  if (failure) yield* toastFailure(COMMAND_FAILURES[kind], failure);
  else yield* followCommand(draft, result.Models);
}

export const Poll = action(function* runPoll(draft: IDictation): OpenGenerator {
  const asked = yield* askList(draft);
  // A failure is quiet, as stock's progress refresh is.
  const [failure, models] = yield* attempt(
    open(voiceModelsEffect({ Benchmarks: false })),
    ServerError,
  );
  if (!failure) yield* followList(draft, asked, models);
  if (draft.Models?.some(busy) === true || (yield* inFlight(downloadModel, draft))) return;
  yield* stopTimer(Poll, draft);
});

named("Voice", { Poll, PollMemory });
