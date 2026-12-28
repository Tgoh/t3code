import { createMemo, createSignal, lazy, Loading, Match, Show, Switch, useContext } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import { ExplorerPane } from "./ExplorerPane";
import { createFileFocus } from "./fileFocus";
import { FileHeader } from "./FileHeader";
import { type IFilePanel, isFolder } from "./FilePanel";
import { trailChildOf } from "./filePath";
import { FilePlace } from "./filePlace";
import FileTree from "./FileTree";
import { setPreferences } from "./Preferences";
import { type IShownTree, type ISurface, shownTree } from "./RightPanel";
import ThreadSession, { projectName as projectNameSelector } from "./ThreadSession";
import { cleanupRef } from "./ui/cleanupRef";
import { Spinner } from "./ui/Spinner";

const FileBrowserPanel = lazy(() => import("./FileBrowserPanel"));
const WorkspaceFile = lazy(() => import("./FilePreviewPanel"));

const Waiting = (props: { class: string }) => (
  <div
    role="status"
    aria-label="Loading"
    class={`flex min-h-0 flex-1 items-center justify-center text-muted-foreground ${props.class}`}
  >
    <Spinner size="lg" />
  </div>
);

// Follows the header, preview and explorer in apps/web/src/components/files/FilePreviewPanel.tsx.
/** A workspace file or folder. The folder browser stays mounted as the tabs beside it change. */
export function FilesSurface(props: { surface: ISurface | null }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const sessionProjectName = useSelect(projectNameSelector, session);
  const focus = createFileFocus();
  const [rowWidth, setRowWidth] = createSignal(0);
  const place = useContext(FilePlace);
  const host = () => sessionState().Panels[place];
  const root = () => (props.surface?.Kind === "files" ? props.surface : null);
  const panel = (): IFilePanel | null =>
    props.surface?.Kind === "file" && props.surface.Panel.Source.Kind === "workspace"
      ? props.surface.Panel
      : null;
  const folder = () => {
    const held = panel();
    return held !== null && isFolder(held) ? held : null;
  };
  const file = () => (folder() === null ? panel() : null);
  // The dialog fades out with its folder browser as it was.
  const shown = createMemo<IShownTree | null>((last = null) =>
    place === "Dialog" && !host().Open ? last : shownTree(host()),
  );
  const selected = () => {
    const tree = shown();
    if (tree === null) return null;
    const path = tree.Host ? trailChildOf(tree.Root, folder()?.Trail ?? tree.Root) : tree.Path;
    return path === null ? null : { Path: path, RevealId: tree.RevealId };
  };
  const measure = cleanupRef((row: HTMLDivElement) => {
    const observer = new ResizeObserver(() => setRowWidth(row.clientWidth));
    observer.observe(row);
    return () => observer.disconnect();
  });
  return (
    <div
      ref={measure}
      class="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)] overflow-hidden bg-background"
    >
      <Switch>
        <Match when={root()}>
          {(held) => (
            <FileHeader
              cwd={held().Cwd}
              path=""
              trail={held().Trail}
              folder={true}
              settled={true}
            />
          )}
        </Match>
        <Match when={folder()} keyed>
          {(held) => (
            <Show when={held.Source.Kind === "workspace" ? held.Source : null}>
              {(source) => (
                <FileHeader
                  cwd={source().Cwd}
                  path={source().Path}
                  trail={held.Trail}
                  folder={true}
                  settled={true}
                />
              )}
            </Show>
          )}
        </Match>
        <Match when={file()} keyed>
          {(held) => (
            <Loading fallback={<Waiting class="row-span-2" />}>
              <WorkspaceFile panel={held} offerFocus={focus.offer} />
            </Loading>
          )}
        </Match>
      </Switch>
      <Show when={shown() === null ? null : host().Tree} keyed>
        {(tree) => (
          <FileTree value={tree}>
            <ExplorerPane
              beside={file() !== null}
              resizeLabel="Resize file explorer"
              rowWidth={rowWidth()}
              width={environmentState().Local.Preferences.ExplorerWidth}
              onWidth={(width) => dispatch(setPreferences, environment, { ExplorerWidth: width })}
            >
              <Loading fallback={<Waiting class="" />}>
                <FileBrowserPanel
                  projectName={tree.Host ? tree.Root : (sessionProjectName() ?? "Project folder")}
                  selected={selected()}
                  onFocusFile={focus.request}
                />
              </Loading>
            </ExplorerPane>
          </FileTree>
        )}
      </Show>
    </div>
  );
}
