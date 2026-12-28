import type { McpGatewayServer, McpGatewayServers } from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

import type { Wire } from "./wire";

export type IWireGatewayServer = Wire<McpGatewayServer>;
export type IWireGatewayServers = Wire<McpGatewayServers>;

interface IListMcpServersEffect extends Effect {
  $Type: "listMcpServers";
  EnvironmentId: string;
  /** Null lists the environment's servers, and a project only its own. */
  ProjectId: string | null;
}

/** Asks each server whether it answers and whether T3 is signed in to it. */
export const listMcpServersEffect = defineEffect<IListMcpServersEffect, IWireGatewayServers>(
  "listMcpServers",
);

interface ISignOutMcpServerEffect extends Effect {
  $Type: "signOutMcpServer";
  EnvironmentId: string;
  Server: string;
  ProjectId: string | null;
  /** The server is about to be removed, so a sign-in another config shares is kept. */
  Removing: boolean;
}

export const signOutMcpServerEffect = defineEffect<ISignOutMcpServerEffect, void>(
  "signOutMcpServer",
);
