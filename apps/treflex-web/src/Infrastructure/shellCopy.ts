import { ORCHESTRATION_CACHE_SCHEMA_VERSION } from "@t3tools/client-runtime/platform";
import {
  type ExecutionEnvironmentDescriptor,
  OrchestrationV2ShellSnapshot,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { defineEffect, type Effect, implementation } from "treflex";

import { dropCopy, keepCopy, readCopy } from "./deviceCache";
import { type IWireShellItem, type IWireShellSnapshot, wireCodec } from "./wire";

const ShellIdentity = Schema.Struct({
  ServerVersion: Schema.String,
  DatabaseMigration: Schema.NullOr(Schema.Number),
  OmitIdleSubagents: Schema.Boolean,
  OmitOlderSettled: Schema.Boolean,
});
/** What a server's shell snapshots depend on besides its events. */
export type IShellIdentity = typeof ShellIdentity.Type;

const ShellOrigin = Schema.Struct({ ...ShellIdentity.fields, SnapshotAt: Schema.Number });
/** The server snapshot a shell's rows descend from. */
export type IShellOrigin = typeof ShellOrigin.Type;

/** A stream item; a snapshot of the rows also names its origin, when the server's config did. */
export type IShellItem = IWireShellItem & { Origin?: IShellOrigin };

/** Whether the item replaces every row, rather than adding what the server learned of projects. */
export const isRows = (item: IShellItem): item is Extract<IShellItem, { kind: "snapshot" }> =>
  item.kind === "snapshot" && item.resolvedRepositoryIdentityRoots === undefined;

/** The parts of a server's snapshot the shell holds. */
export type IShellRows = Omit<IWireShellSnapshot, "schemaVersion" | "archivedThreads">;

export interface IShellCopy {
  Origin: IShellOrigin;
  Snapshot: IShellRows;
}

interface IKeepShellEffect extends Effect {
  $Type: "keepShell";
  EnvironmentId: string;
  Copy: IShellCopy;
}

interface IDropShellCopyEffect extends Effect {
  $Type: "dropShellCopy";
  EnvironmentId: string;
}

// Redacted so thread titles and folder names stay out of the record stream.
export const keepShellEffect = defineEffect<IKeepShellEffect, void>("keepShell", { redact: true });
export const dropShellCopyEffect = defineEffect<IDropShellCopyEffect, void>("dropShellCopy");

const VERSION = `1.${ORCHESTRATION_CACHE_SCHEMA_VERSION}`;

export const keepShellImpl = implementation(keepShellEffect, (effect) => {
  // Not awaited: nothing in the tree follows from the save, and packing takes a while.
  void keepCopy("shell", effect.EnvironmentId, {
    Version: VERSION,
    Sequence: effect.Copy.Snapshot.snapshotSequence,
    Text: JSON.stringify(effect.Copy),
  });
});

export const dropShellCopyImpl = implementation(dropShellCopyEffect, (effect) =>
  dropCopy("shell", effect.EnvironmentId),
);

const decode = Schema.decodeUnknownSync(
  Schema.Struct({
    Origin: ShellOrigin,
    Snapshot: wireCodec(
      OrchestrationV2ShellSnapshot.mapFields(
        ({ schemaVersion: _version, archivedThreads: _archived, ...fields }) => fields,
      ),
    ),
  }),
);

/** `value` itself once it matches the wire's schema, which it must before the tree holds it. */
export function checkedShellCopy(value: unknown): IShellCopy {
  decode(value);
  return value as IShellCopy;
}

/** The device's copy of the shell to show until the server answers, or null. */
export const shellCopy = (environmentId: string): Promise<IShellCopy | null> =>
  readCopy("shell", environmentId, VERSION, checkedShellCopy);

// Follows shellIdentity in packages/client-runtime/src/state/environmentShells.ts.
export function shellIdentity(config: {
  readonly environment: Pick<ExecutionEnvironmentDescriptor, "serverVersion" | "databaseMigration">;
  readonly shellThreadFamilies?: boolean | undefined;
  readonly shellOlderSettled?: boolean | undefined;
}): IShellIdentity {
  const omitIdleSubagents = config.shellThreadFamilies === true;
  return {
    ServerVersion: config.environment.serverVersion,
    // Migrations rewrite rows without events, so a replay wouldn't bring what they changed.
    DatabaseMigration: config.environment.databaseMigration ?? null,
    OmitIdleSubagents: omitIdleSubagents,
    OmitOlderSettled: omitIdleSubagents && config.shellOlderSettled === true,
  };
}

const RESUME_MAX_AGE_MS = 12 * 60 * 60 * 1000;

// Follows canResumeFrom in packages/client-runtime/src/state/environmentShells.ts.
/** Whether the server's replay can bring rows from `origin` up to date, or only a new snapshot. */
export function canResumeFrom(
  origin: IShellOrigin,
  identity: IShellIdentity | null,
  now: number,
): boolean {
  if (identity === null) return false;
  const age = now - origin.SnapshotAt;
  return (
    origin.ServerVersion === identity.ServerVersion &&
    origin.DatabaseMigration === identity.DatabaseMigration &&
    origin.OmitIdleSubagents === identity.OmitIdleSubagents &&
    origin.OmitOlderSettled === identity.OmitOlderSettled &&
    age >= 0 &&
    age < RESUME_MAX_AGE_MS
  );
}
