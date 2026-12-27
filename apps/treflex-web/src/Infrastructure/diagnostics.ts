import type {
  OtlpEndpointCheckResult,
  OtlpSignal,
  ResourceTelemetryHistory,
  ResourceTelemetrySnapshot,
  ServerProcessDiagnosticsResult,
  ServerProcessResourceHistoryResult,
  ServerProcessSignal,
  ServerTraceDiagnosticsResult,
} from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

export interface IDiagnosticsRead<T> {
  /** The last answer, kept while the next one loads or after it fails. */
  Data: T | null;
  Error: string | null;
  Pending: boolean;
}

export interface IHistoryWindow {
  EnvironmentId: string;
  WindowMs: number;
  BucketMs: number;
}

interface IRefreshable {
  /** Reads again now. It answers at once; the read shows as `Pending`. */
  refresh(): void;
}

declare module "treflex" {
  interface ResourceTypeRegistry {
    /** The resource monitor's live snapshots. */
    resourceTelemetry: {
      params: { EnvironmentId: string };
      value: IDiagnosticsRead<ResourceTelemetrySnapshot>;
      methods: IRefreshable;
    };
    resourceTelemetryHistory: {
      params: IHistoryWindow;
      value: IDiagnosticsRead<ResourceTelemetryHistory>;
      methods: IRefreshable;
    };
    processDiagnostics: {
      params: { EnvironmentId: string };
      value: IDiagnosticsRead<ServerProcessDiagnosticsResult>;
      methods: IRefreshable;
    };
    processResourceHistory: {
      params: IHistoryWindow;
      value: IDiagnosticsRead<ServerProcessResourceHistoryResult>;
      methods: IRefreshable;
    };
    traceDiagnostics: {
      params: { EnvironmentId: string };
      value: IDiagnosticsRead<ServerTraceDiagnosticsResult>;
      methods: IRefreshable;
    };
  }
}

interface ISignalProcessEffect extends Effect {
  $Type: "signalProcess";
  EnvironmentId: string;
  Pid: number;
  /** The server refuses a pid whose process started at another time, so a reused pid is safe. */
  StartTimeMs: number;
  Signal: ServerProcessSignal;
}

export const signalProcessEffect = defineEffect<
  ISignalProcessEffect,
  { Signaled: boolean; Message: string | null }
>("signalProcess");

interface IRetryMonitorEffect extends Effect {
  $Type: "retryMonitor";
  EnvironmentId: string;
}

export const retryMonitorEffect = defineEffect<IRetryMonitorEffect, void>("retryMonitor");

interface ICheckEndpointEffect extends Effect {
  $Type: "checkEndpoint";
  EnvironmentId: string;
  Signal: OtlpSignal;
  Url: string;
}

/** Has the server send an empty export to the endpoint. */
export const checkEndpointEffect = defineEffect<ICheckEndpointEffect, OtlpEndpointCheckResult>(
  "checkEndpoint",
);
