import {
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_VERSION_TEXT,
  OrchestrationV2ThreadHistoryPage,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { defineEffect, type Effect, implementation } from "treflex";

import { serverFailure, serverFetch } from "./serverError";
import { type IWireHistoryPage, wireCodec } from "./wire";

interface IThreadHistoryPageEffect extends Effect {
  $Type: "threadHistoryPage";
  ThreadId: string;
  Cursor: string;
  ThroughEntryId: string | null;
}

const decodePage = Schema.decodeUnknownSync(OrchestrationV2ThreadHistoryPage);
const encodePage = Schema.encodeSync(wireCodec(OrchestrationV2ThreadHistoryPage));

const declared = defineEffect<IThreadHistoryPageEffect, IWireHistoryPage>("threadHistoryPage");

/** `throughEntryId` asks for a page that reaches back to that entry, as far as one page can. */
export const threadHistoryPage = (
  threadId: string,
  cursor: string,
  throughEntryId: string | null = null,
) => declared({ ThreadId: threadId, Cursor: cursor, ThroughEntryId: throughEntryId });

export const threadHistoryPageImpl = implementation(declared, async (effect, action) => {
  const query = new URLSearchParams({ cursor: effect.Cursor });
  if (effect.ThroughEntryId !== null) query.set("throughEntryId", effect.ThroughEntryId);
  const response = await serverFetch(
    `/api/orchestration/threads/${encodeURIComponent(effect.ThreadId)}/history?${query}`,
    {
      headers: { [ORCHESTRATION_PROTOCOL_HEADER]: ORCHESTRATION_PROTOCOL_VERSION_TEXT },
      signal: action?.signal ?? null,
    },
  );
  if (!response.ok) throw serverFailure(`History request failed with HTTP ${response.status}.`);
  return encodePage(decodePage(await response.json())) as unknown as IWireHistoryPage;
});
