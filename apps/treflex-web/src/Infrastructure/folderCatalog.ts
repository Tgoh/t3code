import type { ServerProviderSkill, ServerProviderSlashCommand } from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

/** What a provider offers in one folder, its project's own skills and commands included. */
export interface IFolderCatalog {
  Commands: ServerProviderSlashCommand[];
  Skills: ServerProviderSkill[];
  /** The server is still looking, so more may come. */
  Pending: boolean;
}

interface IScanFolderEffect extends Effect {
  $Type: "scanFolder";
  EnvironmentId: string;
  InstanceId: string;
  Cwd: string;
}

/** Answers null when the server has nothing for the folder. */
export const scanFolderEffect = defineEffect<IScanFolderEffect, IFolderCatalog | null>(
  "scanFolder",
);
