import { defineEffect, type Effect } from "treflex";

/** Whose folder a new one replaces: the project's, for every thread in it, or only the thread's. */
export type IFolderOwner = "project" | "thread";

/** Where a moved thread goes: a project, null for "No project", or another folder. */
export type IMoveDestination = { ProjectId: string | null } | { Folder: string; Of: IFolderOwner };

interface IMoveThreadEffect extends Effect {
  $Type: "moveThread";
  EnvironmentId: string;
  ThreadId: string;
  Destination: IMoveDestination;
}

export const moveThreadEffect = defineEffect<IMoveThreadEffect, void>("moveThread");
