import { defineEffect, type Effect, implementation } from "treflex";

import type { IReopenableSurface } from "./rightPanelMemory";

/** A right panel tab the person closed, as its panel would have remembered it. */
export interface IClosedTab {
  ThreadId: string;
  SurfaceId: string;
  Surface: IReopenableSurface;
}

interface IStoredClosedTabsEffect extends Effect {
  $Type: "storedClosedTabs";
}

interface IStoreClosedTabsEffect extends Effect {
  $Type: "storeClosedTabs";
  Tabs: IClosedTab[];
}

const KEY = "treflex-web:closed-tabs";

/** Newest first. */
export const storedClosedTabsEffect = defineEffect<IStoredClosedTabsEffect, IClosedTab[]>(
  "storedClosedTabs",
  { settles: "sync" },
);

export const storeClosedTabsEffect = defineEffect<IStoreClosedTabsEffect, void>("storeClosedTabs");

export const storedClosedTabsImpl = implementation(storedClosedTabsEffect, () => {
  try {
    const held = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(held) ? (held as IClosedTab[]) : [];
  } catch {
    return [];
  }
});

export const storeClosedTabsImpl = implementation(storeClosedTabsEffect, (effect) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(effect.Tabs));
  } catch {
    // A full store drops the write; the closed tabs hold until the page reloads.
  }
});
