import { defineEffect, type Effect, implementation } from "treflex";

import { PANEL_SHEET_QUERY } from "../viewport";

interface IPanelIsSheetEffect extends Effect {
  $Type: "panelIsSheet";
}

/** Whether the window is too narrow for the right panel to sit beside the chat. */
export const panelIsSheetEffect = defineEffect<IPanelIsSheetEffect, boolean>("panelIsSheet", {
  settles: "sync",
});

export const panelIsSheetImpl = implementation(
  panelIsSheetEffect,
  () => window.matchMedia(PANEL_SHEET_QUERY).matches,
);
