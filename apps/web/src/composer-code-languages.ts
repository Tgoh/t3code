import {
  CODE_BLOCK_LANGUAGES as LANGUAGES,
  type CodeBlockLanguage,
  codeLanguageEntry,
} from "@t3tools/client-runtime/composer-editor/code-languages";
import { mSource, msg } from "gt-react";

import type { MessageResolver } from "./i18n/messages";

const TRANSLATED_LABELS: Record<string, string> = {
  "": msg("Plain text"),
  asm: msg("Assembly"),
};

export const CODE_BLOCK_LANGUAGES: readonly CodeBlockLanguage[] = LANGUAGES.map((entry) => ({
  ...entry,
  label: TRANSLATED_LABELS[entry.id] ?? entry.label,
}));

export function codeLanguageLabel(language: string, resolve: MessageResolver = mSource): string {
  const entry = codeLanguageEntry(language);
  if (entry === null) return language;
  return resolve(TRANSLATED_LABELS[entry.id] ?? entry.label);
}
