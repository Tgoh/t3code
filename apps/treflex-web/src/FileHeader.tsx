import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { isHostPath } from "@t3tools/shared/path";
import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { revealLabel } from "./editors";
import Environment from "./Environment";
import { FileBreadcrumbs } from "./FileBreadcrumbs";
import { breadcrumbPathOf, retainedBreadcrumbTrail } from "./filePath";
import { navigateFolder, openTreeFile, toggleExplorer } from "./Files";
import { FolderTree } from "./icons";
import { OpenInPicker } from "./OpenInPicker";
import { fileSurfaceId, FILES_SURFACE } from "./RightPanel";
import ThreadSession, { openFile, projectName as projectNameSelector } from "./ThreadSession";
import { Button } from "./ui/Button";
import { Toggle } from "./ui/Toggle";

export const SUBHEADER =
  "flex h-10 min-h-10 shrink-0 items-center gap-2 border-b border-border/60 bg-background px-3";

export function SurfaceAction(props: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  /** Keeps keyboard focus on the button when pressing it disables it. */
  focusableWhenDisabled?: boolean;
  onPress: () => void;
  children: JSX.Element;
}) {
  const disabled = () => props.disabled === true;
  const focusable = () => disabled() && props.focusableWhenDisabled === true;
  return (
    <Show
      when={props.pressed !== undefined}
      fallback={
        <Button
          variant="ghost"
          size="icon-sm"
          class="shrink-0"
          aria-label={props.label}
          data-tip={props.label}
          disabled={disabled() && !focusable()}
          aria-disabled={focusable() ? "true" : undefined}
          onClick={() => {
            if (!disabled()) props.onPress();
          }}
        >
          {props.children}
        </Button>
      }
    >
      <Toggle
        variant="ghost"
        size="sm"
        class="shrink-0"
        pressed={props.pressed === true}
        aria-label={props.label}
        data-tip={props.label}
        disabled={disabled()}
        onClick={() => props.onPress()}
      >
        {props.children}
      </Toggle>
    </Show>
  );
}

// Follows the header in apps/web/src/components/files/FilePreviewPanel.tsx.
/** The row over a workspace file or folder: its breadcrumbs, editors and `children`'s actions. */
export function FileHeader(props: {
  cwd: string;
  /** "" for the workspace folder. */
  path: string;
  trail: string | null;
  folder: boolean;
  /** The path was read, so it's known to be a file or a folder. */
  settled: boolean;
  children?: JSX.Element;
}) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const sessionProjectName = useSelect(projectNameSelector, session);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const trail = () => props.trail ?? props.path;
  const explorer = () => sessionState().Panels.Right.Explorer;
  const goToFolder = (crumb: string) => {
    // The trail's own spelling finds a tab already open on it.
    const path = breadcrumbPathOf(trail()) === crumb ? trail() : crumb;
    const from =
      props.path === ""
        ? FILES_SURFACE
        : fileSurfaceId({ Kind: "workspace", Path: props.path, Cwd: props.cwd });
    const kept = retainedBreadcrumbTrail(trail(), path);
    void dispatch(navigateFolder, session, from, path, kept, !props.folder);
  };
  const fileManager = () => {
    if (props.folder) return "open";
    return props.settled && revealLabel(environmentState().Replica.Config) !== null
      ? "reveal"
      : null;
  };
  return (
    <div class={`col-span-full ${SUBHEADER}`} data-surface-subheader>
      <FileBreadcrumbs
        environmentId={sessionState().EnvironmentId}
        cwd={props.cwd}
        projectName={sessionProjectName() ?? "Project folder"}
        path={props.path}
        trail={trail()}
        onFolder={goToFolder}
        onFile={(path) =>
          void (props.folder
            ? dispatch(openTreeFile, session, path, true)
            : dispatch(openFile, session, path, null))
        }
      />
      <OpenInPicker
        path={props.path === "" ? props.cwd : resolvePathLinkTarget(props.path, props.cwd)}
        folder={props.folder}
        fileManager={fileManager()}
      />
      {props.children}
      <Show when={!props.folder && !isHostPath(props.path)}>
        <SurfaceAction
          label={explorer() ? "Hide file explorer" : "Show file explorer"}
          pressed={explorer()}
          onPress={() => void dispatch(toggleExplorer, session)}
        >
          <FolderTree class="size-3.5" />
        </SurfaceAction>
      </Show>
    </div>
  );
}
