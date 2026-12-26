import {
  type ActionGenerator,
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
import { serverError } from "./Infrastructure/serverError";
import { toast } from "./Infrastructure/toasts";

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

// Follows the failure toasts of the model list and its `run` actions in VoiceSettingsPanel.tsx.
const failed = (title: string, error: unknown) =>
  toast({ Kind: "error", Title: title, Description: serverError(error).message });

export const loadModels = action(
  function* loadModels(draft: IDictation): OpenGenerator {
    const asked = yield* askList(draft);
    try {
      yield* followList(draft, asked, yield* open(voiceModelsEffect()));
    } catch (error) {
      yield* failed("Could not load transcription models", error);
    }
  },
  { whileRunning: "restart" },
);

/** A model just downloaded is put in use unless it already is, as stock's setup does. */
export const downloadModel = action(
  function* downloadModel(draft: IDictation, modelId: string): OpenGenerator {
    yield* startTimer(Poll, draft, { everyMs: POLL_MS });
    try {
      let result = yield* open(voiceModelCommandEffect({ Command: "download", ModelId: modelId }));
      // Follows getSpeechModelDownloadOutcome in packages/client-runtime/src/voice-input/environment.ts.
      const model = result.Models.find((held) => held.id === modelId);
      if (!result.Cancelled && model?.state === "installed" && !model.active) {
        result = yield* open(voiceModelCommandEffect({ Command: "select", ModelId: modelId }));
      }
      yield* followCommand(draft, result.Models);
    } catch (error) {
      yield* failed("Could not download the model", error);
    }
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
  try {
    yield* followCommand(
      draft,
      (yield* open(voiceModelCommandEffect({ Command: kind, ModelId: modelId }))).Models,
    );
  } catch (error) {
    yield* failed(
      kind === "select" ? "Could not select the model" : "Could not cancel the download",
      error,
    );
  }
}

export const Poll = action(function* runPoll(draft: IDictation): OpenGenerator {
  const asked = yield* askList(draft);
  try {
    yield* followList(draft, asked, yield* open(voiceModelsEffect()));
  } catch (error) {
    // Quiet, as stock's progress refresh is.
    serverError(error);
  }
  if (draft.Models?.some(busy) === true || (yield* inFlight(downloadModel, draft))) return;
  yield* stopTimer(Poll, draft);
});

named("Voice", { Poll });
