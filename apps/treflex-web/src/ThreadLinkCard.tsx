// Follows apps/web/src/components/ThreadChipHoverCard.tsx.
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";
import { Show } from "solid-js";
import { useEntity, useProvider } from "treflex-solid";

import { ProjectBadge, ProviderIcon } from "./brand";
import Environment from "./Environment";
import { GitBranch } from "./icons";
import { PullRequestLines } from "./PullRequestLines";
import { cardLine, runningInstanceId } from "./ThreadCard";
import { modelDisplay } from "./ThreadSession";
import { MiddleTruncate } from "./ui/MiddleTruncate";

/** What a pointer resting on a link to a thread shows of it. */
export function ThreadLinkCard(props: {
  threadId: string;
  title: string;
  projectId: string | null;
}) {
  const environmentState = useEntity(useProvider(Environment));
  const thread = () => environmentState().Replica.Shell.Threads[props.threadId];
  const project = () =>
    props.projectId === null
      ? undefined
      : environmentState().Replica.Shell.Projects[props.projectId];
  const model = () => {
    const held = thread();
    if (held === undefined) return null;
    const instanceId = runningInstanceId(held);
    const shown = modelDisplay(environmentState().Replica.Providers, {
      ...held.modelSelection,
      instanceId,
    });
    return shown.Driver === undefined
      ? null
      : { ...shown, Badge: environmentState().Replica.InstanceBadges[instanceId] };
  };
  const pullRequests = () => visibleThreadPullRequests(thread()?.pullRequests ?? []);
  return (
    <div class="flex min-w-0 flex-col gap-2 px-1 py-2">
      <div class="truncate leading-tight font-medium">{props.title}</div>
      <Show when={project() ?? thread()}>
        <div class="grid gap-1.5 pl-0.5 text-muted-foreground">
          <Show when={project()}>
            {(held) => (
              <div class={cardLine}>
                <ProjectBadge project={held()} size={12} />
                <span>{held().title}</span>
              </div>
            )}
          </Show>
          <Show when={thread()?.branch}>
            {(branch) => (
              <div class={cardLine}>
                <GitBranch />
                <MiddleTruncate value={branch()} />
              </div>
            )}
          </Show>
          <Show when={model()}>
            {(held) => (
              <div class={cardLine}>
                <ProviderIcon driver={held().Driver} size={12} badge={held().Badge} dot />
                <span>{held().Name}</span>
              </div>
            )}
          </Show>
        </div>
      </Show>
      <Show when={pullRequests().length > 0}>
        <div class="border-t border-border/60 pt-2 pl-0.5 text-muted-foreground">
          <PullRequestLines links={pullRequests()} />
        </div>
      </Show>
    </div>
  );
}
