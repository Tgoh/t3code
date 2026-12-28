import { type IssueState, WS_METHODS } from "@t3tools/contracts";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { ENVIRONMENT_ID, sessionSwap, startResource } from "../testing/sessionSwap";
import { issuesState } from "./issuesImpl";

interface IRead {
  Key: string;
  answer: (state: Partial<IssueState>) => Promise<void>;
  refuse: () => Promise<void>;
}

const reads = vi.hoisted(() => [] as IRead[]);

const turns = async () => {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
};

vi.mock("@t3tools/client-runtime/rpc", async (original) => ({
  ...(await original<object>()),
  request: (Method: string, Input: object) => ({ Method, Input }),
}));
vi.mock("./connection", async () => (await import("../testing/sessionSwap")).connectionMock);
vi.mock("./commandsImpl", () => ({
  inEnvironment: (_: string, { Method, Input }: { Method: string; Input: { key: string } }) => {
    expect(Method).toBe(WS_METHODS.issuesDetail);
    return new Promise((resolve, reject) =>
      reads.push({
        Key: Input.key,
        answer: async (state) => {
          resolve({ state });
          await turns();
        },
        refuse: async () => {
          reject(new Error("Gone"));
          await turns();
        },
      }),
    );
  },
}));

const OPEN = { name: "Open", category: "open" } as const;
const DONE = { name: "Done", category: "closed", closeReason: "completed" } as const;
const DROPPED = { name: "Dropped", category: "closed", closeReason: "not_planned" } as const;

/** Each test names its own repository, because what's read of an issue is kept for the page. */
async function follow(repository: string, count: number) {
  reads.length = 0;
  sessionSwap();
  const References = Array.from({ length: count }, (_, at) => ({
    ProjectId: "p",
    Tracker: "github",
    Host: "github.com",
    Scope: repository,
    Key: String(at + 1),
  }));
  const resource = startResource((context) =>
    issuesState({ EnvironmentId: ENVIRONMENT_ID, References, Summaries: false }, context),
  );
  onTestFinished(() => resource.close());
  await resource.until(() => reads.length > 0);
  const now = () => (resource.values.at(-1) as IssueState | null)?.name ?? null;
  return { keys: () => reads.map((read) => read.Key), now };
}

it("reads four issues at a time, and none past the first open one", async () => {
  const app = await follow("acme/four", 8);
  expect(app.keys()).toEqual(["1", "2", "3", "4"]);
  await reads[0]!.answer(DONE);
  await reads[1]!.refuse();
  expect(app.keys()).toEqual(["1", "2", "3", "4", "5", "6"]);
  expect(app.now()).toBeNull();
  await reads[4]!.answer(OPEN);
  expect(app.now()).toBe("Open");
  await reads[2]!.answer(DONE);
  await reads[3]!.answer(DONE);
  expect(app.keys()).toHaveLength(6);
});

it("says how closed issues ended, putting one that wasn't completed first", async () => {
  const app = await follow("acme/closed", 2);
  await reads[0]!.answer(DONE);
  expect(app.now()).toBeNull();
  await reads[1]!.answer(DROPPED);
  expect(app.now()).toBe("Dropped");
});
