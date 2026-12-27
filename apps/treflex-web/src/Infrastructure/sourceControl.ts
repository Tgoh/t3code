import { createFilesystemEnvironmentAtoms } from "@t3tools/client-runtime/state/filesystem";
import { createGitEnvironmentAtoms } from "@t3tools/client-runtime/state/git";
import {
  type AtomCommand,
  type AtomCommandResult,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import { createSourceControlEnvironmentAtoms } from "@t3tools/client-runtime/state/source-control";
import {
  type BeginVcsActionInput,
  createVcsActionManager,
  createVcsEnvironmentAtoms,
  createVcsStatusRevalidationAtomFamily,
  type VcsActionState,
} from "@t3tools/client-runtime/state/vcs";
import { EnvironmentId } from "@t3tools/contracts";
import * as Layer from "effect/Layer";
import { Atom, AtomRegistry } from "effect/reactivity";

import { connectionRuntime } from "./connection";
import { thrownOf } from "./serverError";

export interface IFolder {
  EnvironmentId: string;
  Cwd: string;
}

// Reuses the connection runtime's services, so no second connection is built.
export const atomRuntime = Atom.runtime(Layer.effectContext(connectionRuntime.contextEffect));
const registry = AtomRegistry.make();

export const sourceControl = createSourceControlEnvironmentAtoms(atomRuntime);
export const filesystem = createFilesystemEnvironmentAtoms(atomRuntime);
export const vcsActions = createVcsActionManager(atomRuntime);

// The query atoms keep results in EnvironmentCacheStore, which this client doesn't provide; the
// command used here never reads it.
export const git = createGitEnvironmentAtoms(
  atomRuntime as Parameters<typeof createGitEnvironmentAtoms<never, never>>[0],
);

// Only the status-stream atoms read VcsStatuses, which client-runtime doesn't export; the
// commands used here never do, so the runtime doesn't provide it.
export const vcs = createVcsEnvironmentAtoms(
  atomRuntime as Parameters<typeof createVcsEnvironmentAtoms<never, never>>[0],
);

const vcsTarget = (folder: IFolder) => ({
  environmentId: EnvironmentId.make(folder.EnvironmentId),
  cwd: folder.Cwd,
});

// Follows subscribeDocumentReturn in apps/web/src/lib/documentActivity.ts.
export function onReturn(wake: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  const shown = () => {
    if (document.visibilityState === "visible") wake();
  };
  window.addEventListener("focus", wake);
  document.addEventListener("visibilitychange", shown);
  return () => {
    window.removeEventListener("focus", wake);
    document.removeEventListener("visibilitychange", shown);
  };
}

// Follows vcsStatusRevalidation in apps/web/src/state/vcs.ts.
const revalidation = createVcsStatusRevalidationAtomFamily({
  refreshStatus: vcs.refreshStatus,
  makeInput: (cwd) => ({ cwd, omitResult: true }),
  subscribeWake: onReturn,
  wakeDebounceMs: 250,
});

/** Asks the server for fresh status whenever the person comes back to the window. */
export const refreshStatusOnReturn = (folder: IFolder): (() => void) =>
  registry.mount(revalidation(vcsTarget(folder)));

export const settleCommand = <W, A, E>(
  command: AtomCommand<W, A, E>,
  input: W,
): Promise<AtomCommandResult<A, E>> =>
  runAtomCommand(registry, command, input, { reportFailure: false });

function valueOf<A, E>(result: AtomCommandResult<A, E>): A {
  if (result._tag === "Failure") throw thrownOf(result.cause);
  return result.value;
}

export async function runCommand<W, A, E>(command: AtomCommand<W, A, E>, input: W): Promise<A> {
  return valueOf(await settleCommand(command, input));
}

/** Runs a command as the folder's git work, which every thread on the folder shows. */
export async function runTracked<W, A, E>(
  folder: IFolder,
  work: BeginVcsActionInput,
  command: AtomCommand<W, A, E>,
  input: W,
): Promise<A> {
  return valueOf(
    await vcsActions.track(registry, vcsTarget(folder), work, () => settleCommand(command, input)),
  );
}

export const stackedAction = (folder: IFolder) => vcsActions.runStackedAction(vcsTarget(folder));

export const followVcsAction = (folder: IFolder, heard: (state: VcsActionState) => void) =>
  registry.subscribe(vcsActions.stateAtom(vcsTarget(folder)), heard, { immediate: true });

const cancelled = new Set<string>();

export function cancelVcsAction(folder: IFolder): void {
  const { actionId, cancel } = registry.get(vcsActions.stateAtom(vcsTarget(folder)));
  if (cancel === undefined || actionId === null) return;
  cancelled.add(actionId);
  cancel();
}

/** Tells the person's own cancel from a dropped connection, which interrupts an action the same way. */
export const takeCancelled = (actionId: string): boolean => cancelled.delete(actionId);
