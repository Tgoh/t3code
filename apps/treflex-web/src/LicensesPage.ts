import { action, attempt, type Entity, open, type OpenGenerator } from "treflex";
import { createProvider } from "treflex-solid";

import { type ILicenseEntry, licenseNoticesEffect } from "./Infrastructure/licenses";
import { ServerError } from "./Infrastructure/serverError";

/** The Open source licenses page's read, which `showView` makes as the page opens and removes as it closes. */
export interface ILicensesPage extends Entity<ILicensesPage> {
  Entries: ILicenseEntry[] | null;
  /** Why the last read failed. */
  Failure: string | null;
}

export function getDefaultLicensesPage(): Omit<ILicensesPage, "$Id"> {
  return { Entries: null, Failure: null };
}

export const loadLicenses = action(
  function* loadLicenses(draft: ILicensesPage): OpenGenerator {
    const [failure, entries] = yield* attempt(open(licenseNoticesEffect()), ServerError);
    if (!failure) draft.Entries = entries;
    draft.Failure = failure?.message ?? null;
  },
  { whileRunning: "restart" },
);

export default createProvider<ILicensesPage>("LicensesPage");
