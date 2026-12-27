import type { VcsRef } from "@t3tools/contracts";
import { refSearchMatches } from "@t3tools/shared/git";

import type { IBaseRef } from "./Infrastructure/sourceControlEffects";

type IListedRef = Pick<VcsRef, "name" | "remoteName">;

const nameOnRemote = ({ name, remoteName }: IListedRef): string =>
  remoteName !== undefined && name.startsWith(`${remoteName}/`)
    ? name.slice(remoteName.length + 1)
    : name;

/** Follows `buildBaseRefChoices` in apps/web/src/lib/baseRefChoices.ts. */
export function pairBaseRefs(
  local: readonly IListedRef[],
  remote: readonly IListedRef[],
): IBaseRef[] {
  const paired = new Set<IListedRef>();
  const pairs = local.map(({ name }): IBaseRef => {
    const matches = remote.filter((ref) => nameOnRemote(ref) === name);
    const match = matches.find((ref) => ref.remoteName === "origin") ?? matches[0];
    if (match !== undefined) paired.add(match);
    return { Label: name, Local: name, Remote: match?.name ?? null };
  });
  return [
    ...pairs,
    ...remote
      .filter((ref) => !paired.has(ref))
      .map(({ name }): IBaseRef => ({ Label: name, Local: null, Remote: name })),
  ];
}

/** Follows `filterBaseRefChoices`: the listed refs can be the previous search's. */
export function matchesBaseRef(ref: IBaseRef, query: string): boolean {
  const asked = query.trim();
  return (
    asked === "" ||
    [ref.Label, ref.Local, ref.Remote].some(
      (name) => name !== null && refSearchMatches(name, asked),
    )
  );
}
