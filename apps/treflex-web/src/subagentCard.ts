import { serviceTierSpeed } from "@t3tools/client-runtime/model-traits";
import { resolveSubagentMetadata } from "@t3tools/client-runtime/state/subagent-display";
import { formatSelectedEffort } from "@t3tools/client-runtime/state/thread-execution";
import type { ModelSelection, ServerProvider } from "@t3tools/contracts";
import { resolveSelectableModel } from "@t3tools/shared/model";

import type { IWireModelSelection } from "./Infrastructure/commandEffects";
import type { IWireProject, IWireProjection, IWireThreadShell } from "./Infrastructure/wire";

export type ISubagentSpeed = "fast" | "ultrafast";

export interface ISubagentCardInput {
  /** The server's own provider list, or empty for a task that runs on a linked environment. */
  providers: readonly unknown[];
  instanceId: string;
  /** The model the task reported. */
  model: string | null;
  /** The model and options it was started with. */
  selection: IWireModelSelection | undefined;
  parent: Pick<IWireProjection["thread"], "projectId" | "worktreePath"> | undefined;
  child: IWireThreadShell | undefined;
  projects: Readonly<Record<string, IWireProject>>;
}

export interface ISubagentCard {
  Driver: string | undefined;
  Model: string;
  Effort: string | null;
  Speed: ISubagentSpeed | null;
  /** The project and branch or folder, each only where it differs from the parent thread's. */
  Workspace: { Label: string; Value: string; Branch: boolean }[];
}

function selectedSpeed(
  selection: ModelSelection | undefined,
  provider: ServerProvider | undefined,
  slug: string | null,
): ISubagentSpeed | null {
  const model = provider?.models.find((held) => held.slug === slug);
  for (const descriptor of model?.capabilities?.optionDescriptors ?? []) {
    const value = selection?.options?.find((option) => option.id === descriptor.id)?.value;
    if (descriptor.id === "fastMode" && descriptor.type === "boolean" && value === true)
      return "fast";
    if (descriptor.id !== "serviceTier" || descriptor.type !== "select") continue;
    const speed = serviceTierSpeed(descriptor.options.find((option) => option.id === value));
    if (speed !== null) return speed;
  }
  return null;
}

// Follows SubagentTooltipContent in apps/web/src/components/chat/SubagentTooltipContent.tsx.
export function subagentCard(input: ISubagentCardInput): ISubagentCard {
  // The wire form differs from stock's only in its times, which none of these helpers read.
  const provider = (input.providers as readonly ServerProvider[]).find(
    (held) => held.instanceId === input.instanceId,
  );
  const selection = input.selection as ModelSelection | undefined;
  const child = input.child;
  const childProject = child === undefined ? undefined : input.projects[child.projectId];
  const parentProject =
    input.parent === undefined ? undefined : input.projects[input.parent.projectId];
  const { modelLabel, modelSlug, workspace } = resolveSubagentMetadata({
    model: input.model,
    modelSelection: selection,
    provider,
    parentThread: input.parent as never,
    childThread: child as never,
    parentProject,
    childProject: childProject as never,
  });
  const selectedModel =
    provider === undefined
      ? selection?.model.trim()
      : (resolveSelectableModel(provider.driver, selection?.model, provider.models) ??
        selection?.model.trim());
  // Options belong to the model they were chosen for, not one the task moved to.
  const matching =
    selectedModel === modelSlug && selection?.instanceId === input.instanceId
      ? selection
      : undefined;
  const otherProject = childProject !== undefined && childProject.id !== input.parent?.projectId;
  return {
    Driver: provider?.driver,
    Model: modelLabel,
    Effort: formatSelectedEffort(
      matching,
      provider?.models.find((held) => held.slug === modelSlug)?.capabilities?.optionDescriptors ??
        undefined,
    ),
    Speed: selectedSpeed(matching, provider, modelSlug),
    Workspace: workspace.map(({ label, value }, index) => ({
      Label: label,
      Value: value,
      Branch: child?.branch != null && !(otherProject && input.parent !== undefined && index === 0),
    })),
  };
}
