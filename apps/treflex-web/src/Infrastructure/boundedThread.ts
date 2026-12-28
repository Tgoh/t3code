import {
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_VERSION_TEXT,
  OrchestrationV2ThreadBoundedSnapshot,
  OrchestrationV2ThreadDetailSnapshot,
} from "@t3tools/contracts";
import { boundedSnapshotProjection } from "@t3tools/shared/orchestrationV2BoundedSnapshot";
import * as Schema from "effect/Schema";

import type { IThreadCopy } from "./threadCopy";
import { wireCodec } from "./wire";

const decode = Schema.decodeUnknownSync(OrchestrationV2ThreadBoundedSnapshot);
const encode = Schema.encodeSync(wireCodec(OrchestrationV2ThreadDetailSnapshot));

const TIMEOUT_MS = 6_000;

export async function boundedThreadOf(response: Response): Promise<IThreadCopy | "missing" | null> {
  if (response.status === 404) {
    const body = (await response.json()) as { _tag?: unknown } | null;
    return body?._tag === "EnvironmentResourceNotFoundError" ? "missing" : null;
  }
  if (!response.ok) {
    await response.body?.cancel();
    return null;
  }
  const {
    turnItemsOmitLocalVisible,
    idTable: _idTable,
    ...snapshot
  } = decode(await response.json());
  const projection = boundedSnapshotProjection({
    projection: snapshot.projection,
    turnItemsOmitLocalVisible,
  });
  return encode({ ...snapshot, projection }) as unknown as IThreadCopy;
}

// Follows the ThreadSnapshotLoader layer in
// packages/client-runtime/src/state/boundedThreadSnapshotHttp.ts, without `deferWork` and
// `deferTurns`, whose folds this client can't open.
/**
 * The latest page of a thread over HTTP, "missing" when the server says it has no such thread,
 * which the socket can't tell from a failure, or null when it couldn't be read. Never rejects.
 */
export async function readBoundedThread(threadId: string): Promise<IThreadCopy | "missing" | null> {
  const query = new URLSearchParams({ compactTurnItems: "1", dedupeBodies: "1", compactIds: "1" });
  try {
    return await boundedThreadOf(
      await fetch(`/api/orchestration/threads/${encodeURIComponent(threadId)}/bounded?${query}`, {
        headers: { [ORCHESTRATION_PROTOCOL_HEADER]: ORCHESTRATION_PROTOCOL_VERSION_TEXT },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }),
    );
  } catch {
    return null;
  }
}
