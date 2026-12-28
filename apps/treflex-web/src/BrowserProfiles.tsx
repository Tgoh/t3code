import { createSignal, For } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { browserDefaults } from "./Browser";
import { ChevronDown } from "./icons";
import ThreadSession, { openBrowserTab } from "./ThreadSession";
import { Button } from "./ui/Button";
import { MenuItem, MenuPopup, openMenuFromKeys } from "./ui/Menu";
import { Presence } from "./ui/Presence";

/** A menu row for each profile, which opens a browser tab in it. */
export function BrowserProfileItems() {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const defaults = useSelect(browserDefaults, () => sessionState().Browser);
  const dispatch = useDispatch();
  return (
    <For each={defaults().Profiles}>
      {(profile) => (
        <MenuItem onClick={() => void dispatch(openBrowserTab, session, { ProfileId: profile.id })}>
          <span class="max-w-52 min-w-0 truncate" dir="auto">
            {profile.name}
          </span>
        </MenuItem>
      )}
    </For>
  );
}

export function BrowserProfileButton() {
  const [button, setButton] = createSignal<HTMLButtonElement>();
  const [open, setOpen] = createSignal(false);
  return (
    <>
      <Button
        ref={setButton}
        variant="ghost-muted"
        size="icon-xs"
        class="absolute top-1/2 right-8 -translate-y-1/2"
        aria-label="Open browser in a profile"
        aria-haspopup="menu"
        aria-expanded="false"
        onClick={() => setOpen((held) => !held)}
        onKeyDown={(event) => openMenuFromKeys(event, () => setOpen(true))}
      >
        <ChevronDown class="size-3.5" />
      </Button>
      <Presence when={open() && button()}>
        {(anchor) => (
          <MenuPopup
            anchor={anchor()}
            align="end"
            side="bottom"
            sideOffset={6}
            onClose={() => setOpen(false)}
          >
            <BrowserProfileItems />
          </MenuPopup>
        )}
      </Presence>
    </>
  );
}
