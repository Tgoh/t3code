import { defineEffect, type Effect, implementation } from "treflex";

interface IRememberedFoldersEffect extends Effect {
  $Type: "rememberedFolders";
  Root: string;
}

interface IRememberFoldersEffect extends Effect {
  $Type: "rememberFolders";
  Root: string;
  Folders: string[];
}

/** The folders left open under a root, without their trailing slashes. */
export const rememberedFoldersEffect = defineEffect<IRememberedFoldersEffect, string[]>(
  "rememberedFolders",
  { settles: "sync" },
);
export const rememberFoldersEffect = defineEffect<IRememberFoldersEffect, void>("rememberFolders");

// The key, value shape and limits are stock's, in apps/web/src/components/files/fileTreeExpansion.ts,
// so a browser on stock's origin reads the same folders.
const KEY = "t3code.fileTreeExpandedDirectories";
const MAX_ROOTS = 20;
const MAX_FOLDERS = 100;

interface IStoredRoot {
  root: string;
  paths: string[];
}

function readRoots(): IStoredRoot[] {
  try {
    const held: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(held)) return [];
    return held.flatMap((entry): IStoredRoot[] =>
      typeof entry?.root === "string" && Array.isArray(entry.paths)
        ? [
            {
              root: entry.root,
              paths: entry.paths.filter((path: unknown) => typeof path === "string"),
            },
          ]
        : [],
    );
  } catch {
    return [];
  }
}

const depth = (path: string) => path.split("/").length;

const nearestToRoot = (paths: string[]): string[] =>
  paths.length <= MAX_FOLDERS
    ? paths
    : paths.toSorted((left, right) => depth(left) - depth(right)).slice(0, MAX_FOLDERS);

export const readFolders = (root: string): string[] =>
  nearestToRoot(readRoots().find((entry) => entry.root === root)?.paths ?? []).map((path) =>
    path.replace(/\/$/, ""),
  );

export function writeFolders(root: string, folders: string[]): void {
  const others = readRoots().filter((entry) => entry.root !== root);
  const paths = nearestToRoot(folders.map((path) => `${path}/`));
  const roots = paths.length === 0 ? others : [{ root, paths }, ...others];
  try {
    localStorage.setItem(KEY, JSON.stringify(roots.slice(0, MAX_ROOTS)));
  } catch {
    // A full store drops the write; the folders stay open until the page reloads.
  }
}

export const rememberedFoldersImpl = implementation(rememberedFoldersEffect, (effect) =>
  readFolders(effect.Root),
);

export const rememberFoldersImpl = implementation(rememberFoldersEffect, (effect) =>
  writeFolders(effect.Root, effect.Folders),
);
