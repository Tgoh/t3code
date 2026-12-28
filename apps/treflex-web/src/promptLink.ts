import { isAttachmentOnlyBootstrapPrompt } from "@t3tools/shared/composerContextReferences";
import { trimMessageText } from "@t3tools/shared/model";
import {
  buildNewThreadLink,
  PROMPT_LINK_MAX_PROMPT_LENGTH,
  promptLinkAppPath,
  sanitizeLinkedPrompt,
} from "@t3tools/shared/promptLinks";

/** What `openPromptLink` takes for a link that holds a prompt, or null for any other link. */
export function promptLinkPath(href: string): string | null {
  const path = promptLinkAppPath(href, location.origin) ?? promptLinkAppPath(href);
  if (path === null) return null;
  const { pathname, searchParams } = new URL(path, location.origin);
  return pathname === "/new" || searchParams.has("prompt") ? path : null;
}

// Follows promptLinkFor in apps/web/src/components/promptLinks/copyPromptLink.ts.
/** A shareable link to a prompt on the hosted app, or null when the prompt can't be in one. */
export function promptLinkFor(prompt: string): string | null {
  const text = isAttachmentOnlyBootstrapPrompt(prompt) ? "" : trimMessageText(prompt);
  if (text.length > PROMPT_LINK_MAX_PROMPT_LENGTH) return null;
  if (sanitizeLinkedPrompt(text).text.length === 0) return null;
  return buildNewThreadLink({ prompt: text });
}
