import { For } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import {
  DETAILS_ITEMS,
  detailsVisibility,
  isDefaultVisibility,
  RESET_DETAILS_ITEMS,
} from "./detailsItems";
import Environment from "./Environment";
import { showDetailsItem, writeSetting } from "./Settings";
import {
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemLabel,
  MenuSeparator,
} from "./ui/Menu";

/** The choices the card's context menu and the Appearance settings share. */
export function ThreadDetailsItemsMenu() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const visible = () => detailsVisibility(environmentState().Local.ClientSettings);
  const reset = () =>
    void dispatch(writeSetting, environment, { Store: "client", Patch: RESET_DETAILS_ITEMS });
  return (
    <>
      <MenuGroup>
        <MenuGroupLabel>Show in thread details</MenuGroupLabel>
        <For each={DETAILS_ITEMS}>
          {(item) => (
            <MenuCheckboxItem
              checked={visible()[item.Id]}
              onCheckedChange={(checked) =>
                void dispatch(showDetailsItem, environment, item, checked)
              }
            >
              {item.Label}
            </MenuCheckboxItem>
          )}
        </For>
      </MenuGroup>
      <MenuSeparator />
      <MenuItem disabled={isDefaultVisibility(visible())} onClick={reset}>
        <MenuItemLabel>Reset to default</MenuItemLabel>
      </MenuItem>
    </>
  );
}
