import type { BackgroundScope } from "@t3tools/contracts";
import {
  type ActionGenerator,
  type OpenGenerator,
  attempt,
  isEnded,
  open,
  openResource,
  handOff,
  startTimer,
  stopTimer,
  transientKind,
  named,
  type ResourceDeliveryOf,
  action,
} from "treflex";

import type { IEnvironment } from "./Environment";
import { type IDeviceActivity, reportActivityEffect } from "./Infrastructure/clientActivity";
import { clockNowEffect } from "./Infrastructure/preferences";
import { followViewing } from "./Shell";
import { saveFiles } from "./FileDrafts";
import { followReconnect } from "./ThreadSession";

declare module "treflex" {
  interface ResourceRegistry {
    "Device/Activity": { type: "deviceActivity" };
    "Activity/Connected": { type: "environmentConnected" };
  }
}

const deviceActivity = transientKind<IDeviceActivity>("Activity/Device", {
  Visible: false,
  Focused: false,
  RecentlyInteracted: false,
});

interface IReports {
  Seq: number;
  /** The newest report started. */
  Latest: { Seq: number; Fingerprint: string } | null;
  InFlight: { Seq: number; Fingerprint: string } | null;
  /** The last report the server took, and when it was sent. */
  Sent: { Fingerprint: string; At: number } | null;
}

const reportsOf = transientKind<IReports>("Activity/Reports", {
  Seq: 0,
  Latest: null,
  InFlight: null,
  Sent: null,
});

/** Shorter than the 120 s lease the report asks for, so a lease never lapses between reports. */
const REPORT_INTERVAL_MS = 75_000;
const RETRY_DELAY_MS = 2_000;
const UNCHANGED_SKIP_MS = 15_000;

/**
 * Follows apps/web/src/lib/backgroundActivityReporter.ts: the server refreshes provider status
 * and git status in the background only for scopes a client holds a live lease on.
 */
export function* followActivity(draft: IEnvironment): ActionGenerator {
  yield* startTimer(Report, draft, { everyMs: REPORT_INTERVAL_MS });
  yield* openResource(draft, "Device/Activity", { type: "deviceActivity", action: Activity });
  yield* openResource(draft, "Activity/Connected", {
    type: "environmentConnected",
    action: Connected,
    params: {
      EnvironmentId: draft.EnvironmentId,
    },
  });
}

function scopes(draft: IEnvironment): BackgroundScope[] {
  const held: BackgroundScope[] = [{ type: "provider-status" }];
  for (const session of Object.values(draft.Local.ThreadSessions)) {
    const cwd = session.Details?.Cwd;
    if (cwd !== undefined) held.push({ type: "vcs-status", cwd });
  }
  return held;
}

export const Retry = action(function* runRetry(draft: IEnvironment): ActionGenerator {
  yield* stopTimer(Retry, draft);
  yield* handOff(reportActivity(draft, { Retry: true }));
});

interface IReportOptions {
  /** The one retry after a failure, which only a visible page sends. */
  Retry?: boolean;
  /** Sends even what was just sent, after a superseded report may have landed last. */
  Reassert?: boolean;
}

// Follows forkEnvironmentReport and scheduleRetry in backgroundActivityReporter.ts.
export const reportActivity = action(function* runReportActivity(
  draft: IEnvironment,
  options: IReportOptions = {},
): OpenGenerator {
  const device = { ...(yield* deviceActivity(draft)) };
  if (options.Retry === true && !device.Visible) return;
  const held = scopes(draft);
  const fingerprint = JSON.stringify([
    device.Visible,
    device.Focused,
    device.RecentlyInteracted,
    held,
  ]);
  const now = yield* clockNowEffect();
  const reports = yield* reportsOf(draft);
  if (options.Reassert !== true) {
    const sent = reports.Sent;
    if (sent?.Fingerprint === fingerprint && now >= sent.At && now - sent.At < UNCHANGED_SKIP_MS)
      return;
    if (reports.InFlight?.Fingerprint === fingerprint) return;
  }
  yield* stopTimer(Retry, draft);
  const seq = reports.Seq + 1;
  reports.Seq = seq;
  reports.Latest = { Seq: seq, Fingerprint: fingerprint };
  reports.InFlight = { Seq: seq, Fingerprint: fingerprint };
  // A failed or superseded report must not hold back a quick restore of the same state.
  reports.Sent = null;
  const [problem, outcome] = yield* attempt(
    open(reportActivityEffect({ EnvironmentId: draft.EnvironmentId, ...device, Scopes: held })),
  );
  const after = yield* reportsOf(draft);
  if (after.InFlight?.Seq === seq) after.InFlight = null;
  if (problem) throw problem;
  if (after.Latest?.Seq !== seq) {
    // Only a report of other state could have overwritten the newer one on the server.
    if (after.Latest !== null && after.Latest.Fingerprint !== fingerprint)
      yield* handOff(reportActivity(draft, { Reassert: true }));
    return;
  }
  if (outcome === "failed") {
    if (options.Retry !== true && device.Visible)
      yield* startTimer(Retry, draft, { everyMs: RETRY_DELAY_MS });
    return;
  }
  if (outcome === "sent") after.Sent = { Fingerprint: fingerprint, At: now };
});

/** Forgets what was sent, so the next report goes out even if nothing changed. */
function* forgetSent(draft: IEnvironment): ActionGenerator {
  const reports = yield* reportsOf(draft);
  reports.Sent = null;
  reports.InFlight = null;
  yield* stopTimer(Retry, draft);
}

export const Report = action(function* Report(draft: IEnvironment) {
  yield* handOff(reportActivity(draft));
});

export const Connected = action(function* Connected(
  draft: IEnvironment,
  message: ResourceDeliveryOf<"Activity/Connected">,
) {
  if (isEnded(message)) return;
  yield* forgetSent(draft);
  yield* handOff(reportActivity(draft));
  yield* handOff(saveFiles(draft));
  const session = draft.Local.ThreadSessions[draft.Local.SelectedThreadId ?? ""];
  if (session !== undefined) yield* handOff(followReconnect(session));
});

export const Activity = action(function* Activity(
  draft: IEnvironment,
  message: ResourceDeliveryOf<"Device/Activity">,
) {
  if (isEnded(message)) return;
  Object.assign(yield* deviceActivity(draft), {
    Visible: message.Visible,
    Focused: message.Focused,
    RecentlyInteracted: message.RecentlyInteracted,
  });
  if (message.Online === true) yield* forgetSent(draft);
  else if (!message.Visible) yield* stopTimer(Retry, draft);
  yield* handOff(followViewing(draft.Replica.Shell, message.Visible && message.Focused));
  yield* handOff(reportActivity(draft));
});

named("Activity", { Report, Retry, Connected });

named("Device", { Activity });
