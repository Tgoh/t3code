// Every workflow file this client loads from apps/web, under stockFiles.ts's rules: import only files
// that reach no React and no `~/` module. Only the Workflows page's chunk may import values from
// here, or they join the first download. Listed in docs/stock-logic.md.

export { default as newWorkflow } from "../../web/src/components/workflows/newWorkflow.js.template?raw";
export { isSaveChord } from "../../web/src/components/workflows/WorkflowDefinitionEditor.logic";
export {
  type WorkflowInboxAsk,
  type WorkflowInboxFilter,
  type WorkflowInboxLinks,
  workflowInboxLinks,
  workflowInboxNext,
  workflowInboxPrimaryLink,
  workflowInboxQueue,
  type WorkflowInboxRow,
  workflowInboxRows,
  workflowInboxRunList,
  workflowInboxRunRows,
  workflowInboxStep,
} from "../../web/src/components/workflows/workflowInbox.logic";
export { latinLetterKey } from "../../web/src/lib/surfaceShortcutKey";
