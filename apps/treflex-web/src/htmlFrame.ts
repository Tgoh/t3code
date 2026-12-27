// Follows htmlPreviewFrame in apps/web/src/components/files/FilePreviewPanel.tsx.

const RENEW_BEFORE_EXPIRY_MS = 2 * 60_000;
const MIN_HOLD_MS = 3 * 60_000;
const MAX_HOLD_MS = 60 * 60_000;

/**
 * When a page's signed URL is replaced, shortly before it expires. The limits hold even when this
 * computer's clock is far from the server's, which would otherwise renew at once, forever.
 */
export const htmlRenewAt = (expiresAt: number, now: number): number =>
  Math.min(Math.max(expiresAt - RENEW_BEFORE_EXPIRY_MS, now + MIN_HOLD_MS), now + MAX_HOLD_MS);
