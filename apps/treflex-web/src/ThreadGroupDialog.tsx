// Follows ThreadGroupDialog.tsx and ThreadGroupIconEditor.tsx in apps/web/src/components.
import {
  searchableThreadGroups,
  threadGroupName,
  threadGroupSearch,
} from "@t3tools/client-runtime/state/thread-groups";
import { createMemo, createSignal, createUniqueId, For, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { GroupIcon } from "./brand";
import Environment from "./Environment";
import { setThreadGroup } from "./groupActions";
import { ListTree } from "./icons";
import { randomId } from "./Infrastructure/randomId";
import { IconPicker } from "./ProjectIconSettings";
import { iconDraft, iconFromDraft } from "./projectIconOptions";
import Shell from "./Shell";
import { groupMembers, type IThreadGroup, joinableGroups } from "./threadGroups";
import { Button } from "./ui/Button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  focusInput,
} from "./ui/Dialog";
import { Input } from "./ui/Input";
import { Label } from "./ui/Label";

export type IGroupRequest =
  | { Kind: "add"; Ids: string[] }
  | { Kind: "rename" | "dissolve"; Group: IThreadGroup };

export function ThreadGroupDialog(props: {
  request: IGroupRequest;
  /** Runs once every thread has moved. */
  onDone?: () => void;
  onClose: () => void;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const shell = useProvider(Shell);
  const shellState = useEntity(shell);
  const request = untrack(() => props.request);
  const loaded = () => Object.values(shellState().Threads);
  const [name, setName] = createSignal(request.Kind === "rename" ? request.Group.name : "");
  /** Null while the icon being edited can't be saved, and undefined for none. */
  const [icon, setIcon] = createSignal<IThreadGroup["icon"] | null>(
    request.Kind === "rename" ? request.Group.icon : undefined,
  );
  const [busy, setBusy] = createSignal(false);
  // The server lists a new group before it answers, and the dialog making it must not offer it.
  const offered = createMemo<ReturnType<typeof searchableThreadGroups>>((held) => {
    if (held !== undefined && busy()) return held;
    if (request.Kind !== "add") return [];
    const threads = request.Ids.flatMap((id) => shellState().Threads[id] ?? []);
    return searchableThreadGroups(joinableGroups(threads, loaded()) as never);
  });
  const groupName = () => threadGroupName(name());
  // Only an offered group matches, so typing a name can't quietly reopen a settled one.
  const named = () =>
    offered().find((held) => held.lowercaseName === groupName()?.toLowerCase())?.group;
  const matching = () => offered().filter(threadGroupSearch(groupName() ?? ""));
  const ready = () => request.Kind === "dissolve" || (groupName() !== null && icon() !== null);

  const apply = async (group: IThreadGroup | null) => {
    setBusy(true);
    const ids =
      request.Kind === "add"
        ? request.Ids
        : groupMembers(loaded(), request.Group.id).map((thread) => thread.id);
    const moved = await dispatch(setThreadGroup, environment, ids, group);
    if (moved) {
      props.onDone?.();
      props.onClose();
    } else setBusy(false);
  };
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (busy() || !ready()) return;
    if (request.Kind === "dissolve") return void apply(null);
    const picked = icon();
    void apply(
      request.Kind === "rename"
        ? ({
            id: request.Group.id,
            name: groupName()!,
            ...(picked ? { icon: picked } : {}),
          } as IThreadGroup)
        : ((named() as IThreadGroup | undefined) ??
            ({ id: randomId(), name: groupName()! } as IThreadGroup)),
    );
  };
  const title =
    request.Kind === "rename"
      ? "Edit group"
      : request.Kind === "dissolve"
        ? "Ungroup threads"
        : "Add to group";
  return (
    <Dialog
      onClose={() => {
        if (!busy()) props.onClose();
      }}
    >
      <DialogPopup
        class={request.Kind === "rename" ? "w-full sm:w-[34rem]" : "w-full sm:max-w-md"}
        initialFocus={(popup) =>
          request.Kind === "dissolve" ? popup.querySelector("button") : focusInput(popup)
        }
      >
        <form class="flex min-h-0 flex-col" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>
              <span class="flex items-center gap-2">
                <ListTree class="size-4" />
                {title}
              </span>
            </DialogTitle>
            <Show when={request.Kind !== "add"}>
              <DialogDescription>
                {request.Kind === "rename"
                  ? "Change the group's name, icon, and color."
                  : "Threads stay in their current lists."}
              </DialogDescription>
            </Show>
          </DialogHeader>
          <DialogPanel>
            <Show when={request.Kind === "rename" && request.Group}>
              {(group) => (
                <GroupEditor
                  group={group()}
                  name={name()}
                  onName={setName}
                  icon={icon()}
                  onIcon={(next) => setIcon(() => next)}
                  count={groupMembers(loaded(), group().id).length}
                />
              )}
            </Show>
            <Show when={request.Kind === "add"}>
              <Input
                aria-label="Group name"
                placeholder="Group name"
                value={name()}
                maxlength={80}
                autocomplete="off"
                onInput={(event) => setName(event.currentTarget.value)}
              />
              <Show when={matching().length > 0}>
                <div class="mt-3 flex flex-col">
                  <For each={matching().map((held) => held.group)}>
                    {(group) => (
                      <button
                        type="button"
                        disabled={busy()}
                        class="flex h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-accent"
                        onClick={() => void apply(group as IThreadGroup)}
                      >
                        <span class="flex text-muted-foreground">
                          <GroupIcon icon={group.icon} />
                        </span>
                        <span class="truncate" dir="auto">
                          {group.name}
                        </span>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" disabled={busy()} onClick={() => props.onClose()}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy() || !ready()}>
              {request.Kind === "rename"
                ? "Save"
                : request.Kind === "dissolve"
                  ? title
                  : named() === undefined
                    ? "Create group"
                    : "Add to group"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function GroupEditor(props: {
  group: IThreadGroup;
  name: string;
  onName: (name: string) => void;
  icon: IThreadGroup["icon"] | null;
  onIcon: (icon: IThreadGroup["icon"] | null) => void;
  count: number;
}) {
  const id = createUniqueId();
  const [draft, setDraft] = createSignal(
    untrack(() => iconDraft(props.icon as never, props.group.name)),
  );
  return (
    <div class="space-y-4">
      <div class="space-y-1.5">
        <Label for={`${id}-name`}>Name</Label>
        <Input
          id={`${id}-name`}
          value={props.name}
          maxlength={80}
          autocomplete="off"
          aria-invalid={props.name.trim() === "" ? "true" : "false"}
          onInput={(event) => props.onName(event.currentTarget.value)}
        />
      </div>
      <div class="space-y-1.5">
        <div class="flex h-6 items-center justify-between">
          <div class="text-sm font-medium">Preview</div>
          <Show when={props.icon !== undefined}>
            <Button size="xs" variant="ghost-destructive" onClick={() => props.onIcon(undefined)}>
              Remove icon
            </Button>
          </Show>
        </div>
        <div
          aria-hidden="true"
          class="flex h-9 items-center gap-2 rounded-lg border border-border/60 px-2 text-sm font-medium"
        >
          <Show when={props.icon}>{(icon) => <GroupIcon icon={icon()} />}</Show>
          <span class="min-w-0 flex-1 truncate" dir="auto">
            {props.name.trim() || props.group.name}
          </span>
          <span class="text-xs font-normal text-secondary-label tabular-nums">{props.count}</span>
        </div>
      </div>
      <IconPicker
        draft={draft()}
        saved={props.icon?.kind === "lucide" ? props.icon.name : null}
        onChange={(change) => {
          const next = { ...draft(), ...change };
          setDraft(next);
          props.onIcon(iconFromDraft(next) as never);
        }}
      />
    </div>
  );
}
