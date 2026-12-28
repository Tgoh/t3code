import type { JSX } from "@solidjs/web";
import { onSettled, untrack } from "solid-js";
import { action, type ActionGenerator, type Entity, openResource } from "treflex";
import { createProvider, useDispatch, useEntity, useProvider, useResource } from "treflex-solid";

import Environment from "./Environment";

declare module "treflex" {
  interface ResourceRegistry {
    "TaskTitles/List": { type: "scheduledTasks" };
  }
}

interface ITaskTitles extends Entity<ITaskTitles> {
  EnvironmentId: string;
}

const followTaskTitles = action(function* followTaskTitles(draft: ITaskTitles): ActionGenerator {
  yield* openResource(draft, "TaskTitles/List", {
    type: "scheduledTasks",
    params: { EnvironmentId: draft.EnvironmentId },
  });
});

const TaskTitlesProvider = createProvider<ITaskTitles>("TaskTitles", { component: true });

/** Holds the one list of scheduled tasks a conversation's automation messages name themselves from. */
export function TaskTitles(props: { children: JSX.Element }) {
  const environmentState = useEntity(useProvider(Environment));
  const titles = useProvider(TaskTitlesProvider, () => ({
    EnvironmentId: untrack(environmentState).EnvironmentId,
  }));
  return <TaskTitlesProvider value={titles}>{props.children}</TaskTitlesProvider>;
}

// Follows useScheduledTaskTitle in apps/web/src/components/chat/TimelineUserMessageRow.tsx.
/** The list opens with the first message that needs it. */
export function useTaskTitle(taskId: () => string | undefined): () => string | undefined {
  const titles = useProvider(TaskTitlesProvider);
  const titlesState = useEntity(titles);
  const list = useResource(() => titlesState(), "TaskTitles/List");
  const dispatch = useDispatch();
  onSettled(() => {
    if (untrack(taskId) !== undefined) void dispatch(followTaskTitles, titles);
  });
  return () => {
    const id = taskId();
    return id === undefined
      ? undefined
      : list.value()?.Data?.tasks.find((task) => task.id === id)?.title;
  };
}
