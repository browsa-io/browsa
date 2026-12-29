/** Error classes shared by the browser API client and the captcha client. */

export interface ErrorEnvelope {
  code?: string;
  error?: string;
  message?: string;
  request_id?: string;
}

export class BrowsaError extends Error {
  code?: string;
  requestId?: string;
  status?: number;
  body?: unknown;
  /** NAME_TAKEN: the names that already belong to a saved profile. */
  names?: string[];
  constructor(message: string, opts: { code?: string; requestId?: string; status?: number; body?: unknown } = {}) {
    super(message);
    this.name = "BrowsaError";
    this.code = opts.code;
    this.requestId = opts.requestId;
    this.status = opts.status;
    this.body = opts.body;
    const n = (opts.body as { names?: unknown } | null | undefined)?.names;
    if (Array.isArray(n)) this.names = n as string[];
  }
}
/** @deprecated Renamed to BrowsaError. Kept as an alias for backwards compat; will be removed in a future major. */
export class APIError extends BrowsaError { constructor(...a: ConstructorParameters<typeof BrowsaError>) { super(...a); this.name = "APIError"; } }
export class AuthError extends BrowsaError { constructor(...a: ConstructorParameters<typeof BrowsaError>) { super(...a); this.name = "AuthError"; } }
export class RateLimitError extends BrowsaError {
  retryAfter?: number;
  constructor(msg: string, opts: ConstructorParameters<typeof BrowsaError>[1] & { retryAfter?: number } = {}) {
    super(msg, opts);
    this.name = "RateLimitError";
    this.retryAfter = opts.retryAfter;
  }
}
export class InvalidIDError extends BrowsaError { constructor(...a: ConstructorParameters<typeof BrowsaError>) { super(...a); this.name = "InvalidIDError"; } }
export class NotFoundError extends BrowsaError { constructor(...a: ConstructorParameters<typeof BrowsaError>) { super(...a); this.name = "NotFoundError"; } }
export class TimeoutError extends BrowsaError { constructor(...a: ConstructorParameters<typeof BrowsaError>) { super(...a); this.name = "TimeoutError"; } }

/** Codes of the saved-profile conflicts, see ProfileError. */
export const PROFILE_ERROR_CODES = ["SESSION_OPEN", "EXIT_CHANGING", "PROXY_NOT_COPYABLE", "NOT_A_SAVED_PROFILE", "NO_OPEN_SESSION", "SETTING_FIXED", "EXTENSION_NOT_FOUND", "EXTENSION_LIMIT", "PROFILE_IN_USE", "PROFILE_TRASHED", "PROFILE_NOT_TRASHED", "TRASH_EXPIRED", "TOO_MANY_PROFILES", "PROXY_REQUIRED", "NOT_WINDOWS", "NOT_CHROME_FAMILY", "ALREADY_CURRENT", "INVALID_FINGERPRINT_SEED", "FINGERPRINT_SEED_UNSUPPORTED", "FINGERPRINT_SEED_CONFLICT", "ROBOT_NO_PROFILE"] as const;
export type ProfileErrorCode = typeof PROFILE_ERROR_CODES[number];
/**
 * A saved-profile conflict. `code` is one of:
 * - `SESSION_OPEN` (409): a browser is open on the profile; closeProfile() first, then change its location.
 * - `EXIT_CHANGING` (409): the profile's location is being applied; retry openProfile() in a few seconds.
 * - `PROXY_NOT_COPYABLE` (409): cloneProfile() cannot copy the source's exit; pass `proxy` or `proxyId`.
 * - `NOT_A_SAVED_PROFILE`: the id is not a saved profile.
 * - `NO_OPEN_SESSION` (409): profileLive() needs an open browser; openProfile() first.
 * - `SETTING_FIXED` (400): updateProfile() was asked to change `osType`; it is fixed at creation.
 * - `EXTENSION_NOT_FOUND` (400): an id in `extensions` is not in the library.
 * - `EXTENSION_LIMIT` (400): the library is full (20).
 * - `PROFILE_IN_USE` (409): another automated job (a task, a robot row or a scrape/extract/auto on the profile) is using it.
 *   One automated job per profile at a time; nothing is charged. Retry when the other run ends.
 * - `PROFILE_TRASHED` (409): the profile is in the trash; restoreProfile() first.
 * - `PROFILE_NOT_TRASHED` (409): restoreProfile() on a profile that is not in the trash.
 * - `TRASH_EXPIRED` (410): restoreProfile() after `purge_after`.
 * - `TOO_MANY_PROFILES`: a bulk call named more profiles than it takes.
 * - `PROXY_REQUIRED`: the workspace requires a proxy and none was given.
 * - `INVALID_FINGERPRINT_SEED`, `FINGERPRINT_SEED_UNSUPPORTED`, `FINGERPRINT_SEED_CONFLICT` (400): `fingerprintSeed` outside 1 to 2^53, on a system or engine that cannot take it, or together with `screenResolution`, `cores` or `deviceMemory`.
 * - `ROBOT_NO_PROFILE` (409): robots.signIn() on a robot that runs on a new temporary browser each time.
 * - `NOT_WINDOWS`, `NOT_CHROME_FAMILY`, `ALREADY_CURRENT` (409): upgradeProfileIdentity() on a profile that has no newer identity to move to.
 * It is an APIError, so `instanceof APIError` still matches.
 */
export class ProfileError extends APIError { constructor(...a: ConstructorParameters<typeof BrowsaError>) { super(...a); this.name = "ProfileError"; } }

/**
 * 409 `HELD_BY_HUMAN`: a person is controlling the browser in the live view,
 * so act() and the captcha solve call were refused; nothing was done or
 * charged. Send the call again after `retryAfterS` seconds (1 to 30).
 * It is an APIError, so `instanceof APIError` still matches.
 */
export class HeldByHumanError extends APIError {
  retryAfterS?: number;
  constructor(msg: string, opts: ConstructorParameters<typeof BrowsaError>[1] & { retryAfterS?: number } = {}) {
    super(msg, opts);
    this.name = "HeldByHumanError";
    this.retryAfterS = opts.retryAfterS;
  }
}
