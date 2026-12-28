import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { createEffect, Show, untrack } from "solid-js";
import { action, type ActionGenerator, attempt, type Entity } from "treflex";
import { createProvider, useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { hasSpecificIcon } from "./fileIcons";
import { Folder } from "./icons";
import { fileKindsEffect } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { FileIcon } from "./Markdown";
import { terminalMetadataPath } from "./terminalLinks";

interface IPathKind extends Entity<IPathKind> {
  Folder: boolean;
}

const PathKind = createProvider<IPathKind>("PathKind", { component: true });

const findPathKind = action(function* findPathKind(
  draft: IPathKind,
  environmentId: string,
  path: string,
): ActionGenerator<boolean> {
  const [failure, kinds] = yield* attempt(
    fileKindsEffect({ EnvironmentId: environmentId, Paths: [path] }),
    ServerError,
  );
  if (!failure) draft.Folder = kinds[0] === "directory";
  return draft.Folder;
});

interface IPathIconProps {
  path: string;
  cwd: string | undefined;
  class: string;
  /** Told once the server says the path is a folder. */
  onFolder?: () => void;
}

function AskedIcon(props: IPathIconProps) {
  const environmentState = useEntity(useProvider(Environment));
  const kind = useProvider(PathKind, () => ({ Folder: false }));
  const kindState = useEntity(kind);
  const dispatch = useDispatch();
  createEffect(
    () => terminalMetadataPath(resolvePathLinkTarget(props.path, props.cwd ?? "")),
    (path) => {
      if (path !== null)
        void dispatch(findPathKind, kind, untrack(environmentState).EnvironmentId, path).then(
          (folder) => {
            if (folder) props.onFolder?.();
          },
        );
    },
  );
  return (
    <Show when={kindState().Folder} fallback={<FileIcon path={props.path} class={props.class} />}>
      <Folder class={`text-icon-muted ${props.class}`} />
    </Show>
  );
}

// Follows WorkspaceEntryIcon in apps/web/src/components/chat/WorkspaceEntryIcon.tsx.
/** A path's icon: a folder's once the server says it is one. A name with its own icon isn't asked about. */
export function PathIcon(props: IPathIconProps) {
  return (
    <Show when={props.path} keyed>
      {(path) => (
        <Show when={!hasSpecificIcon(path)} fallback={<FileIcon path={path} class={props.class} />}>
          <AskedIcon
            path={path}
            cwd={props.cwd}
            class={props.class}
            onFolder={() => props.onFolder?.()}
          />
        </Show>
      )}
    </Show>
  );
}
