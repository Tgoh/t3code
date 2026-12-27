import { projectEntryPath, projectPanelPath } from "@t3tools/client-runtime/project-entry-path";
import { isHostPath, isWindowsAbsolutePath } from "@t3tools/shared/path";

import type { IFileEntry } from "./Infrastructure/commandEffects";

// Follows apps/web/src/components/files/filePath.ts.

export interface IFileCrumb {
  Label: string;
  Path: string;
}

export function fileBreadcrumbs(projectName: string, relativePath: string): IFileCrumb[] {
  const hostPath = isHostPath(relativePath);
  const windowsPath = isWindowsAbsolutePath(relativePath);
  const separator = windowsPath ? "\\" : "/";
  const homePath = relativePath.startsWith("~\\")
    ? `~/${relativePath.slice(2)}`
    : projectEntryPath(relativePath);
  const parts = homePath.split(windowsPath ? /[\\/]/ : "/").filter(Boolean);
  const root = relativePath.startsWith("\\\\") ? "\\\\" : relativePath.startsWith("/") ? "/" : "";
  return [
    ...(hostPath ? [] : [{ Label: projectName, Path: "" }]),
    ...parts.map((part, index) => {
      const entryPath = root + parts.slice(0, index + 1).join(separator);
      const path = hostPath ? entryPath : projectPanelPath(entryPath);
      return {
        Label: part,
        // `C:` alone means the drive's current folder, and `~` alone isn't a host path.
        Path: /^[A-Za-z]:$/.test(path) ? `${path}\\` : hostPath && path === "~" ? "~/" : path,
      };
    }),
  ];
}

/** The path as its crumb spells it, so trailing or repeated separators still match. */
export const breadcrumbPathOf = (path: string): string =>
  fileBreadcrumbs("", path).at(-1)?.Path ?? path;

/** A UNC server can't be listed; its shares can. */
export const isListableHostFolder = (path: string): boolean =>
  isHostPath(path) && !/^\\\\[^\\/]+$/.test(path);

function trailCrumbIndex(trail: string, path: string): number {
  const crumbPath = breadcrumbPathOf(path);
  return fileBreadcrumbs("", trail).findIndex((crumb) => crumb.Path === crumbPath);
}

/** The deeper crumbs stay after going up; going anywhere else starts them from `path`. */
export const retainedBreadcrumbTrail = (trail: string, path: string): string =>
  trailCrumbIndex(trail, path) >= 0 ? trail : path;

/** The name in `folder` that the trail goes through. */
export function trailChildOf(folder: string, trail: string): string | null {
  const index = trailCrumbIndex(trail, folder);
  return index < 0 ? null : (fileBreadcrumbs("", trail)[index + 1]?.Label ?? null);
}

export function joinHostPath(folder: string, relativePath: string): string {
  const separator = isWindowsAbsolutePath(folder) ? "\\" : "/";
  const root = separator === "/" ? folder : folder.replaceAll("/", separator);
  const base = root.endsWith(separator) ? root : `${root}${separator}`;
  return base + relativePath.split("/").join(separator);
}

/** A folder's listing as a menu shows it: folders first, then by name. */
export function folderMenuEntries(entries: readonly IFileEntry[]): IFileEntry[] {
  const { compare } = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  return entries.toSorted((left, right) =>
    left.kind !== right.kind
      ? left.kind === "directory"
        ? -1
        : 1
      : compare(left.path, right.path),
  );
}
