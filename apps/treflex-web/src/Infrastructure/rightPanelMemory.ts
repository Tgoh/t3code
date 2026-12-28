import { defineEffect, type Effect, implementation } from "treflex";

import type { IBrowserPage } from "../Browser";
import type { IDiffPanel } from "../Diff";
import type { IFilePanel } from "../FilePanel";
import type { IIssuePanel } from "../Issue";
import type { IPullRequestPanel } from "../PullRequest";
import type { IDeviceTarget } from "../RightPanel";
import type { ITerminalLayout } from "../terminalLayout";
import type { ITerminalLaunch } from "./terminalMemory";

export type IRememberedSurface =
  | ({ Kind: "diff" } & Pick<
      IDiffPanel,
      | "ThreadId"
      | "ToolCallId"
      | "Scope"
      | "TurnCount"
      | "Latest"
      | "File"
      | "Repository"
      | "GitRepository"
      | "Commit"
      | "ComparesWith"
    >)
  | ({ Kind: "file"; Trail?: string; Preview?: boolean } & Pick<
      IFilePanel,
      "Source" | "RevealLine"
    >)
  | { Kind: "files"; Cwd: string; Trail: string | null }
  | ({ Kind: "pullRequest" } & Pick<IPullRequestPanel, "Reference" | "Url" | "FromList" | "Tab">)
  | { Kind: "pullRequests" }
  | ({ Kind: "issue" } & Pick<IIssuePanel, "Reference" | "Url" | "DisplayKey">)
  | {
      Kind: "terminal";
      Id: string;
      Layout: ITerminalLayout;
      Launches: Record<string, ITerminalLaunch>;
    }
  | { Kind: "subagents" }
  | { Kind: "thread"; ThreadId: string }
  | { Kind: "browser"; TabId: string }
  | { Kind: "device"; Target: IDeviceTarget | null; Title: string | null };

/**
 * A tab that can come back once closed. A terminal's can't, since closing it ends its shells, and a
 * browser's opens its page in a new one.
 */
export type IReopenableSurface =
  | Exclude<IRememberedSurface, { Kind: "terminal" | "browser" }>
  | { Kind: "browser"; TabId: string; Page: IBrowserPage };

/** A thread's right panel as this device left it, without what its tabs had loaded. */
export interface IRememberedPanel {
  Open: boolean;
  Maximized: boolean;
  Width: number | null;
  FrontId: string | null;
  Surfaces: IRememberedSurface[];
  Explorer?: boolean;
  Offered?: IOfferedPanels;
  ClosedDevices?: string[];
}

/** What the panel last offered to open for by itself, by kind of tab. */
export interface IOfferedPanels {
  /** The run whose changes were offered. */
  Diff?: string;
  /** Every subagent offered, comma-joined. */
  Subagents?: string;
  PullRequests?: string;
}

interface IRememberedPanelEffect extends Effect {
  $Type: "rememberedPanel";
  ThreadId: string;
}

interface IRememberPanelEffect extends Effect {
  $Type: "rememberPanel";
  ThreadId: string;
  Panel: IRememberedPanel | null;
}

const PREFIX = "treflex-web:right-panel:";

export const rememberedPanelEffect = defineEffect<IRememberedPanelEffect, IRememberedPanel | null>(
  "rememberedPanel",
  { settles: "sync" },
);

export const rememberPanelEffect = defineEffect<IRememberPanelEffect, void>("rememberPanel");

export const rememberedPanelImpl = implementation(rememberedPanelEffect, (effect) => {
  try {
    const held = JSON.parse(localStorage.getItem(PREFIX + effect.ThreadId) ?? "null");
    return Array.isArray(held?.Surfaces) ? (held as IRememberedPanel) : null;
  } catch {
    return null;
  }
});

export const rememberPanelImpl = implementation(rememberPanelEffect, (effect) => {
  try {
    if (effect.Panel === null) localStorage.removeItem(PREFIX + effect.ThreadId);
    else localStorage.setItem(PREFIX + effect.ThreadId, JSON.stringify(effect.Panel));
  } catch {
    // A full store drops the write; the tabs hold until the page reloads.
  }
});
