// Follows createKeybindingsUpdateToastController in apps/web/src/components/KeybindingsUpdateToast.logic.ts.
const COOLDOWN_MS = 2_000;

export interface IConfigIssue {
  kind: string;
  message: string;
}

/**
 * Takes the issues of each `keybindingsUpdated` event and config snapshot, and returns the
 * message to warn with, or null. A save and the server's file watcher each publish the same
 * snapshot, so the same outcome inside the cooldown is one change seen twice. Every reconnect
 * sends a snapshot, so a snapshot warns only about a problem not already warned about.
 */
export function keybindingsWarnings(now: () => number) {
  let last: { Key: string; At: number } | null = null;
  let lastInvalid: string | null = null;
  return (issues: readonly IConfigIssue[], source: "update" | "snapshot" = "update") => {
    const issue = issues.find((entry) => entry.kind.startsWith("keybindings."));
    const key = issue ? `invalid:${issue.message}` : "success";
    const warned = key === lastInvalid;
    lastInvalid = issue ? key : null;
    if (source === "snapshot" && (issue === undefined || warned)) return null;
    const at = now();
    if (last !== null && last.Key === key && at - last.At < COOLDOWN_MS) return null;
    last = { Key: key, At: at };
    return issue?.message ?? null;
  };
}
