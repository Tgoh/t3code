// client-runtime's labels and errors read gt-i18n's config, which throws until this runs.
import { initializeGT } from "gt-i18n";

await initializeGT({ defaultLocale: "en" });
