import {
  type AtomCommand,
  type AtomCommandResult,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import { createSourceControlEnvironmentAtoms } from "@t3tools/client-runtime/state/source-control";
import {
  type BeginVcsActionInput,
  createVcsActionManager,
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
export const vcsActions = createVcsActionManager(atomRuntime);

const vcsTarget = (folder: IFolder) => ({
  environmentId: EnvironmentId.make(folder.EnvironmentId),
  cwd: folder.Cwd,
});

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
