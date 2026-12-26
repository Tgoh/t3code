import {
  createTestRuntime,
  type FailureEvent,
  fireTimer,
  settled,
  type TestRuntimeOptions,
  implementation,
} from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { getDefaultDictation, type IDictation } from "./Dictation";
import type { IVoiceModel, IVoiceModelCommandResult } from "./Infrastructure/dictation";
import { serverFailure } from "./Infrastructure/serverError";
import type { IToastRequest } from "./Infrastructure/toasts";
import { downloadModel, loadModels, Poll, POLL_MS, selectModel } from "./VoiceModels";
import { toastEffect } from "./Infrastructure/toasts";
import { voiceModelCommandEffect, voiceModelsEffect } from "./Infrastructure/dictation";

const model = (id: string, state: IVoiceModel["state"], active = false) =>
  ({ id, name: id, description: "", size: 100, state, active, recommended: false }) as IVoiceModel;

interface ICommand {
  Command: string;
  ModelId: string;
}

function rig(
  catalog: () => IVoiceModel[] | Promise<IVoiceModel[]>,
  command: (
    effect: ICommand,
  ) => IVoiceModel[] | IVoiceModelCommandResult | Promise<IVoiceModel[]> = () => [],
  options?: TestRuntimeOptions,
) {
  const commands: ICommand[] = [];
  const failures: FailureEvent[] = [];
  const toasts: IToastRequest[] = [];
  const runtime = createTestRuntime<IDictation>(
    { $Id: "Voice", ...getDefaultDictation() },
    {
      ...options,
      implementations: [
        implementation(
          toastEffect,
          ({ $Type: _type, ...request }: IToastRequest & { $Type: string }) => {
            toasts.push(request);
          },
        ),
        implementation(voiceModelsEffect, catalog),
        implementation(voiceModelCommandEffect, async (effect: ICommand) => {
          commands.push({ Command: effect.Command, ModelId: effect.ModelId });
          const answer = await command(effect);
          return Array.isArray(answer) ? { Models: answer, Cancelled: false } : answer;
        }),
      ],
    },
  );
  runtime.on("failure", (failure) => failures.push(failure));
  return {
    runtime,
    failures,
    toasts,
    commands,
    polling: () => runtime.timers(runtime.state).some((row) => row.action === "Voice/Poll"),
    tick: () => fireTimer(runtime, runtime.state, Poll),
  };
}

describe("voice models", () => {
  it("polls while a model downloads, and stops in the tick that finds none", async () => {
    let catalog = [model("base", "downloading")];
    const voice = rig(() => catalog);
    await voice.runtime.dispatch(loadModels, voice.runtime.state);
    expect(voice.runtime.state.Models).toEqual(catalog);
    expect(voice.runtime.timers()).toMatchObject([{ action: "Voice/Poll", everyMs: POLL_MS }]);

    await voice.tick();
    expect(voice.polling()).toBe(true);
    catalog = [model("base", "installed", true)];
    await voice.tick();
    expect(voice.runtime.state.Models).toEqual(catalog);
    expect(voice.polling()).toBe(false);
  });

  it("refreshes progress during a download, then puts the downloaded model in use", async () => {
    let finish!: (models: IVoiceModel[]) => void;
    let catalog = [model("base", "downloadable")];
    const voice = rig(
      () => catalog,
      (effect) =>
        effect.Command === "download"
          ? new Promise<IVoiceModel[]>((resolve) => {
              finish = resolve;
            })
          : [model("base", "installed", true)],
    );
    const downloading = voice.runtime.dispatch(downloadModel, voice.runtime.state, "base");
    void voice.runtime.dispatch(downloadModel, voice.runtime.state, "base");
    await settled();
    expect(voice.commands).toEqual([{ Command: "download", ModelId: "base" }]);
    expect(voice.polling()).toBe(true);

    catalog = [model("base", "downloading")];
    await voice.tick();
    expect(voice.runtime.state.Models).toEqual(catalog);

    catalog = [model("base", "installed")];
    finish(catalog);
    await downloading;
    expect(voice.commands).toEqual([
      { Command: "download", ModelId: "base" },
      { Command: "select", ModelId: "base" },
    ]);
    expect(voice.runtime.state.Models).toEqual([model("base", "installed", true)]);
    catalog = [model("base", "installed", true)];
    await voice.tick();
    expect(voice.polling()).toBe(false);
  });

  it("keeps the model in use when a download was cancelled as it finished", async () => {
    const voice = rig(
      () => [],
      () => ({ Models: [model("base", "installed")], Cancelled: true }),
    );
    await voice.runtime.dispatch(downloadModel, voice.runtime.state, "base");
    expect(voice.commands).toEqual([{ Command: "download", ModelId: "base" }]);
    expect(voice.runtime.state.Models).toEqual([model("base", "installed")]);
  });

  const lateLists = (command: (effect: ICommand) => IVoiceModel[] | Promise<IVoiceModel[]>) => {
    const lists: Array<(models: IVoiceModel[]) => void> = [];
    const voice = rig(() => new Promise<IVoiceModel[]>((resolve) => lists.push(resolve)), command);
    return { voice, lists };
  };

  it("keeps the pick when a list asked for before it lands after it", async () => {
    const picked = [model("base", "installed"), model("small", "installed", true)];
    const { voice, lists } = lateLists(() => picked);
    void voice.runtime.dispatch(loadModels, voice.runtime.state);
    await settled();
    await voice.runtime.dispatch(selectModel, voice.runtime.state, "small");
    lists[0]!([model("base", "installed", true), model("small", "installed")]);
    await settled();
    expect(voice.runtime.state.Models).toEqual(picked);
    lists[1]?.(picked);
    await settled();
    expect(voice.runtime.state.Models).toEqual(picked);
    expect(voice.toasts).toEqual([]);
  });

  it("keeps a downloaded model in use when a poll asked for before that lands after it", async () => {
    let finish!: (models: IVoiceModel[]) => void;
    const { voice, lists } = lateLists((effect) =>
      effect.Command === "download"
        ? new Promise<IVoiceModel[]>((resolve) => {
            finish = resolve;
          })
        : [model("base", "installed", true)],
    );
    const downloading = voice.runtime.dispatch(downloadModel, voice.runtime.state, "base");
    await settled();
    const ticking = voice.tick();
    await settled();
    finish([model("base", "installed")]);
    await downloading;
    lists[0]!([model("base", "installed")]);
    await ticking;
    await settled();
    expect(voice.runtime.state.Models).toEqual([model("base", "installed", true)]);
  });

  it("shows a server's refusal, and sends a bug to the failure route", async () => {
    let fail: Error = serverFailure("Model not found.");
    const voice = rig(
      () => [],
      () => {
        throw fail;
      },
      { allowFailures: [selectModel] },
    );
    await voice.runtime.dispatch(selectModel, voice.runtime.state, "base");
    expect(voice.toasts).toEqual([
      { Kind: "error", Title: "Could not select the model", Description: "Model not found." },
    ]);

    fail = new TypeError("models is undefined");
    await expect(voice.runtime.dispatch(selectModel, voice.runtime.state, "base")).rejects.toThrow(
      TypeError,
    );
    expect(voice.failures).toMatchObject([{ label: "selectModel" }]);
  });
});
