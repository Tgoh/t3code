import {
  decodeThirdPartyLicenseManifest,
  type ThirdPartyLicenseEntry,
} from "@t3tools/shared/thirdPartyLicenses";
import { defineEffect, type Effect, implementation } from "treflex";

import { isServerError, serverFailure, serverFetch } from "./serverError";

export type ILicenseEntry = ThirdPartyLicenseEntry;

interface ILicenseNoticesEffect extends Effect {
  $Type: "licenseNotices";
}

export const licenseNoticesEffect = defineEffect<ILicenseNoticesEffect, ILicenseEntry[]>(
  "licenseNotices",
);

const TIMEOUT_MS = 30_000;

// Follows licenseManifestAtom in apps/web/src/components/settings/OpenSourceLicenses.tsx. The
// file is written by thirdPartyLicensesPlugin in vite.config.ts.
export async function readLicenseNotices(signal: AbortSignal): Promise<ILicenseEntry[]> {
  try {
    const response = await serverFetch("/third-party-licenses.json", { signal });
    if (!response.ok)
      throw serverFailure(
        `The license manifest request failed with status ${String(response.status)}.`,
      );
    return [...decodeThirdPartyLicenseManifest(await response.json()).entries];
  } catch (error) {
    if (signal.aborted) throw serverFailure("The license manifest took too long to load.");
    if (isServerError(error)) throw error;
    throw serverFailure(
      error instanceof Error && !(error instanceof SyntaxError) && !(error instanceof TypeError)
        ? error.message
        : "The license manifest could not load.",
      { cause: error },
    );
  }
}

export const licenseNoticesImpl = implementation(licenseNoticesEffect, () =>
  readLicenseNotices(AbortSignal.timeout(TIMEOUT_MS)),
);
