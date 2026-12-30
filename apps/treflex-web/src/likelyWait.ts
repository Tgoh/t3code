import type { IWireThreadShell } from "./Infrastructure/wire";

type ITask = NonNullable<IWireThreadShell["pendingBackgroundTasks"]>[number];

const STAYS_OPEN =
  /\b(servers?|serv(e|es|ing)|dev|previews?|clients?|proxy|proxies|tunnels?|port|watch(es|ing|er|ers)?)\b/i;

const FINISHES = /\b(tests|checks|suites?|typechecks?|lint)\b/i;

/**
 * Whether a command the agent left running, without saying it waits on it, reads by its name as
 * work that ends by itself rather than a server left open. One with no name doesn't.
 */
export const likelyWait = (task: ITask): boolean => {
  // The server lists a scheduled job as a command too.
  if (task.kind !== "command" || task.taskId.startsWith("claude-session-cron:")) return false;
  const name = task.description?.trim() ?? "";
  return name !== "" && (FINISHES.test(name) || !STAYS_OPEN.test(name));
};
