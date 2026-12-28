import { parseWorkflowRunHref } from "@t3tools/shared/workflowRunLinks";

import { type IWorkflowsView, workflowsView } from "./Infrastructure/address";

// Follows the workflow link of apps/web/src/components/ChatMarkdown.tsx.
/** The page a message's `/workflows?…` link opens, or null for any other link. */
export function workflowLinkView(href: string): IWorkflowsView | null {
  const link = parseWorkflowRunHref(href);
  return link === null ? null : workflowsView({ Run: link.runId, Env: link.environmentId });
}
