import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { action, type ActionGenerator, settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { Composer } from "./Composer";
import { ATTACH_RECORDING_EVENT, type IAttachRecording } from "./composerFocus";
import Dictation from "./Dictation";
import Environment, { type IEnvironment } from "./Environment";
import { FolderCatalog } from "./FolderCatalog";
import type { IFilePlace } from "./questions";
import OpenThread from "./OpenThread";
import { connect, configSnapshot, replayProvider } from "./testing/server";
import { commandItem, emptyProjection, snapshotOf, THREAD_ID } from "./testing/threadFixture";
import ThreadSession from "./ThreadSession";

vi.stubGlobal("matchMedia", () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
}));
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const takeFiles = action(function* takeFiles(draft: IEnvironment): ActionGenerator {
  draft.FileAttachmentLimit = 1_000;
});

const asking = (question: object) =>
  snapshotOf(
    {
      ...emptyProjection(),
      runtimeRequests: [
        { id: "r-1", kind: "user_input", status: "pending", responseCapability: { type: "live" } },
      ],
      turnItems: [
        {
          ...commandItem("asked", "run-1", 1),
          type: "user_input_request",
          requestId: "r-1",
          questions: [{ id: "one", header: "One", question: "One?", options: [], ...question }],
        },
      ],
    } as never,
    1,
  );

it.each([
  ["a question that takes files", {}],
  ["a question that takes none", { allowCustomAnswer: false }],
])("attaches a recording made for the message to the message, under %s", async (_, question) => {
  const supplied: { Name: string; Place?: IFilePlace }[] = [];
  const server = await connect({
    address: THREAD_ID,
    commands: { composerCaret: () => null },
    resources: {
      supplies: {
        "Composer/Files": (
          _ctx: unknown,
          added: ReadonlyArray<{ File: File; Place?: IFilePlace }>,
        ) => {
          supplied.push(
            ...added.map(({ File, Place }) => ({ Name: File.name, ...(Place && { Place }) })),
          );
          return { Picked: [], Error: null, Preparing: 0 };
        },
      },
    },
  });
  await server.runtime.dispatch(takeFiles, server.environment());
  await server.sendConfig(configSnapshot([replayProvider()]));
  await server.sendThread(asking(question));
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <Dictation value={server.environment().Local.Dictation}>
            <ThreadSession value={server.session()}>
              <OpenThread value={server.thread()}>
                <FolderCatalog>
                  <Composer />
                </FolderCatalog>
              </OpenThread>
            </ThreadSession>
          </Dictation>
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  flush();
  const request: IAttachRecording = {
    ThreadId: THREAD_ID,
    File: new File(["wav"], "recording.wav", { type: "audio/wav" }),
    Taken: null,
  };
  window.dispatchEvent(new CustomEvent(ATTACH_RECORDING_EVENT, { detail: request }));
  await request.Taken;
  await settled();
  expect(supplied).toEqual([{ Name: "recording.wav" }]);
});
