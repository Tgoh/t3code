import {
  type ComposerThreadCandidate,
  matchComposerProjectItems,
  matchComposerThreadItems,
} from "@t3tools/client-runtime/composerThreadItems";
import { appThreadOpens } from "@t3tools/client-runtime/state/thread-search";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import { formatThreadLink } from "@t3tools/shared/threadLinks";

import type { IMenuItem } from "./composerMenu";
import type { IWireProject, IWireThreadShell } from "./Infrastructure/wire";
import { searchShell } from "./threadSearch";

/**
 * The threads and projects the `@` menu lists ahead of files. A bare `@` lists neither. Follows the
 * thread and project items in apps/web/src/components/chat/useComposerMenuItems.ts, but a pick
 * inserts a plain thread link where stock's inserts a reference to a context record.
 */
export function mentionItems(input: {
  threads: readonly IWireThreadShell[];
  projects: readonly IWireProject[];
  environmentId: string;
  /** The composer's own thread, which isn't offered. */
  threadId: string;
  query: string;
  now: number;
}): IMenuItem[] {
  if (input.query.trim() === "") return [];
  const environmentId = input.environmentId as EnvironmentId;
  const threads = matchComposerThreadItems({
    shells: input.threads.map(
      (thread) => searchShell(thread, environmentId) as ComposerThreadCandidate,
    ),
    environmentId,
    linkedEnvironments: new Map(),
    excludeThreadId: input.threadId as ThreadId,
    query: input.query,
    now: input.now,
    threadOpens: appThreadOpens,
  });
  const projects = matchComposerProjectItems({
    projects: input.projects.map((project) => ({ ...project, environmentId }) as never),
    environmentId,
    query: input.query,
  });
  return [
    ...threads.map((item): IMenuItem => ({
      Id: item.id,
      Kind: "thread",
      Label: item.label,
      Description: item.description,
      Insert: `${formatThreadLink(item.thread, item.label)} `,
    })),
    ...projects.map((item): IMenuItem => ({
      Id: item.id,
      Kind: "directory",
      Label: item.label,
      Description: item.description,
      Insert: `${serializeComposerFileLink(item.path)} `,
    })),
  ];
}
