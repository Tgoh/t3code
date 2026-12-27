import type { ServerProviderSkill } from "@t3tools/contracts";
import { fileDisplayName } from "@t3tools/shared/path";
import { createMemo, Show } from "solid-js";
import { useEntity, useProvider, useSelect } from "treflex-solid";

import { modelKey } from "./chipDocument";
import type { IComposerChips } from "./ComposerEditor";
import {
  CONTEXT_CHIP,
  CONTEXT_CHIP_LABEL,
  ModelChip,
  SecretChip,
  SkillChip,
  useOpenInPanel,
} from "./ContextChip";
import { ContextRecordChip } from "./ReviewComment";
import Environment from "./Environment";
import { ThreadChip, useThreadTitle } from "./Markdown";
import { PathIcon } from "./PathIcon";
import ThreadSession, { fileSearchRoot } from "./ThreadSession";
import { threadLinkTarget } from "./userMessage";

// Follows ComposerMentionNodeView in apps/web/src/components/ComposerPromptEditorTiptap.tsx.
function FileChip(props: { path: string }) {
  const root = useSelect(fileSearchRoot, useProvider(ThreadSession));
  const openInPanel = useOpenInPanel();
  return (
    <button
      type="button"
      class={`${CONTEXT_CHIP} text-(--file-link)`}
      dir="ltr"
      aria-label={`Preview ${props.path}`}
      data-tip={props.path}
      data-tip-variant="code"
      onClick={() => openInPanel(props.path, null)}
    >
      <PathIcon path={props.path} cwd={root() ?? undefined} class="" />
      <span class={CONTEXT_CHIP_LABEL}>{fileDisplayName(props.path)}</span>
    </button>
  );
}

function LinkedThreadChip(props: { href: string; label: string }) {
  const environmentState = useEntity(useProvider(Environment));
  const title = useThreadTitle();
  const target = createMemo(() =>
    threadLinkTarget(props.href, props.label, environmentState().EnvironmentId, title),
  );
  return (
    <Show when={target()} fallback={props.label}>
      {(held) => <ThreadChip target={held()} />}
    </Show>
  );
}

/** What the message box shows as chips, and how. `skills` is what its provider offers here. */
export function useComposerChips(skills: () => readonly ServerProviderSkill[]): IComposerChips {
  const environmentState = useEntity(useProvider(Environment));
  const models = createMemo(
    (): ReadonlySet<string> =>
      new Set(
        environmentState().Replica.Config?.providers.flatMap((provider) =>
          provider.models.map((model) => modelKey(provider.instanceId, model.slug)),
        ),
      ),
    {
      equals: (left, right) => left.size === right.size && [...left].every((key) => right.has(key)),
    },
  );
  const title = useThreadTitle();
  const sessionState = useEntity(useProvider(ThreadSession));
  const records = createMemo(
    (): ReadonlySet<string> => new Set(sessionState().Contexts.map((record) => record.contextId)),
  );
  return {
    skills,
    models,
    records,
    threadTitle: (threadId, environmentId) =>
      environmentId === environmentState().EnvironmentId ? title(threadId) : undefined,
    render: (chip) => {
      switch (chip.Kind) {
        case "file":
          return <FileChip path={chip.Path} />;
        case "skill":
          return (
            <SkillChip
              name={chip.Name}
              skill={skills().find((skill) => skill.name === chip.Name)}
              label={chip.Label}
              description={chip.Description}
            />
          );
        case "model":
          return <ModelChip instanceId={chip.InstanceId} model={chip.Model} source={chip.Source} />;
        case "secret":
          return <SecretChip name={chip.Name} />;
        case "thread":
          return <LinkedThreadChip href={chip.Href} label={chip.Label} />;
        case "context":
          return (
            <ContextRecordChip
              label={chip.Label}
              record={sessionState().Contexts.find((record) => record.contextId === chip.Id)}
            />
          );
      }
    },
  };
}
