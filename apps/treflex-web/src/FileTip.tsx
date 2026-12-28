import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { AuthFilesystemReadScope, sessionGrantsScope } from "@t3tools/contracts";
import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { onSettled, untrack } from "solid-js";
import { action, type ActionGenerator, attempt, type Entity } from "treflex";
import { createProvider, useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { fileSizeEffect } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { terminalMetadataPath } from "./terminalLinks";

interface IFileSize extends Entity<IFileSize> {
  Bytes: number | null;
}

const FileSize = createProvider<IFileSize>("FileSize", { component: true });

const readFileSize = action(function* readFileSize(
  draft: IFileSize,
  environmentId: string,
  path: string,
): ActionGenerator {
  const [failure, bytes] = yield* attempt(
    fileSizeEffect({ EnvironmentId: environmentId, Path: path }),
    ServerError,
  );
  if (!failure) draft.Bytes = bytes;
});

// Follows WorkspaceEntryTooltip in apps/web/src/components/chat/WorkspaceEntryIcon.tsx.
/** A file's path and, once the server says, its size. A `hoverCard` with the `code` look. */
export function FileTip(props: { path: string; cwd: string | undefined; label: string }) {
  const environmentState = useEntity(useProvider(Environment));
  const size = useProvider(FileSize, () => ({ Bytes: null }));
  const sizeState = useEntity(size);
  const dispatch = useDispatch();
  onSettled(() => {
    const { EnvironmentId: environmentId, Session: session } = untrack(environmentState);
    const path = terminalMetadataPath(resolvePathLinkTarget(props.path, props.cwd ?? ""));
    if (path !== null && sessionGrantsScope(session, AuthFilesystemReadScope))
      void dispatch(readFileSize, size, environmentId, path);
  });
  const suffix = () => {
    const bytes = sizeState().Bytes;
    return bytes === null ? "" : ` · ${formatAttachmentSize(bytes, undefined, undefined)}`;
  };
  return (
    <>
      <bdi dir="ltr">{props.label}</bdi>
      {suffix()}
    </>
  );
}
