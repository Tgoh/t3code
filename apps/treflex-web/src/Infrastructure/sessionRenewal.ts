// @effect-diagnostics globalTimers:off globalDate:off -- Runs outside any Effect runtime.
const RENEW_AFTER_MS = 12 * 60 * 60 * 1_000;
const CHECK_EVERY_MS = 60 * 60 * 1_000;

/**
 * Keeps a page that stays open signed in. The server moves a session's deadline when it answers
 * the session check, which otherwise runs only as a page loads, and a socket can't set a cookie.
 */
export function keepSessionRenewed() {
  let renewedAt = Date.now();
  const check = async () => {
    const now = Date.now();
    if (now - renewedAt < RENEW_AFTER_MS) return;
    const response = await fetch("/api/auth/session").catch(() => null);
    if (response?.ok) renewedAt = now;
  };
  setInterval(() => void check(), CHECK_EVERY_MS);
  // A suspended phone app runs no timers, so coming back checks at once.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void check();
  });
}
