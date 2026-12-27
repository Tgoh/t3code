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
import { getDefaultModeLimits, type IModeLimits, loadModeLimits } from "./modeLimits";
import ThreadSession, { fileSearchRoot, limitingInstance, menuCatalog } from "./ThreadSession";
import { clockNow } from "./timestamps";

export const FolderSkillsProvider = createProvider<IFolderSkills>("FolderSkills", {
  component: true,
});

const ModeLimitsProvider = createProvider<IModeLimits>("ModeLimits", { component: true });

function useTargetFor(instance: () => string | null): () => IFolderTarget | null {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const root = useSelect(fileSearchRoot, session);
  return createMemo(
    () => {
      const instanceId = instance();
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

/** The folder whose skills and commands the session's provider offers. */
export function useFolderTarget(): () => IFolderTarget | null {
  const catalog = useSelect(menuCatalog, useProvider(ThreadSession));
  return useTargetFor(() => catalog().InstanceId);
}

const useLimitsTarget = () => useTargetFor(useSelect(limitingInstance, useProvider(ThreadSession)));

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

/** The modes that can't run in this folder, empty until the server has said, and a way to ask again. */
export function useModeLimits() {
  const limits = useProvider(ModeLimitsProvider);
  const limitsState = useEntity(limits);
  const target = useLimitsTarget();
  const dispatch = useDispatch();
  return {
    limits: () => {
      const held = target();
      const { Key, Limits } = limitsState();
      return held !== null && Key === folderKey(held) ? Limits : [];
    },
    refresh: () => {
      const held = target();
      if (held !== null) void dispatch(loadModeLimits, limits, held, clockNow());
    },
  };
}

/**
 * Asks what the session's provider offers in its folder, for its composer and for its timeline,
 * which shows skills by name.
 */
export function FolderCatalog(props: { children: JSX.Element }) {
  const folder = useProvider(FolderSkillsProvider, getDefaultFolderSkills);
  const limits = useProvider(ModeLimitsProvider, getDefaultModeLimits);
  const dispatch = useDispatch();
  createEffect(useFolderTarget(), (target) => {
    if (target !== null) void dispatch(scanFolder, folder, target, clockNow());
  });
  createEffect(useLimitsTarget(), (target) => {
    if (target !== null) void dispatch(loadModeLimits, limits, target, clockNow());
  });
  return (
    <FolderSkillsProvider value={folder}>
      <ModeLimitsProvider value={limits}>{props.children}</ModeLimitsProvider>
    </FolderSkillsProvider>
  );
}
