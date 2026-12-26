import Environment from "./Environment";
import OpenThread from "./OpenThread";
import { useEntity, useProvider } from "treflex-solid";

export function useWorkspaceRoot(): () => string | undefined {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  return () => {
    const held = threadState().Thread;
    if (held === null) return undefined;
    return (
      held.worktreePath ??
      environmentState().Replica.Shell.Projects[held.projectId]?.workspaceRoot ??
      undefined
    );
  };
}
