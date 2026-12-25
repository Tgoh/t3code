import { projectCloneProgressSummary } from "@t3tools/client-runtime/contract-labels";
import { projectCloneDisplayName, type ProjectCloneSnapshot } from "@t3tools/contracts";
import { useInFlight, useResource } from "treflex-solid";
import { createEffect, createMemo, onCleanup, Show, untrack } from "solid-js";

import { cloneToastTracker } from "./cloneToasts";
import Environment, { cloneControl } from "./Environment";
import { Download } from "./icons";
import { Button } from "./ui/Button";
import { BANNER, BANNER_ACTIONS, BANNER_BODY, BANNER_TITLE } from "./ui/notice";
import { toastManager } from "./ui/toastStore";

// Follows useProjectClone in apps/web/src/state/projectClones.ts.
export function useProjectClone(projectId: () => string | null) {
  const environment = Environment.use();
  const clones = useResource(environment.state, "Project/Clones");
  return createMemo((): ProjectCloneSnapshot | null => {
    const id = projectId();
    if (id === null) return null;
    return clones.value()?.find((clone) => clone.projectId === id) ?? null;
  });
}

/** Projects whose clone toasts stopped once their new thread showed the banner. */
const silenced = new Set<string>();

export function CloneToasts() {
  const environment = Environment.use();
  const clones = useResource(environment.state, "Project/Clones");
  const tracker = cloneToastTracker(toastManager, silenced, {
    cancel: (projectId) => void environment.cloneControl(projectId, "cancel"),
    retry: (projectId) => void environment.cloneControl(projectId, "retry"),
    remove: (projectId) => void environment.projectCommand(projectId, { Kind: "delete" }),
    open: (projectId) => void environment.newThread(projectId),
  });
  createEffect(
    () => ({
      viewed: environment.selectedDraftSession()?.NewThreadProjectId ?? null,
      listed: (clones.value() ?? []).map((clone) => ({ ...clone })),
    }),
    ({ viewed, listed }) => untrack(() => tracker.sync(listed, viewed)),
  );
  onCleanup(() => tracker.dispose());
  return null;
}

// Follows projectCloneSendBlockReason in apps/web/src/components/chat/useProjectCloneBanner.tsx.
export function cloneSendBlock(clone: ProjectCloneSnapshot | null): string | null {
  if (clone === null || clone.phase === "done") return null;
  return clone.phase === "running" ? "Cloning repository" : "Repository not cloned";
}

// Follows useProjectCloneBanner in apps/web/src/components/chat/useProjectCloneBanner.tsx.
export function ProjectCloneBanner(props: { clone: ProjectCloneSnapshot }) {
  const environment = Environment.use();
  const controlling = useInFlight(cloneControl, () => environment.state);
  const name = () => projectCloneDisplayName(props.clone);
  const projectId = () => props.clone.projectId;
  const cancelled = () => props.clone.phase === "cancelled";
  return (
    <div
      class={BANNER}
      data-tone={cancelled() ? "warning" : props.clone.phase === "failed" ? "error" : undefined}
    >
      <Show
        when={props.clone.phase === "running"}
        fallback={
          <>
            <div class={BANNER_TITLE}>
              <Download />
              <strong>
                {cancelled() ? `Cancelled cloning ${name()}` : `Failed to clone ${name()}`}
              </strong>
            </div>
            <pre class={BANNER_BODY}>
              {cancelled() ? "Retry to bring in the repository." : props.clone.error}
            </pre>
            <div class={BANNER_ACTIONS}>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => environment.projectCommand(projectId(), { Kind: "delete" })}
              >
                Remove project
              </Button>
              <Button
                size="xs"
                variant="ghost"
                disabled={controlling()}
                onClick={() => environment.cloneControl(projectId(), "retry")}
              >
                Retry
              </Button>
            </div>
          </>
        }
      >
        <div class={BANNER_TITLE}>
          <Download />
          <strong>Cloning {name()}</strong>
          <Button
            size="xs"
            variant="ghost"
            disabled={controlling()}
            onClick={() => environment.cloneControl(projectId(), "cancel")}
          >
            Cancel
          </Button>
        </div>
        <p class={BANNER_BODY}>{projectCloneProgressSummary(props.clone)}</p>
      </Show>
    </div>
  );
}
