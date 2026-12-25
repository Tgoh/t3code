import type { BackgroundScope } from "@t3tools/contracts";
import {
  type IActionGenerator,
  type IOpenGenerator,
  isEnded,
  open,
  openResource,
  receiver,
  start,
  startTimer,
  stopTimer,
  transient,
} from "treflex";

import type { IEnvironment } from "./Environment";
import { type IDeviceActivity, reportActivityEffect } from "./Infrastructure/clientActivity";
import { clockNowEffect } from "./Infrastructure/preferences";
import { followViewing } from "./Shell";

declare module "treflex" {
  interface IResourceRegistry {
    "Device/Activity": { Type: "deviceActivity" };
    "Activity/Connected": { Type: "environmentConnected" };
  }
  interface ITimerRegistry {
    "Activity/Report": {};
    "Activity/Retry": {};
  }
}

const deviceActivity = (draft: IEnvironment) =>
  transient<IDeviceActivity>(draft, "Activity/Device", {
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

const reportsOf = (draft: IEnvironment) =>
  transient<IReports>(draft, "Activity/Reports", {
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
export function* followActivity(draft: IEnvironment): IActionGenerator {
  yield* startTimer(draft, "Activity/Report", ActivityReceiver, REPORT_INTERVAL_MS);
  yield* openResource(draft, "Device/Activity", ActivityReceiver, { Type: "deviceActivity" });
  yield* openResource(draft, "Activity/Connected", ActivityReceiver, {
    Type: "environmentConnected",
    EnvironmentId: draft.EnvironmentId,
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

interface IReportOptions {
  /** The one retry after a failure, which only a visible page sends. */
  Retry?: boolean;
  /** Sends even what was just sent, after a superseded report may have landed last. */
  Reassert?: boolean;
}

// Follows forkEnvironmentReport and scheduleRetry in backgroundActivityReporter.ts.
export function* reportActivity(draft: IEnvironment, options: IReportOptions = {}): IOpenGenerator {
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
  yield* stopTimer(draft, "Activity/Retry");
  const seq = reports.Seq + 1;
  reports.Seq = seq;
  reports.Latest = { Seq: seq, Fingerprint: fingerprint };
  reports.InFlight = { Seq: seq, Fingerprint: fingerprint };
  // A failed or superseded report must not hold back a quick restore of the same state.
  reports.Sent = null;
  const outcome = yield* open(
    reportActivityEffect({ EnvironmentId: draft.EnvironmentId, ...device, Scopes: held }),
  );
  const after = yield* reportsOf(draft);
  if (after.InFlight?.Seq === seq) after.InFlight = null;
  if (after.Latest?.Seq !== seq) {
    // Only a report of other state could have overwritten the newer one on the server.
    if (after.Latest !== null && after.Latest.Fingerprint !== fingerprint)
      yield* start(reportActivity, draft, { Reassert: true });
    return;
  }
  if (outcome === "failed") {
    if (options.Retry !== true && device.Visible)
      yield* startTimer(draft, "Activity/Retry", ActivityReceiver, RETRY_DELAY_MS);
    return;
  }
  if (outcome === "sent") after.Sent = { Fingerprint: fingerprint, At: now };
}

/** Forgets what was sent, so the next report goes out even if nothing changed. */
function* forgetSent(draft: IEnvironment): IActionGenerator {
  const reports = yield* reportsOf(draft);
  reports.Sent = null;
  reports.InFlight = null;
  yield* stopTimer(draft, "Activity/Retry");
}

export const ActivityReceiver = receiver<IEnvironment>("ActivityReceiver")({
  *"Activity/Report"(draft) {
    yield* start(reportActivity, draft);
  },
  *"Activity/Retry"(draft) {
    yield* stopTimer(draft, "Activity/Retry");
    yield* start(reportActivity, draft, { Retry: true });
  },
  *"Activity/Connected"(draft, message) {
    if (isEnded(message)) return;
    yield* forgetSent(draft);
    yield* start(reportActivity, draft);
  },
  *"Device/Activity"(draft, message) {
    if (isEnded(message)) return;
    Object.assign(yield* deviceActivity(draft), {
      Visible: message.Visible,
      Focused: message.Focused,
      RecentlyInteracted: message.RecentlyInteracted,
    });
    if (message.Online === true) yield* forgetSent(draft);
    else if (!message.Visible) yield* stopTimer(draft, "Activity/Retry");
    yield* start(followViewing, draft.Replica.Shell, message.Visible && message.Focused);
    yield* start(reportActivity, draft);
  },
});
