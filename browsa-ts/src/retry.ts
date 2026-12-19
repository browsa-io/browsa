// Retry timing shared by every HTTP call: exponential backoff with full jitter,
// at most 2 retries, and the server's Retry-After when it sends one.

/** Retries after the first try. */
export const MAX_RETRIES = 2;
const CAP_MS = 8_000;
/** A Retry-After longer than this is not waited out: the caller gets the answer. */
export const MAX_RETRY_AFTER_MS = 30_000;

/** Full jitter: a random wait up to base * 2^attempt, at most 8 s. */
export function backoffMs(attempt: number, base = 500, random: () => number = Math.random): number {
  return Math.round(random() * Math.min(CAP_MS, base * 2 ** attempt));
}

/** Retry-After in ms: seconds or an HTTP date; null when absent or unreadable. */
export function retryAfterMs(value: string | null | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const v = value.trim();
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v) * 1000);
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}
