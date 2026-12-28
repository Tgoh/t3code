// Follows apps/web/src/components/SavedViewsMenu.tsx.
import {
  SAVED_VIEW_NAME_MAX_LENGTH,
  savedViewNameError,
  savedViewSelection,
} from "@t3tools/client-runtime/saved-views";
import { textDirection } from "@t3tools/shared/textDirection";
import { createMemo, createSignal, createUniqueId, For, Show, untrack } from "solid-js";

import { Bookmark, Check, ChevronDown, Plus } from "./icons";
import { Button } from "./ui/Button";
import {
  Dialog,
  DialogClose,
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
import { MenuItem, MenuItemLabel, MenuPopup, MenuSeparator, openMenuFromKeys } from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { toastManager } from "./ui/toastStore";

/** A named set of a list page's search, filters and order. */
export interface ISavedView<Preferences> {
  Id: string;
  Name: string;
  Preferences: Preferences;
}

/** What one list page's views are called, and how it compares them. */
export interface ISavedViewsKind<Preferences> {
  MenuLabel: string;
  SaveTitle: string;
  RenameTitle: string;
  Placeholder: string;
  /** A name to start from for the page as it stands, or "". */
  suggestedName: (held: Preferences) => string;
  /** The same text for two sets that show the same list. */
  keyOf: (held: Preferences) => string;
}

/** The view being renamed, or one being saved while `Id` is null. */
interface IEditor {
  Id: string | null;
  Name: string;
}

function NameDialog(props: {
  kind: ISavedViewsKind<never>;
  editor: IEditor;
  views: ReadonlyArray<ISavedView<unknown>>;
  onSave: (name: string) => Promise<string | null | undefined>;
  onRename: (id: string, name: string) => Promise<boolean | undefined>;
  onSaved: (id: string) => void;
  onClose: () => void;
}) {
  const id = createUniqueId();
  const seed = untrack(() => props.editor);
  const [editing, setEditing] = createSignal(seed.Id);
  const [name, setName] = createSignal(seed.Name);
  const error = () =>
    savedViewNameError(
      name(),
      props.views.map((view) => ({ id: view.Id, name: view.Name })),
      editing() ?? undefined,
    );
  const shownError = () => (name() === "" ? null : error());
  const save = async () => {
    if (error() !== null) return;
    const held = editing();
    if (held === null) {
      const saved = await props.onSave(name());
      if (saved) props.onSaved(saved);
      return;
    }
    if (!props.views.some((view) => view.Id === held)) {
      setEditing(null);
      toastManager.add({
        type: "error",
        title: "This saved view was removed",
        description: "Your name has been kept. Save it as a new view or cancel.",
      });
      return;
    }
    if (await props.onRename(held, name())) props.onSaved(held);
  };
  return (
    <Dialog onClose={props.onClose}>
      <DialogPopup initialFocus={focusInput}>
        <form
          class="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {editing() === null ? props.kind.SaveTitle : props.kind.RenameTitle}
            </DialogTitle>
            <DialogDescription>
              Save your search, filters, and sort order on this device.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div class="flex flex-col gap-2">
              <Label for={id}>View name</Label>
              <Input
                id={id}
                value={name()}
                maxlength={SAVED_VIEW_NAME_MAX_LENGTH}
                placeholder={props.kind.Placeholder}
                aria-invalid={shownError() === null ? undefined : "true"}
                aria-describedby={shownError() === null ? undefined : `${id}-error`}
                onInput={(event) => setName(event.currentTarget.value)}
              />
              <Show when={shownError()}>
                {(message) => (
                  <p id={`${id}-error`} class="text-sm text-destructive-foreground">
                    {message()}
                  </p>
                )}
              </Show>
            </div>
          </DialogPanel>
          <DialogFooter>
            <DialogClose variant="outline">Cancel</DialogClose>
            <Button type="submit" disabled={error() !== null}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/**
 * A list page's saved views. The page keeps the views and says whether each change was stored: when
 * one wasn't, the page says why and the name stays open to try again.
 */
export function SavedViewsMenu<Preferences>(props: {
  kind: ISavedViewsKind<Preferences>;
  views: ReadonlyArray<ISavedView<Preferences>>;
  /** The page as it stands. */
  preferences: Preferences;
  onApply: (preferences: Preferences) => void;
  /** Saves the page as it stands, and answers with the new view's id. */
  onSave: (name: string) => Promise<string | null | undefined>;
  onRename: (id: string, name: string) => Promise<boolean | undefined>;
  /** Gives a view the page as it stands. */
  onUpdate: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  const [editor, setEditor] = createSignal<IEditor | null>(null);
  const [picked, setPicked] = createSignal<{ Id: string } | null>(null);
  interface IChosen {
    Id: string | null;
    Modified: boolean;
    Picked: { Id: string } | null;
  }
  // Remembers the last view that matched, which is the one a later change to the filters modifies.
  const chosen = createMemo<IChosen>((before) => {
    const current = props.kind.keyOf(props.preferences);
    const Picked = picked();
    const { view, modified } = savedViewSelection(
      props.views.map((held) => ({ id: held.Id, Key: props.kind.keyOf(held.Preferences) })),
      before === undefined || before.Picked !== Picked ? (Picked?.Id ?? null) : before.Id,
      (held) => held.Key === current,
    );
    return { Id: view?.id ?? null, Modified: modified, Picked };
  });
  const selected = () => props.views.find((view) => view.Id === chosen().Id) ?? null;
  return (
    <>
      <Button
        variant="outline"
        aria-label={props.kind.MenuLabel}
        aria-haspopup="menu"
        aria-expanded={anchor() === null ? "false" : "true"}
        data-tip={selected()?.Name ?? props.kind.MenuLabel}
        onClick={(event) => setAnchor(event.currentTarget)}
        onKeyDown={(event) => {
          const { currentTarget } = event;
          openMenuFromKeys(event, () => setAnchor(currentTarget));
        }}
      >
        <Bookmark aria-hidden="true" class="size-4" />
        <span class="max-w-40 truncate" dir={textDirection(selected()?.Name ?? "")}>
          {selected()?.Name ?? "Views"}
        </span>
        <Show when={chosen().Modified}>
          <span aria-label="Modified view">*</span>
        </Show>
        <ChevronDown aria-hidden="true" class="size-3 shrink-0" />
      </Button>
      <Presence when={anchor()}>
        {(held) => (
          <MenuPopup
            anchor={held()}
            align="start"
            label={props.kind.MenuLabel}
            onClose={() => setAnchor(null)}
          >
            <For each={props.views} keyed={(view) => view.Id}>
              {(view) => (
                <MenuItem
                  data-tip={view().Name}
                  data-tip-side="right"
                  onClick={() => {
                    setPicked({ Id: view().Id });
                    props.onApply(view().Preferences);
                  }}
                >
                  <Show
                    when={chosen().Id === view().Id && !chosen().Modified}
                    fallback={<Bookmark aria-hidden="true" />}
                  >
                    <Check aria-hidden="true" />
                  </Show>
                  <MenuItemLabel>
                    <bdi>{view().Name}</bdi>
                  </MenuItemLabel>
                </MenuItem>
              )}
            </For>
            <Show when={props.views.length > 0}>
              <MenuSeparator />
            </Show>
            <MenuItem
              onClick={() =>
                setEditor({ Id: null, Name: props.kind.suggestedName(props.preferences) })
              }
            >
              <Plus aria-hidden="true" />
              Save current view…
            </MenuItem>
            <Show when={selected()}>
              {(view) => (
                <>
                  <Show when={chosen().Modified}>
                    <MenuItem onClick={() => props.onUpdate(view().Id)}>Update saved view</MenuItem>
                  </Show>
                  <MenuItem onClick={() => setEditor({ Id: view().Id, Name: view().Name })}>
                    Rename view…
                  </MenuItem>
                  <MenuItem variant="destructive" onClick={() => props.onDelete(view().Id)}>
                    Delete view
                  </MenuItem>
                </>
              )}
            </Show>
          </MenuPopup>
        )}
      </Presence>
      <Presence when={editor()}>
        {(held) => (
          <NameDialog
            kind={props.kind as ISavedViewsKind<never>}
            editor={held()}
            views={props.views}
            onSave={props.onSave}
            onRename={props.onRename}
            onSaved={(id) => {
              setPicked({ Id: id });
              setEditor(null);
            }}
            onClose={() => setEditor(null)}
          />
        )}
      </Presence>
    </>
  );
}
