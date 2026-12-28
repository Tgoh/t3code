import type {
  PreviewAdjustInput,
  PreviewOpenInput,
  PreviewSessionSnapshot,
  PreviewViewportSetting,
} from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

import type { IBrowserVisit, IPage } from "../browserHistory";

interface IBrowserTabEffect extends Effect {
  EnvironmentId: string;
  ThreadId: string;
  TabId: string;
}

interface IOpenBrowserTabEffect extends Effect {
  $Type: "openBrowserTab";
  EnvironmentId: string;
  ThreadId: string;
  Tab: Omit<PreviewOpenInput, "threadId" | "runtime" | "reveal">;
}

export type IBrowserChange = Omit<PreviewAdjustInput, "threadId" | "tabId">;

interface IAdjustBrowserTabEffect extends IBrowserTabEffect {
  $Type: "adjustBrowserTab";
  Change: IBrowserChange;
}

interface IResizeBrowserTabEffect extends IBrowserTabEffect {
  $Type: "resizeBrowserTab";
  Viewport: PreviewViewportSetting;
}

interface ICloseBrowserTabEffect extends IBrowserTabEffect {
  $Type: "closeBrowserTab";
}

export const openBrowserTabEffect = defineEffect<IOpenBrowserTabEffect, PreviewSessionSnapshot>(
  "openBrowserTab",
);
export const adjustBrowserTabEffect = defineEffect<IAdjustBrowserTabEffect, PreviewSessionSnapshot>(
  "adjustBrowserTab",
);
export const resizeBrowserTabEffect = defineEffect<IResizeBrowserTabEffect, PreviewSessionSnapshot>(
  "resizeBrowserTab",
);
export const closeBrowserTabEffect = defineEffect<ICloseBrowserTabEffect, void>("closeBrowserTab");

interface IBrowserVisitsEffect extends Effect {
  $Type: "browserVisits";
  ProjectId: string;
}

export type IVisitChange =
  /** `Pages` are those the thread's tabs show, one of which may already be the page visited. */
  | { Kind: "visit"; Url: string; Pages: IPage[] }
  | { Kind: "title"; Page: IPage }
  | { Kind: "forget"; Url: string };

interface IChangeBrowserVisitsEffect extends Effect {
  $Type: "changeBrowserVisits";
  ProjectId: string;
  Change: IVisitChange;
}

/** The pages this device opened in a project's browser tabs, newest first. */
export const browserVisitsEffect = defineEffect<IBrowserVisitsEffect, IBrowserVisit[]>(
  "browserVisits",
  { settles: "sync" },
);

/** Changes the list and answers with what it is now. */
export const changeBrowserVisitsEffect = defineEffect<IChangeBrowserVisitsEffect, IBrowserVisit[]>(
  "changeBrowserVisits",
  { settles: "sync" },
);
