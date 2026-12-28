// oxlint-disable-next-line t3code/no-rpc-permission-bypass -- this client has no atom command boundary (issues.md, "the command path assumes atoms"); the server authorizes each command
import { RpcPermissionGuard, requestGuarded } from "@t3tools/client-runtime/rpc";
import { ThreadId, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { implementation } from "treflex";

import {
  type IBrowserVisit,
  recentProjects,
  withoutVisit,
  withTitle,
  withVisit,
} from "../browserHistory";
import {
  adjustBrowserTabEffect,
  browserVisitsEffect,
  changeBrowserVisitsEffect,
  closeBrowserTabEffect,
  type IVisitChange,
  openBrowserTabEffect,
  resizeBrowserTabEffect,
} from "./browserEffects";
import { inEnvironment } from "./commandsImpl";

const allowAll = { authorize: () => Effect.void };
const allowed = Effect.provideService(RpcPermissionGuard, allowAll);

const openBrowserTabImpl = implementation(openBrowserTabEffect, (input) =>
  inEnvironment(
    input.EnvironmentId,
    requestGuarded(WS_METHODS.previewOpen, {
      ...input.Tab,
      threadId: ThreadId.make(input.ThreadId),
      runtime: "server",
    }).pipe(allowed),
  ),
);

const adjustBrowserTabImpl = implementation(adjustBrowserTabEffect, (input) =>
  inEnvironment(
    input.EnvironmentId,
    requestGuarded(WS_METHODS.previewAdjust, {
      ...input.Change,
      threadId: ThreadId.make(input.ThreadId),
      tabId: input.TabId,
    }).pipe(allowed),
  ),
);

const resizeBrowserTabImpl = implementation(resizeBrowserTabEffect, (input) =>
  inEnvironment(
    input.EnvironmentId,
    requestGuarded(WS_METHODS.previewResize, {
      threadId: ThreadId.make(input.ThreadId),
      tabId: input.TabId,
      viewport: input.Viewport,
    }).pipe(allowed),
  ),
);

const closeBrowserTabImpl = implementation(closeBrowserTabEffect, async (input) => {
  await inEnvironment(
    input.EnvironmentId,
    requestGuarded(WS_METHODS.previewClose, {
      threadId: ThreadId.make(input.ThreadId),
      tabId: input.TabId,
    }).pipe(allowed),
  );
});

const VISITS_KEY = "treflex-web:browser-history";

function storedVisits(): Record<string, IBrowserVisit[]> {
  try {
    const held = JSON.parse(localStorage.getItem(VISITS_KEY) ?? "{}");
    return typeof held === "object" && held !== null && !Array.isArray(held) ? held : {};
  } catch {
    return {};
  }
}

function changed(visits: IBrowserVisit[], change: IVisitChange): IBrowserVisit[] {
  const host = location.hostname;
  if (change.Kind === "visit") return withVisit(visits, change.Url, Date.now(), host, change.Pages);
  if (change.Kind === "forget") return withoutVisit(visits, change.Url);
  return withTitle(visits, change.Page, host);
}

const browserVisitsImpl = implementation(
  browserVisitsEffect,
  (effect) => storedVisits()[effect.ProjectId] ?? [],
);

const changeBrowserVisitsImpl = implementation(changeBrowserVisitsEffect, (effect) => {
  const held = storedVisits();
  const visits = changed(held[effect.ProjectId] ?? [], effect.Change);
  try {
    localStorage.setItem(
      VISITS_KEY,
      JSON.stringify(recentProjects({ ...held, [effect.ProjectId]: visits })),
    );
  } catch {
    // A full store drops the write; the list holds until the page reloads.
  }
  return visits;
});

export const browserImplementations = [
  openBrowserTabImpl,
  adjustBrowserTabImpl,
  resizeBrowserTabImpl,
  closeBrowserTabImpl,
  browserVisitsImpl,
  changeBrowserVisitsImpl,
];
