import type { ServerProviderSkill } from "@t3tools/contracts";
import { createMemo, Show } from "solid-js";
import { useEntity, useProvider } from "treflex-solid";

import { modelKey } from "./chipDocument";
import type { IComposerChips } from "./ComposerEditor";
import { ModelChip, SecretChip, SkillChip } from "./ContextChip";
import { ContextRecordChip, PathChip } from "./ContextRecordChip";
import Environment from "./Environment";
import { ThreadChip, useThreadTitle } from "./Markdown";
import ThreadSession from "./ThreadSession";
import { threadLinkTarget } from "./userMessage";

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
  return {
    skills,
    models,
    threadTitle: (threadId, environmentId) =>
      environmentId === environmentState().EnvironmentId ? title(threadId) : undefined,
    render: (chip) => {
      switch (chip.Kind) {
        case "file":
          return <PathChip path={chip.Path} />;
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
              kind={chip.Of}
              record={sessionState().Contexts.find((record) => record.contextId === chip.Id)}
              heldNames={sessionState().Attachments.map((file) => file.Name)}
            />
          );
      }
    },
  };
}
