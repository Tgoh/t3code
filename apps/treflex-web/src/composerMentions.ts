import {
  formatComposerModelMention,
  modelNameWithoutSubProvider,
  rankComposerModelMentions,
} from "@t3tools/client-runtime/composer-model-mentions";
import {
  type ComposerThreadCandidate,
  matchComposerProjectItems,
  matchComposerThreadItems,
} from "@t3tools/client-runtime/composerThreadItems";
import { leadingBoundary } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import { isProviderSnapshotPickerReady } from "@t3tools/client-runtime/state/provider-instance-display";
import { appThreadOpens } from "@t3tools/client-runtime/state/thread-search";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import { formatThreadLink } from "@t3tools/shared/threadLinks";

import type { IMenuItem } from "./composerMenu";
import type { IProviderOption } from "./Infrastructure/commandEffects";
import type { IWireServerConfig } from "./Infrastructure/settings";
import type { IWireProject, IWireThreadShell } from "./Infrastructure/wire";
import { instanceEntries } from "./modelOptions";
import type { IDraggedThread } from "./threadDrag";
import { searchShell } from "./threadSearch";

// Follows matchComposerModelItems in apps/web/src/components/chat/composerModelMentions.ts.
function modelItems(
  providers: IWireServerConfig["providers"],
  offered: readonly IProviderOption[],
  query: string,
): IMenuItem[] {
  const candidates = instanceEntries(providers).flatMap((entry) => {
    const provider = providers.find((held) => held.instanceId === entry.instanceId)!;
    if (!isProviderSnapshotPickerReady(provider as never)) return [];
    return (offered.find((held) => held.InstanceId === entry.instanceId)?.Models ?? [])
      .filter((model) => model.IsLegacy !== true)
      .map((model) => ({ entry, model }));
  });
  return rankComposerModelMentions(candidates, query, ({ entry, model }) => ({
    name: model.Name,
    slug: model.Slug,
    ...(model.ShortName ? { shortName: model.ShortName } : {}),
    ...(model.SubProvider ? { subProvider: model.SubProvider } : {}),
    driverKind: entry.driverKind,
    providerDisplayName: entry.displayName,
  })).map(({ entry, model }) => ({
    Id: `model:${entry.instanceId}:${model.Slug}`,
    Kind: "model",
    Label: modelNameWithoutSubProvider(model.Name, model.SubProvider),
    Description: model.SubProvider ?? entry.displayName,
    Insert: `${formatComposerModelMention(entry.instanceId, model.Slug)} `,
    Driver: entry.driverKind,
  }));
}

/** What threads dropped on a message add to the end of its text: the links the `@` menu inserts. */
export function droppedThreadsText(
  environmentId: string,
  text: string,
  threads: readonly IDraggedThread[],
): string {
  const links = threads.map((thread) =>
    formatThreadLink(
      { environmentId: environmentId as EnvironmentId, threadId: thread.Id as ThreadId },
      thread.Title,
    ),
  );
  return `${leadingBoundary(text, text.length)}${links.join(" ")} `;
}

/** The environment's threads as `mentionItems` searches them. */
export const mentionThreads = (threads: readonly IWireThreadShell[], environmentId: string) =>
  threads.map((thread) => searchShell(thread, environmentId) as ComposerThreadCandidate);

/**
 * The threads, models and projects the `@` menu lists ahead of files. A bare `@` lists none. Follows
 * their items in apps/web/src/components/chat/useComposerMenuItems.ts, but a pick inserts a plain
 * thread link where stock's inserts a reference to a context record.
 */
export function mentionItems(input: {
  threads: readonly ComposerThreadCandidate[];
  projects: readonly IWireProject[];
  providers: IWireServerConfig["providers"];
  /** The models the picker shows, by provider. */
  offered: readonly IProviderOption[];
  environmentId: string;
  /** The composer's own thread, which isn't offered. */
  threadId: string;
  query: string;
  now: number;
}): IMenuItem[] {
  if (input.query.trim() === "") return [];
  const environmentId = input.environmentId as EnvironmentId;
  const threads = matchComposerThreadItems({
    shells: input.threads,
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
    ...modelItems(input.providers, input.offered, input.query),
    ...projects.map((item): IMenuItem => ({
      Id: item.id,
      Kind: "directory",
      Label: item.label,
      Description: item.description,
      Insert: `${serializeComposerFileLink(item.path)} `,
    })),
  ];
}
