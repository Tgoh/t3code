import type {
  PullRequestDiffStat,
  PullRequestListEntry,
  PullRequestListInput,
  PullRequestListResult,
} from "@t3tools/contracts";
import { fireResource, settled } from "treflex";
import { vi } from "vite-plus/test";

import type {
  IPullRequestListAnswer,
  ISavedPullRequestView,
} from "../Infrastructure/pullRequestList";
import type { IPullRequestReference } from "../Infrastructure/pullRequests";
import type { IPullsPage } from "../PullRequestsPage";
import { loadPulls } from "../pullsLoader";
import { openView } from "../Settings";
import type { PullRequestListPreferences } from "../stockFiles";
import { ACTIVITY, DETAIL, REFERENCE } from "./pullRequest";
import { connect, type IConnectOptions } from "./server";
import { thread } from "./threadFixture";

export const pullEntry = (number: number, more: Partial<PullRequestListEntry> = {}) =>
  ({
    provider: "github",
    host: "github.com",
    projectId: thread().projectId,
    projectTitle: "App",
    repository: "acme/app",
    number,
    title: `Change ${number}`,
    url: `https://github.com/acme/app/pull/${number}`,
    author: { login: "sam", avatarUrl: null },
    state: "open",
    isDraft: false,
    mergeability: "mergeable",
    headBranch: `branch-${number}`,
    baseBranch: "main",
    additions: 1,
    deletions: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 1000 - number)).toISOString(),
    reviewRequests: [],
    labels: [],
    ...more,
  }) as unknown as PullRequestListEntry;

export const pullList = (
  entries: PullRequestListEntry[],
  more: Partial<PullRequestListResult> = {},
) =>
  ({
    entries,
    viewers: { "github.com": "tam" },
    providers: [
      {
        host: "github.com",
        provider: "github",
        searchesOnHost: true,
        capabilities: { actions: ["merge", "ready", "close", "reopen"] },
      },
    ],
    errors: [],
    truncated: false,
    nextCursors: {},
    ...more,
  }) as unknown as PullRequestListResult;

/** The app whose server answers the Pull requests page's reads from `server`. */
export async function pullsApp(options: IConnectOptions = {}) {
  await loadPulls();
  const server = {
    Asked: [] as PullRequestListInput[],
    Rows: [pullEntry(1), pullEntry(2)],
    Authored: [] as PullRequestListEntry[],
    Reviewing: [] as PullRequestListEntry[],
    /** Answers a read of everyone's in place of `Rows`, or refuses it. */
    answer: null as
      | ((
          input: PullRequestListInput,
        ) => PullRequestListResult | string | Promise<PullRequestListResult>)
      | null,
    Stats: [] as PullRequestDiffStat[],
    StatsAsked: [] as number[][],
    Forgotten: 0,
    Preferences: { involvement: "all", state: "open" } as PullRequestListPreferences,
    Views: [] as ISavedPullRequestView[],
    StoresViews: true,
    /** Held until the test lets the typing's delay end. */
    Delays: [] as Array<() => void>,
    Detail: (number: number): object | null => ({ ...DETAIL, number }),
    Stack: null as object | null,
    Acted: [] as { Number: number; Input: object }[],
    /** Answers an action on a pull request, or throws to refuse it. */
    act: (_number: number): object | undefined => undefined,
  };
  const app = await connect({
    ...options,
    commands: {
      delay: () => new Promise<void>((resolve) => server.Delays.push(resolve)),
      pullRequestList: async ({ Input }): Promise<IPullRequestListAnswer> => {
        server.Asked.push(JSON.parse(JSON.stringify(Input)));
        const answer =
          Input.involvement === "authored"
            ? pullList(server.Authored)
            : Input.involvement === "reviewing"
              ? pullList(server.Reviewing)
              : ((await server.answer?.(Input)) ?? pullList(server.Rows));
        return typeof answer === "string"
          ? { Data: null, Error: answer, Settings: false }
          : { Data: JSON.parse(JSON.stringify(answer)), Error: null };
      },
      pullRequestListStats: ({ References }) => {
        server.StatsAsked.push(References.map((held: IPullRequestReference) => held.Number));
        return server.Stats;
      },
      forgetPullRequests: () => {
        server.Forgotten += 1;
      },
      forgetPullRequest: () => {},
      storedListPreferences: () => JSON.parse(JSON.stringify(server.Preferences)),
      storeListPreferences: ({ Preferences }) => {
        server.Preferences = JSON.parse(JSON.stringify(Preferences));
      },
      storedPullRequestViews: () => JSON.parse(JSON.stringify(server.Views)),
      storePullRequestViews: ({ Views }) => {
        if (server.StoresViews) server.Views = JSON.parse(JSON.stringify(Views));
        return server.StoresViews;
      },
      pullRequestDetail: ({ Reference }) => server.Detail(Reference.Number),
      pullRequestStack: () => server.Stack,
      pullRequestActivity: () => ACTIVITY,
      actOnPullRequest: ({ Reference, Input }) => {
        server.Acted.push({
          Number: Reference.Number,
          Input: JSON.parse(JSON.stringify(Input)),
        });
        return server.act(Reference.Number);
      },
      listBranches: () => ({ Refs: [], NextCursor: null, Total: 0 }),
      ...options.commands,
    },
  });
  const page = () => app.environment().Local.PullRequestsPage as IPullsPage;
  return {
    ...app,
    server,
    page,
    pageId: () => page().$Id,
    show: async (Selected: IPullRequestReference | null = null) => {
      await app.runtime.dispatch(openView, app.envId(), { Kind: "pulls", Selected });
      await settled();
    },
    /** Ends the typing's delay. */
    typed: async () => {
      await vi.waitUntil(() => server.Delays.length > 0);
      for (const end of server.Delays.splice(0)) end();
      await settled();
    },
    changed: async (Read: "all" | "checks" = "all") => {
      await fireResource(app.runtime, page(), "PullRequests/Changes", { Read });
      await settled();
    },
  };
}

export const pullReference = (number: number): IPullRequestReference => ({
  ...REFERENCE,
  Number: number,
});
