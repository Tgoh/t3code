import type { JSX } from "@solidjs/web";
import { AuthAdministrativeClientScopes } from "@t3tools/contracts";
import { action, type ActionGenerator, createTestRuntime, type Entity } from "treflex";
import { TreflexProvider } from "treflex-solid";

import Dictation, { getDefaultDictation, type IDictation } from "../Dictation";
import Environment, { type IEnvironment } from "../Environment";
import OpenThread, { type IOpenThread } from "../OpenThread";
import { NO_THEMES } from "../themes";
import ThreadSession, { type IThreadSession } from "../ThreadSession";

interface IFeatureTree extends Entity<IFeatureTree> {
  Environment: IEnvironment;
  Dictation: IDictation;
  Thread: IOpenThread;
  Session: IThreadSession;
}

type IOptions = NonNullable<Parameters<typeof createTestRuntime>[1]>;

/**
 * A runtime holding only the state a component test's views read, and the providers above them.
 * `fields` replace the defaults, a whole field at a time.
 */
export function featureTree(
  fields: {
    Environment?: Record<string, unknown>;
    Thread?: Record<string, unknown>;
    Session?: Record<string, unknown>;
  } = {},
  options: Pick<IOptions, "implementations"> = {},
) {
  const runtime = createTestRuntime<IFeatureTree>(
    {
      $Id: "Tree",
      Environment: {
        $Id: "Tree/Environment",
        EnvironmentId: "env-1",
        Hostname: "host.example",
        Session: { authenticated: true, permissions: [...AuthAdministrativeClientScopes] },
        Replica: {
          $Id: "Tree/Replica",
          Shell: { $Id: "Tree/Shell", Threads: {}, Projects: {} },
          Config: null,
        },
        Local: {
          $Id: "Tree/Local",
          Preferences: { AppearanceMode: "dark" },
          SystemDark: true,
          Themes: NO_THEMES,
          ClientSettings: { wordWrap: false },
          Editor: null,
          SelectedThreadId: null,
          ThreadSessions: {},
        },
        ...fields.Environment,
      },
      Dictation: { $Id: "Tree/Dictation", ...getDefaultDictation() },
      Thread: {
        $Id: "Tree/Thread",
        EnvironmentId: "env-1",
        ThreadId: "thread-1",
        Thread: null,
        Rows: {},
        TurnItems: {},
        Timeline: [],
        RowlessRequestItemIds: [],
        RuntimeRequests: {},
        ItemRequests: {},
        ...fields.Thread,
      },
      Session: {
        $Id: "Tree/Session",
        EnvironmentId: "env-1",
        ThreadId: "thread-1",
        NewThreadProjectId: null,
        Draft: "",
        Attachments: [],
        Contexts: [],
        QueuedEdits: {},
        CommandOutputs: {},
        QuestionAnswers: {},
        QuestionIndex: {},
        QuestionFiles: [],
        QueuedFiles: [],
        Workspace: null,
        ...fields.Session,
      },
    } as never,
    options,
  );
  return {
    runtime,
    Features: (props: { children: JSX.Element }) => (
      <TreflexProvider value={runtime}>
        <Environment value={runtime.state.Environment}>
          <OpenThread value={runtime.state.Thread}>
            <Dictation value={runtime.state.Dictation}>
              <ThreadSession value={runtime.state.Session}>{props.children}</ThreadSession>
            </Dictation>
          </OpenThread>
        </Environment>
      </TreflexProvider>
    ),
  };
}

/** Writes a field of a test's tree, as an action would. */
export const setField = action(function* setField(
  draft: Entity,
  field: string,
  value: unknown,
): ActionGenerator {
  (draft as unknown as Record<string, unknown>)[field] = value;
});
