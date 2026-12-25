import type { ProjectCloneSnapshot } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { cloneToastTracker } from "./cloneToasts";
import { ToastStore } from "./ui/toastStore";

const clone = (fields: Partial<ProjectCloneSnapshot> = {}) =>
  ({
    projectId: "project-1",
    remoteUrl: "https://example.com/repo.git",
    destinationPath: "G:/Sorted/Test/repo",
    repository: null,
    phase: "running",
    stage: "receiving",
    percent: 10,
    detail: null,
    error: null,
    startedAt: "2026-12-26T00:00:00.000Z",
    endedAt: null,
    sequence: 1,
    ...fields,
  }) as ProjectCloneSnapshot;

function setup() {
  const store = new ToastStore();
  const calls: string[] = [];
  const tracker = cloneToastTracker(store, new Set(), {
    cancel: (id) => calls.push(`cancel ${id}`),
    retry: (id) => calls.push(`retry ${id}`),
    remove: (id) => calls.push(`remove ${id}`),
    open: (id) => calls.push(`open ${id}`),
  });
  const shown = () =>
    store.toasts.filter((toast) => toast.transitionStatus !== "ending").map((toast) => toast.title);
  const press = (label: string) => {
    const toast = store.toasts.find(
      (held) => held.transitionStatus !== "ending" && held.actionProps?.children === label,
    );
    (toast!.actionProps!.onClick as () => void)();
  };
  return { store, calls, tracker, shown, press };
}

describe("clone toasts", () => {
  it("keeps a toast the user closed closed until a running attempt fails", () => {
    const { store, tracker, shown } = setup();
    tracker.sync([clone()], null);
    store.close(store.toasts[0]!.id);
    tracker.sync([clone({ percent: 50 })], null);
    expect(shown()).toEqual([]);
    tracker.sync([clone({ phase: "failed", error: "boom" })], null);
    expect(shown()).toEqual(["Failed to clone repo"]);
  });

  it("a new attempt shows again after the user closed the last one", () => {
    const { store, tracker, shown } = setup();
    tracker.sync([clone({ phase: "cancelled" })], null);
    store.close(store.toasts[0]!.id);
    tracker.sync([clone({ phase: "cancelled" })], null);
    expect(shown()).toEqual([]);
    tracker.sync([clone({ startedAt: "2026-12-26T00:05:00.000Z" })], null);
    expect(shown()).toEqual(["Cloning repo"]);
  });

  it("Retry unsilences a project its new thread had silenced", () => {
    const { tracker, shown, press, calls } = setup();
    tracker.sync([clone()], "project-1");
    tracker.sync([clone({ phase: "failed", error: "boom" })], null);
    expect(shown()).toEqual(["Failed to clone repo"]);
    press("Retry");
    expect(calls).toEqual(["retry project-1"]);
    tracker.sync([clone({ startedAt: "2026-12-26T00:05:00.000Z" })], null);
    expect(shown()).toEqual(["Cloning repo"]);
  });

  it("a done toast outlives its snapshot, and Open project closes it and silences the project", () => {
    const { tracker, shown, press, calls } = setup();
    tracker.sync([clone({ phase: "done" })], null);
    tracker.sync([], null);
    expect(shown()).toEqual(["Cloned repo"]);
    press("Open project");
    expect(shown()).toEqual([]);
    expect(calls).toEqual(["open project-1"]);
    tracker.sync([clone({ phase: "done", sequence: 2 })], null);
    expect(shown()).toEqual([]);
  });
});
