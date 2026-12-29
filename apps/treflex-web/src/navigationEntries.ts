import type { OPTIONAL_NAVIGATION_ENTRIES } from "@t3tools/client-runtime/navigation-entries";

export interface INavigationEntry {
  Id: (typeof OPTIONAL_NAVIGATION_ENTRIES)[number];
  Label: string;
}

/** The sidebar's links that can be hidden. Stock's third, Usage, has no link in this sidebar. */
export const NAVIGATION_ENTRIES: readonly INavigationEntry[] = [
  { Id: "pullRequests", Label: "Pull requests" },
  { Id: "issues", Label: "Issues" },
];

export const shownNavigation = (hidden: readonly string[]): INavigationEntry[] =>
  NAVIGATION_ENTRIES.filter(({ Id }) => !hidden.includes(Id));

/** Entries this client doesn't offer keep the choice stock stored for them. */
export const showNavigation = (
  hidden: readonly string[],
  ids: readonly INavigationEntry["Id"][],
  shown: boolean,
): string[] => {
  const others = hidden.filter((held) => !ids.some((id) => id === held));
  return shown ? others : [...others, ...ids];
};
