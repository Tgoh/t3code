import type { JSX } from "@solidjs/web";
import { createEffect, createMemo } from "solid-js";
import { createProvider, useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import {
  folderKey,
  getDefaultFolderSkills,
  type IFolderSkills,
  type IFolderTarget,
  scanFolder,
} from "./folderSkills";
import ThreadSession, { fileSearchRoot, menuCatalog } from "./ThreadSession";
import { clockNow } from "./timestamps";

export const FolderSkillsProvider = createProvider<IFolderSkills>("FolderSkills", {
  component: true,
});

/** The folder whose skills and commands the session's provider offers. */
export function useFolderTarget(): () => IFolderTarget | null {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const catalog = useSelect(menuCatalog, session);
  const root = useSelect(fileSearchRoot, session);
  return createMemo(
    () => {
      const instanceId = catalog().InstanceId;
      const cwd = root();
      return instanceId === null || cwd === null
        ? null
        : { EnvironmentId: sessionState().EnvironmentId, InstanceId: instanceId, Cwd: cwd };
    },
    {
      equals: (left, right) =>
        left === right || (left !== null && right !== null && folderKey(left) === folderKey(right)),
    },
  );
}

/** What the provider offers in this folder once scanned, and what it offers anywhere until then. */
export function useOffered() {
  const catalog = useSelect(menuCatalog, useProvider(ThreadSession));
  const folderState = useEntity(useProvider(FolderSkillsProvider));
  const target = useFolderTarget();
  return () => {
    const held = target();
    const { Key, Catalog } = folderState();
    return held !== null && Catalog !== null && Key === folderKey(held) ? Catalog : catalog();
  };
}

/** Scans the session's folder for its composer and timeline, which both show skills by name. */
export function FolderCatalog(props: { children: JSX.Element }) {
  const folder = useProvider(FolderSkillsProvider, getDefaultFolderSkills);
  const dispatch = useDispatch();
  createEffect(useFolderTarget(), (target) => {
    if (target !== null) void dispatch(scanFolder, folder, target, clockNow());
  });
  return <FolderSkillsProvider value={folder}>{props.children}</FolderSkillsProvider>;
}
