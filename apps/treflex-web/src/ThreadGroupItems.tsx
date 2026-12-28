// Follows buildGroupMenuItems in apps/web/src/components/threadActionMenu.logic.ts.
import { createMemo, For, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { GroupIcon } from "./brand";
import Environment from "./Environment";
import { setThreadGroup } from "./groupActions";
import { ListTree, Ungroup } from "./icons";
import type { IWireThreadShell } from "./Infrastructure/wire";
import Shell, { threadGroupsOn } from "./Shell";
import { type IThreadGroup, joinableGroups } from "./threadGroups";
import {
  MenuItem,
  MenuItemLabel,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from "./ui/Menu";

/** A thread menu's items for moving `threads` into and out of groups, while thread groups are on. */
export function ThreadGroupItems(props: {
  threads: IWireThreadShell[];
  /** Asks which group, or what to call a new one. */
  onChoose: () => void;
  onDone?: () => void;
  /** Leaves the icons out and lines the text up with a menu's checkbox items. */
  inset?: boolean;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const shell = useProvider(Shell);
  const shellState = useEntity(shell);
  const shellThreadGroupsOn = useSelect(threadGroupsOn, shell);
  const groups = createMemo(() =>
    joinableGroups(props.threads, Object.values(shellState().Threads)),
  );
  const grouped = () => props.threads.some((thread) => thread.group != null);
  const move = (group: IThreadGroup | null) => {
    void dispatch(
      setThreadGroup,
      environment,
      props.threads.map((thread) => thread.id),
      group,
    );
    props.onDone?.();
  };
  return (
    <Show when={shellThreadGroupsOn()}>
      <Show
        when={groups().length > 0}
        fallback={
          <MenuItem inset={props.inset === true} onClick={props.onChoose}>
            <Show when={!props.inset}>
              <ListTree />
            </Show>
            {grouped() ? "Move to group…" : "Add to group…"}
          </MenuItem>
        }
      >
        <MenuSub>
          <MenuSubTrigger inset={props.inset === true}>
            <Show when={!props.inset}>
              <ListTree />
            </Show>
            {grouped() ? "Move to group" : "Add to group"}
          </MenuSubTrigger>
          <MenuSubPopup>
            <For each={groups()}>
              {(group) => (
                <MenuItem onClick={() => move(group)}>
                  <GroupIcon icon={group.icon} />
                  <MenuItemLabel>{group.name}</MenuItemLabel>
                </MenuItem>
              )}
            </For>
            <MenuSeparator />
            <MenuItem onClick={props.onChoose}>New group…</MenuItem>
          </MenuSubPopup>
        </MenuSub>
      </Show>
      <Show when={grouped()}>
        <MenuItem inset={props.inset === true} onClick={() => move(null)}>
          <Show when={!props.inset}>
            <Ungroup />
          </Show>
          Remove from group
        </MenuItem>
      </Show>
    </Show>
  );
}
