import type { ServerProviderSkill } from "@t3tools/contracts";
import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { fileDisplayName } from "@t3tools/shared/path";
import { createMemo, onSettled, Show, untrack } from "solid-js";
import { action, type ActionGenerator, attempt, type Entity } from "treflex";
import { createProvider, useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { modelKey } from "./chipDocument";
import type { IComposerChips } from "./ComposerEditor";
import {
  CONTEXT_CHIP,
  CONTEXT_CHIP_LABEL,
  ModelChip,
  SkillChip,
  useOpenInPanel,
} from "./ContextChip";
import Environment from "./Environment";
import { Folder } from "./icons";
import { fileKindsEffect } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { FileIcon, ThreadChip, useThreadTitle } from "./Markdown";
import { terminalMetadataPath } from "./terminalLinks";
import ThreadSession, { fileSearchRoot } from "./ThreadSession";
import { threadLinkTarget } from "./userMessage";

interface IPathKind extends Entity<IPathKind> {
  Folder: boolean;
}

const PathKind = createProvider<IPathKind>("PathKind", { component: true });

const findPathKind = action(function* findPathKind(
  draft: IPathKind,
  environmentId: string,
  path: string,
): ActionGenerator {
  const [failure, kinds] = yield* attempt(
    fileKindsEffect({ EnvironmentId: environmentId, Paths: [path] }),
    ServerError,
  );
  if (!failure) draft.Folder = kinds[0] === "directory";
});

// Follows ComposerMentionNodeView in apps/web/src/components/ComposerPromptEditorTiptap.tsx.
function FileChip(props: { path: string }) {
  const environmentState = useEntity(useProvider(Environment));
  const root = useSelect(fileSearchRoot, useProvider(ThreadSession));
  const kind = useProvider(PathKind, () => ({ Folder: false }));
  const kindState = useEntity(kind);
  const dispatch = useDispatch();
  const openInPanel = useOpenInPanel();
  onSettled(() => {
    const target = untrack(() => resolvePathLinkTarget(props.path, root() ?? ""));
    const path = terminalMetadataPath(target);
    if (path !== null)
      void dispatch(findPathKind, kind, untrack(environmentState).EnvironmentId, path);
  });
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
      <Show when={kindState().Folder} fallback={<FileIcon path={props.path} class="" />}>
        <Folder class="text-icon-muted" />
      </Show>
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
  return {
    skills,
    models,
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
        case "thread":
          return <LinkedThreadChip href={chip.Href} label={chip.Label} />;
      }
    },
  };
}
