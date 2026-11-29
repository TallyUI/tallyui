/** ADR-096 item 7: the client never renews a token within 10 minutes (the longest overlap) of the renew that issued it. */
export const RENEW_MIN_MS = 10 * 60_000;
/** ADR-096 item 7: renews are at most 24 hours apart. */
export const RENEW_MAX_MS = 24 * 60 * 60_000;
/** ADR-096 item 7: a renew with no answer is retried 30 to 50 seconds after it was sent; TallyUI's choice is 40. */
export const RENEW_RETRY_MS = 40_000;
/** How long after a successful renew the next one is due: half the time left to `expiresAt`, clamped to [RENEW_MIN_MS, RENEW_MAX_MS]. An unparseable `expiresAt` gives RENEW_MAX_MS. */
export function nextRenewDelay(expiresAt: string, now: number): number {
  const expiry = Date.parse(expiresAt);
  return Number.isNaN(expiry) ? RENEW_MAX_MS : Math.min(RENEW_MAX_MS, Math.max(RENEW_MIN_MS, Math.floor((expiry - now) / 2)));
}
