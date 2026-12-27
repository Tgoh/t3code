import {
  type ActionGenerator,
  attempt,
  inFlight,
  type OpenGenerator,
  open,
  startTimer,
  stopTimer,
  transientKind,
  named,
  action,
} from "treflex";

import type { IDictation } from "./Dictation";
import {
  type IVoiceModel,
  voiceModelCommandEffect,
  voiceModelsEffect,
} from "./Infrastructure/dictation";
import { ServerError } from "./Infrastructure/serverError";
import { toastFailure } from "./Infrastructure/toasts";

// Follows the progress poll in apps/web/src/components/settings/VoiceSettingsPanel.tsx.
export const POLL_MS = 1_000;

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
  yield* followList(draft, yield* askList(draft), models);
}

function* follow(draft: IDictation, models: IVoiceModel[]): ActionGenerator {
  draft.Models = models;
  if (models.some(busy)) yield* startTimer(Poll, draft, { everyMs: POLL_MS });
}

// The failure toasts here follow the model list and its `run` actions in VoiceSettingsPanel.tsx.
export const loadModels = action(
  function* loadModels(draft: IDictation): OpenGenerator {
    const asked = yield* askList(draft);
    const [failure, models] = yield* attempt(open(voiceModelsEffect()), ServerError);
    if (failure) yield* toastFailure("Could not load transcription models", failure);
    else yield* followList(draft, asked, models);
  },
  { whileRunning: "restart" },
);

function* download(modelId: string): OpenGenerator<IVoiceModel[]> {
  const result = yield* open(voiceModelCommandEffect({ Command: "download", ModelId: modelId }));
  // Follows getSpeechModelDownloadOutcome in packages/client-runtime/src/voice-input/environment.ts.
  const model = result.Models.find((held) => held.id === modelId);
  if (result.Cancelled || model?.state !== "installed" || model.active) return result.Models;
  return (yield* open(voiceModelCommandEffect({ Command: "select", ModelId: modelId }))).Models;
}

/** A model just downloaded is put in use unless it already is, as stock's setup does. */
export const downloadModel = action(
  function* downloadModel(draft: IDictation, modelId: string): OpenGenerator {
    yield* startTimer(Poll, draft, { everyMs: POLL_MS });
    const [failure, models] = yield* attempt(download(modelId), ServerError);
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

function* command(draft: IDictation, kind: "select" | "cancel", modelId: string): OpenGenerator {
  const [failure, result] = yield* attempt(
    open(voiceModelCommandEffect({ Command: kind, ModelId: modelId })),
    ServerError,
  );
  if (failure)
    yield* toastFailure(
      kind === "select" ? "Could not select the model" : "Could not cancel the download",
      failure,
    );
  else yield* followCommand(draft, result.Models);
}

export const Poll = action(function* runPoll(draft: IDictation): OpenGenerator {
  const asked = yield* askList(draft);
  // A failure is quiet, as stock's progress refresh is.
  const [failure, models] = yield* attempt(open(voiceModelsEffect()), ServerError);
  if (!failure) yield* followList(draft, asked, models);
  if (draft.Models?.some(busy) === true || (yield* inFlight(downloadModel, draft))) return;
  yield* stopTimer(Poll, draft);
});

named("Voice", { Poll });
