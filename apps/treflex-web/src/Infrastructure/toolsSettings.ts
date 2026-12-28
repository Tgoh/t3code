import type { AgentMcpServer, McpGatewayServer, McpGatewayServers } from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

import type { IAnswer } from "./serverError";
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

export type IWireAgentServer = Wire<AgentMcpServer>;

interface IListAgentMcpServersEffect extends Effect {
  $Type: "listAgentMcpServers";
  EnvironmentId: string;
}

/** Reads the servers in the agents' own configs. The server leaves written values out. */
export const listAgentMcpServersEffect = defineEffect<
  IListAgentMcpServersEffect,
  readonly IWireAgentServer[]
>("listAgentMcpServers");

interface IStartMcpSignInEffect extends Effect {
  $Type: "startMcpSignIn";
  EnvironmentId: string;
  Server: string;
  ProjectId: string | null;
}

/** Answers with the address of the page to approve on. */
export const startMcpSignInEffect = defineEffect<IStartMcpSignInEffect, IAnswer<string>>(
  "startMcpSignIn",
  { redact: true },
);

interface ICompleteMcpSignInEffect extends Effect {
  $Type: "completeMcpSignIn";
  EnvironmentId: string;
  Server: string;
  ProjectId: string | null;
  /** The address the browser landed on after approving, which holds the sign-in code. */
  CallbackUrl: string;
}

/** Answers with the server's refusal, or null once signed in. */
export const completeMcpSignInEffect = defineEffect<ICompleteMcpSignInEffect, string | null>(
  "completeMcpSignIn",
  { redact: true },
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
