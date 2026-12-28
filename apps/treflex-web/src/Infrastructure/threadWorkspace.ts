import { defineEffect, type Effect } from "treflex";

/** Where a moved thread goes: a project, or null for "No project". */
export type IMoveDestination = { ProjectId: string | null };

interface IMoveThreadEffect extends Effect {
  $Type: "moveThread";
  EnvironmentId: string;
  ThreadId: string;
  Destination: IMoveDestination;
}

export const moveThreadEffect = defineEffect<IMoveThreadEffect, void>("moveThread");
