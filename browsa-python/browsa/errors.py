"""Canonical error envelope from browsa.io:

    { "code": "INVALID_ID", "error": "...", "request_id": "uuid" }

Every error response from the API is wrapped in this shape. The SDK
parses it and raises the most specific subclass of BrowsaError that
matches the HTTP status + envelope code.
"""
from __future__ import annotations
from typing import Any, Optional


class BrowsaError(Exception):
    """Base class for all SDK errors. Always carries the canonical envelope
    fields (code, error, request_id) plus the raw HTTP status so the caller
    can branch on either."""

    def __init__(
        self,
        message: str,
        *,
        code: Optional[str] = None,
        request_id: Optional[str] = None,
        status: Optional[int] = None,
        body: Any = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.request_id = request_id
        self.status = status
        self.body = body
        # NAME_TAKEN: the names that already belong to a saved profile.
        n = body.get("names") if isinstance(body, dict) else None
        self.names = n if isinstance(n, list) else None

    def __str__(self) -> str:
        bits = [super().__str__()]
        if self.code:
            bits.append(f"code={self.code}")
        if self.status:
            bits.append(f"status={self.status}")
        if self.request_id:
            bits.append(f"request_id={self.request_id}")
        return " | ".join(bits)


class APIError(BrowsaError):
    """Any non-2xx response that doesn't match a more specific subclass."""


class AuthError(BrowsaError):
    """401 / 403 — invalid or revoked API key."""


class RateLimitError(BrowsaError):
    """429 — slow down. The server may set Retry-After; check `retry_after`."""

    def __init__(self, *args: Any, retry_after: Optional[float] = None, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self.retry_after = retry_after


class InvalidIDError(BrowsaError):
    """400 INVALID_ID — caller passed a non-UUID job/webhook/key id."""


class NotFoundError(BrowsaError):
    """404 — the resource doesn't exist, was deleted, or belongs to a different workspace."""


class ProfileError(APIError):
    """A saved-profile conflict. ``code`` is one of:

    - ``SESSION_OPEN`` (409): a browser is open on the profile; close it first
      (``close_profile``) before changing its location.
    - ``EXIT_CHANGING`` (409): the profile's location is being applied; retry
      ``open_profile`` in a few seconds.
    - ``PROXY_NOT_COPYABLE`` (409): ``clone_profile`` cannot copy the source's
      exit; pass ``proxy`` or ``proxy_id``.
    - ``NOT_A_SAVED_PROFILE``: the id is not a saved profile.
    - ``NO_OPEN_SESSION`` (409): ``profile_live`` needs an open browser;
      ``open_profile`` first.
    - ``SETTING_FIXED`` (400): ``update_profile`` was asked to change
      ``os_type``; it is fixed at creation.
    - ``EXTENSION_NOT_FOUND`` (400): an id in ``extensions`` is not in the library.
    - ``EXTENSION_LIMIT`` (400): the extension library is full (20).
    - ``PROFILE_IN_USE`` (409): another automated job (a task, a robot row or a
      scrape / extract / auto on the profile) is using it. One automated job
      per profile at a time; nothing is charged. Retry when the other run ends.
    - ``PROFILE_TRASHED`` (409): the profile is in the trash; restore_profile() first.
    - ``PROFILE_NOT_TRASHED`` (409): restore_profile() on a profile that is not in the trash.
    - ``TRASH_EXPIRED`` (410): restore_profile() after ``purge_after``.
    - ``TOO_MANY_PROFILES``: a bulk call named more profiles than it takes.
    - ``PROXY_REQUIRED``: the workspace requires a proxy and none was given.
    - ``INVALID_FINGERPRINT_SEED``, ``FINGERPRINT_SEED_UNSUPPORTED``, ``FINGERPRINT_SEED_CONFLICT`` (400):
      ``fingerprint_seed`` outside 1 to 2**53, on a system or engine that cannot take it, or together with
      ``screen_resolution``, ``cores`` or ``device_memory``.
    - ``ROBOT_NO_PROFILE`` (409): ``robots.sign_in()`` on a robot that runs on a new temporary browser each time.
    - ``NOT_WINDOWS``, ``NOT_CHROME_FAMILY``, ``ALREADY_CURRENT`` (409): ``upgrade_profile_identity()`` on a
      profile that has no newer identity to move to.

    It is an APIError, so ``except APIError`` still catches it."""


PROFILE_ERROR_CODES = (
    "SESSION_OPEN", "EXIT_CHANGING", "PROXY_NOT_COPYABLE", "NOT_A_SAVED_PROFILE", "NO_OPEN_SESSION",
    "SETTING_FIXED", "EXTENSION_NOT_FOUND", "EXTENSION_LIMIT", "PROFILE_IN_USE",
    "PROFILE_TRASHED", "PROFILE_NOT_TRASHED", "TRASH_EXPIRED", "TOO_MANY_PROFILES", "PROXY_REQUIRED",
    "NOT_WINDOWS", "NOT_CHROME_FAMILY", "ALREADY_CURRENT",
    "INVALID_FINGERPRINT_SEED", "FINGERPRINT_SEED_UNSUPPORTED", "FINGERPRINT_SEED_CONFLICT",
    "ROBOT_NO_PROFILE",
)


class HeldByHumanError(APIError):
    """409 HELD_BY_HUMAN: a person is controlling the browser in the live
    view, so ``act`` and the captcha solve call were refused; nothing was done
    or charged. Send the call again after ``retry_after_s`` seconds (1 to 30).

    It is an APIError, so ``except APIError`` still catches it."""

    @property
    def retry_after_s(self) -> Optional[int]:
        return self.body.get("retry_after_s") if isinstance(self.body, dict) else None


class TimeoutError(BrowsaError):  # noqa: A001 — shadows builtin intentionally
    """Local: the SDK timed out waiting on a long-poll or socket read."""


class CreateTimeoutError(TimeoutError):
    """A call that creates a browser got no answer, even after the repeats. The
    server may have made the browser: list your browsers and stop any you did
    not get an id for. ``code`` is CREATE_TIMEOUT."""

    def __init__(self, message: str) -> None:
        super().__init__(message, code="CREATE_TIMEOUT")


def from_response(status: int, body: Any) -> BrowsaError:
    """Build the most-specific subclass given a raw response."""
    code = None
    error = None
    request_id = None
    if isinstance(body, dict):
        code = body.get("code")
        error = body.get("error") or body.get("message")
        request_id = body.get("request_id")
    message = error or f"HTTP {status}"

    if status == 401 or code in ("UNAUTHORIZED", "INVALID_API_KEY"):
        cls = AuthError
    elif status == 429 or code == "RATE_LIMIT":
        cls = RateLimitError
    elif status == 400 and code == "INVALID_ID":
        cls = InvalidIDError
    elif code == "HELD_BY_HUMAN":
        cls = HeldByHumanError
    elif code in PROFILE_ERROR_CODES:
        cls = ProfileError
    elif status == 404 or code == "NOT_FOUND":
        cls = NotFoundError
    else:
        cls = APIError

    return cls(message, code=code, request_id=request_id, status=status, body=body)
