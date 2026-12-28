import {
  type ActionGenerator,
  type Entity,
  type ReceiverId,
  type Runtime,
  type Seed,
  type SerializedThrow,
  receiver,
  handOff,
  action,
} from "treflex";
import { createProvider } from "treflex-solid";

import { type IEnvironment, followLive, init, newEnvironment } from "./Environment";
import { environmentInfo } from "./Infrastructure/environmentInfo";
import { keepOnlyCopiesOfEffect } from "./Infrastructure/threadCopy";
import { toast } from "./Infrastructure/toasts";
import { loadPages } from "./Settings";
import { restoreFiles } from "./ThreadSession";
import { dropSaves } from "./WorkflowsPage";

export interface IRoot extends Entity<IRoot> {
  readonly $Receiver?: ReceiverId<IRoot>;
  Phase: "loading" | "unpaired" | "connected";
  Label: string;
  BootstrapMethods: string[];
  Environments: IEnvironment[];
}

export function getDefaultRoot(id: string): Seed<IRoot> {
  return {
    $Id: id,
    $Receiver: RootReceiver.id,
    Phase: "loading",
    Label: "",
    BootstrapMethods: [],
    Environments: [],
  };
}

/** Also runs again once the unpaired page has paired, since the session is then authenticated. */
export const load = action(function* load(draft: IRoot): ActionGenerator {
  if (draft.Phase === "connected") return;
  const info = yield* environmentInfo();
  draft.Label = info.Label;
  draft.BootstrapMethods = info.BootstrapMethods;
  yield* keepOnlyCopiesOfEffect({ EnvironmentId: info.Authenticated ? info.EnvironmentId : null });
  if (!info.Authenticated) {
    draft.Phase = "unpaired";
    return;
  }
  const environment = yield* newEnvironment(
    info.EnvironmentId,
    info.Label,
    info.FileAttachmentLimit,
    info.UploadRoute,
    info.Hostname,
    info.Session,
  );
  draft.Phase = "connected";
  draft.Environments.push(environment);
  yield* handOff(init(environment.$Id));
});

const describe = (thrown: SerializedThrow): string =>
  thrown.$Thrown === "value" ? JSON.stringify(thrown.$Value ?? null) : thrown.message;

export const RootReceiver = receiver("RootReceiver", {
  *"Action/Error"(draft: IRoot, failure, { publisher }) {
    // Quiet for the root's own load, and for work whose thread or panel has already gone.
    if (publisher.id === draft.$Id || failure.gone !== undefined) return;
    yield* toast({
      Kind: "error",
      Title: "That didn't work",
      Description: describe(failure.error),
    });
  },
});

export default createProvider<IRoot>("Root");

/**
 * The `repair` a restore passes: each draft's files reopen holding only what its draft kept, the
 * open page reads again, since the restore drops a read in flight, and a stream held for work the
 * restore dropped closes.
 */
export function repairRestore(runtime: Runtime<IRoot>) {
  return Promise.all(
    runtime.state.Environments.flatMap((environment) => [
      ...Object.values(environment.Local.ThreadSessions).map((session) =>
        runtime.dispatch(restoreFiles, session.$Id),
      ),
      runtime.dispatch(followLive, environment.$Id),
      runtime.dispatch(dropSaves, environment.$Id),
      runtime.dispatch(loadPages, environment.$Id),
    ]),
  );
}
