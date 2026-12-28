import type { IndirectUploadRoute } from "@t3tools/client-runtime/connection";
import type { SessionGrantInput } from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

export type IEnvironmentSession = SessionGrantInput & { readonly sessionId?: string | undefined };

export interface IEnvironmentInfo {
  Authenticated: boolean;
  /** How this environment lets a browser pair, which the unpaired page describes. */
  BootstrapMethods: string[];
  EnvironmentId: string;
  Label: string;
  FileAttachmentLimit: number | null;
  UploadRoute: IndirectUploadRoute | null;
  /** The server's hostname as this client reaches it. */
  Hostname: string;
  Session: IEnvironmentSession;
}

interface IEnvironmentInfoEffect extends Effect {
  $Type: "environmentInfo";
}

export const environmentInfo = defineEffect<IEnvironmentInfoEffect, IEnvironmentInfo>(
  "environmentInfo",
);
