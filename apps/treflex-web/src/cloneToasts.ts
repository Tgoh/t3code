import { projectCloneProgressSummary } from "@t3tools/client-runtime/contract-labels";
import { projectCloneDisplayName, type ProjectCloneSnapshot } from "@t3tools/contracts";

import { type IToastOptions, stackedThreadToast, type ToastStore } from "./ui/toastStore";

export interface ICloneToastActions {
  cancel: (projectId: string) => void;
  retry: (projectId: string) => void;
  remove: (projectId: string) => void;
  open: (projectId: string) => void;
}

interface ITrackedToast {
  Id: string;
  Key: string;
  Phase: ProjectCloneSnapshot["phase"];
  StartedAt: string;
  Closed?: true;
}

const renderKey = (clone: ProjectCloneSnapshot) =>
  `${clone.phase}:${clone.stage}:${clone.percent ?? ""}:${clone.detail ?? ""}:${clone.stalled === true}:${clone.error ?? ""}`;

/**
 * Follows apps/web/src/components/ProjectCloneToastCoordinator.tsx: each clone shows as one toast
 * that follows its progress, except while its project's new thread shows the banner instead.
 * `silenced` holds the projects whose progress stopped toasting, across remounts.
 */
export function cloneToastTracker(
  manager: ToastStore,
  silenced: Set<string>,
  actions: ICloneToastActions,
) {
  const tracked = new Map<string, ITrackedToast>();
  let live: ReadonlySet<string> = new Set();
  const close = (projectId: string) => {
    const held = tracked.get(projectId);
    if (held === undefined) return;
    manager.close(held.Id);
    tracked.delete(projectId);
  };
  const options = (clone: ProjectCloneSnapshot): IToastOptions => {
    const name = projectCloneDisplayName(clone);
    const projectId = clone.projectId;
    if (clone.phase === "running") {
      return stackedThreadToast({
        type: "loading",
        title: `Cloning ${name}`,
        description: projectCloneProgressSummary(clone),
        timeout: 0,
        actionProps: { children: "Cancel", onClick: () => actions.cancel(projectId) },
        data: { hideCopyButton: true },
      });
    }
    if (clone.phase === "done") {
      return stackedThreadToast({
        type: "success",
        title: `Cloned ${name}`,
        description: clone.destinationPath,
        timeout: 8_000,
        actionProps: {
          children: "Open project",
          onClick: () => {
            silenced.add(projectId);
            close(projectId);
            actions.open(projectId);
          },
        },
        data: { hideCopyButton: true },
      });
    }
    const cancelled = clone.phase === "cancelled";
    return stackedThreadToast({
      type: cancelled ? "info" : "error",
      title: cancelled ? `Cancelled cloning ${name}` : `Failed to clone ${name}`,
      description: cancelled ? clone.destinationPath : (clone.error ?? "The clone failed."),
      timeout: 0,
      actionProps: {
        children: "Retry",
        onClick: () => {
          silenced.delete(projectId);
          actions.retry(projectId);
        },
      },
      data: {
        ...(cancelled && { hideCopyButton: true }),
        secondaryActionProps: {
          children: "Remove project",
          onClick: () => actions.remove(projectId),
        },
      },
    });
  };
  const show = (clone: ProjectCloneSnapshot, key: string, held: ITrackedToast | undefined) => {
    const projectId = clone.projectId;
    const rendered = { Key: key, Phase: clone.phase, StartedAt: clone.startedAt };
    const next = options(clone);
    if (held !== undefined && held.Closed !== true) {
      manager.update(held.Id, next);
      tracked.set(projectId, { Id: held.Id, ...rendered });
      return;
    }
    // A closing toast ignores updates, even before it's removed.
    const id = manager.add({
      ...next,
      onClose: () => {
        const current = tracked.get(projectId);
        if (current?.Id !== id) return;
        if (live.has(projectId)) tracked.set(projectId, { ...current, Closed: true });
        else tracked.delete(projectId);
      },
    });
    tracked.set(projectId, { Id: id, ...rendered });
  };
  return {
    sync(clones: ReadonlyArray<ProjectCloneSnapshot>, viewed: string | null) {
      const seen = new Set<string>();
      live = seen;
      for (const clone of clones) {
        const projectId = clone.projectId;
        seen.add(projectId);
        if (viewed === projectId) {
          silenced.add(projectId);
          close(projectId);
          continue;
        }
        if (silenced.has(projectId) && (clone.phase === "running" || clone.phase === "done")) {
          close(projectId);
          continue;
        }
        const key = renderKey(clone);
        const held = tracked.get(projectId);
        const sameAttempt = held?.StartedAt === clone.startedAt;
        if (sameAttempt && held!.Key === key) continue;
        if (
          sameAttempt &&
          held!.Closed === true &&
          (held!.Phase !== "running" || clone.phase !== "failed")
        ) {
          continue;
        }
        show(clone, key, held);
      }
      for (const [projectId, held] of tracked) {
        if (seen.has(projectId)) continue;
        // A finished clone's toast outlives its snapshot; Open project and its close still need it.
        if (held.Phase === "done" && held.Closed !== true) continue;
        if (held.Phase !== "done") manager.close(held.Id);
        tracked.delete(projectId);
      }
    },
    dispose() {
      for (const held of tracked.values()) manager.close(held.Id);
      tracked.clear();
    },
  };
}
