import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { onSettled, Show, untrack } from "solid-js";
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
): ActionGenerator {
  const [failure, kinds] = yield* attempt(
    fileKindsEffect({ EnvironmentId: environmentId, Paths: [path] }),
    ServerError,
  );
  if (!failure) draft.Folder = kinds[0] === "directory";
});

function AskedIcon(props: { path: string; cwd: string | undefined; class: string }) {
  const environmentState = useEntity(useProvider(Environment));
  const kind = useProvider(PathKind, () => ({ Folder: false }));
  const kindState = useEntity(kind);
  const dispatch = useDispatch();
  onSettled(() => {
    const target = untrack(() => resolvePathLinkTarget(props.path, props.cwd ?? ""));
    const path = terminalMetadataPath(target);
    if (path !== null)
      void dispatch(findPathKind, kind, untrack(environmentState).EnvironmentId, path);
  });
  return (
    <Show when={kindState().Folder} fallback={<FileIcon path={props.path} class={props.class} />}>
      <Folder class={`text-icon-muted ${props.class}`} />
    </Show>
  );
}

// Follows WorkspaceEntryIcon in apps/web/src/components/chat/WorkspaceEntryIcon.tsx.
/** A path's icon: a folder's once the server says it is one. A name with its own icon isn't asked about. */
export function PathIcon(props: { path: string; cwd: string | undefined; class: string }) {
  return (
    <Show when={props.path} keyed>
      {(path) => (
        <Show when={!hasSpecificIcon(path)} fallback={<FileIcon path={path} class={props.class} />}>
          <AskedIcon path={path} cwd={props.cwd} class={props.class} />
        </Show>
      )}
    </Show>
  );
}
