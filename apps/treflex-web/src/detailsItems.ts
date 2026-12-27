import type { IWireClientSettings } from "./Infrastructure/settings";

/**
 * What the details card can show. The ids are stock's, from
 * apps/web/src/components/chat/threadDetailsItems.ts, and are stored in client settings, so never
 * rename one. Stock leaves Git actions off by default.
 */
export const DETAILS_ITEMS = [
  { Id: "environment", Label: "Environment", Default: true },
  { Id: "workspace", Label: "Local checkout or worktree", Default: true },
  { Id: "openIn", Label: "Open in editor", Default: true },
  { Id: "scripts", Label: "Project scripts", Default: true },
  { Id: "branch", Label: "Branch and pull request", Default: true },
  { Id: "gitActions", Label: "Git actions", Default: true },
  { Id: "changes", Label: "Changes", Default: true },
  { Id: "servers", Label: "Servers", Default: true },
  { Id: "lineage", Label: "Lineage", Default: true },
  { Id: "sideChats", Label: "Side chats", Default: true },
  { Id: "tasks", Label: "Agent tasks", Default: false },
  { Id: "usage", Label: "Usage limits", Default: false },
  { Id: "context", Label: "Context window", Default: false },
  { Id: "machineLoad", Label: "Machine load", Default: false },
] as const;

export type IDetailsItem = (typeof DETAILS_ITEMS)[number];
export type IDetailsItemId = IDetailsItem["Id"];
export type IDetailsVisibility = Readonly<Record<IDetailsItemId, boolean>>;

type IItemSettings = Pick<IWireClientSettings, "threadDetailsItems" | "threadDetailsUsageEnabled">;

const NO_CHOICES: IItemSettings = { threadDetailsItems: {}, threadDetailsUsageEnabled: false };

function defaultVisible(item: IDetailsItem, settings: IItemSettings): boolean {
  if (item.Id === "usage" || item.Id === "context") return settings.threadDetailsUsageEnabled;
  // Stock split this out of Environment, so it starts as that was set until changed itself.
  if (item.Id === "workspace") return settings.threadDetailsItems.environment ?? true;
  return item.Default;
}

export function detailsVisibility(settings: IItemSettings | null): IDetailsVisibility {
  const held = settings ?? NO_CHOICES;
  return Object.fromEntries(
    DETAILS_ITEMS.map((item) => [
      item.Id,
      held.threadDetailsItems[item.Id] ?? defaultVisible(item, held),
    ]),
  ) as Record<IDetailsItemId, boolean>;
}

/** Stores only choices that differ from the default, so a later default change reaches the rest. */
export function withDetailsItem(
  settings: IItemSettings | null,
  item: IDetailsItem,
  visible: boolean,
): IWireClientSettings["threadDetailsItems"] {
  const held = settings ?? NO_CHOICES;
  const { [item.Id]: _previous, ...rest } = held.threadDetailsItems;
  const next = visible === defaultVisible(item, held) ? rest : { ...rest, [item.Id]: visible };
  // Changing Environment would otherwise change the workspace row's default with it.
  return item.Id === "environment" && rest.workspace === undefined
    ? { ...next, workspace: held.threadDetailsItems.environment ?? true }
    : next;
}

export const isDefaultVisibility = (visibility: IDetailsVisibility) =>
  DETAILS_ITEMS.every((item) => visibility[item.Id] === item.Default);

export const RESET_DETAILS_ITEMS = {
  threadDetailsItems: {},
  threadDetailsUsageEnabled: false,
} satisfies Partial<IWireClientSettings>;

export type IDetailsDensity = "full" | "compact" | "essential";

/** The card's measured height at each density, 0 until it has been laid out there. */
export interface IDetailsHeights {
  Full: number;
  Compact: number;
}

/** Follows resolveThreadDetailsCardDensity in apps/web/src/components/chat/threadDetailsCardLayout.ts. */
export function detailsDensity(height: number, content: IDetailsHeights): IDetailsDensity {
  if (content.Full === 0 || content.Full <= height) return "full";
  if (content.Compact === 0 || content.Compact <= height) return "compact";
  return "essential";
}
