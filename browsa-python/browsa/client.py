"""Sync and async REST clients for browsa.io.

Zero third-party deps — uses urllib + asyncio + stdlib json. The SDK ships
as a single small wheel with no transitive dependency surface, which means
agencies running it inside locked-down LLM agent environments don't have to
think about wheelhouse builds, version conflicts, or supply-chain audits.

If we ever need streaming we can adopt httpx + sse-starlette gracefully —
this stays pure-stdlib until then.
"""
from __future__ import annotations

import asyncio
import base64
import http.client
import json
import os
import random
import socket
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import warnings
from typing import Any, AsyncIterator, Iterable, Iterator, List, Optional, Union

from . import errors
from .types import (
    CaptchaSolveResult, Job, JobFile, JobStatus, LLMKey, Models, Proxy, ProxyNetwork, Recipe, RecipeRun, RecipeVersion,
    Robot, RobotAlert, RobotRun, Schedule, Secret, Session, Webhook,
)
from ._version import __version__


def _put_waits(body: dict, wait_until: Optional[str], wait_for: Optional[str],
               wait_for_response: Optional[dict]) -> None:
    """Add the optional page-ready wait fields to a quick request body."""
    if wait_until is not None: body["wait_until"] = wait_until
    if wait_for is not None: body["wait_for"] = wait_for
    if wait_for_response is not None: body["wait_for_response"] = wait_for_response

DEFAULT_BASE_URL = "https://browsa.io"
# Browser connections (CDP over WebSocket) have a host of their own that no
# CDN sits in front of. The API's cdp_http / cdp_url always win; this is only
# the fallback connect() builds when an agent carries no CDP address.
# wss://browsa.io/api/v1/cdp/... keeps working.
DEFAULT_CDP_BASE_URL = "https://cdp.browsa.io"
DEFAULT_TIMEOUT = 30.0
DEFAULT_POLL_INTERVAL = 2.0  # seconds between job-status polls
MAX_RETRIES = 2
MAX_RETRY_AFTER_S = 30.0


def backoff_s(attempt: int, base: float = 0.5, rnd: Any = random.random) -> float:
    """Full jitter: a random wait up to base * 2^attempt, at most 8 s."""
    return rnd() * min(8.0, base * 2 ** attempt)


def create_timeout_error(path: str, seconds: float, tries: int, hint: Optional[str] = None) -> "errors.CreateTimeoutError":
    """The create call got no answer: the server may have made the browser."""
    return errors.CreateTimeoutError(
        f"The create call ({path}) got no answer in {seconds:g}s after {tries} {'try' if tries == 1 else 'tries'}, "
        "and the browser may have been created anyway (and charged). Before you try again, list your browsers "
        "(client.list_identities(), or 'browsa browser list') and stop any you did not get an id for."
        + (f" {hint}" if hint else "")
        + " To allow more time, pass timeout= on this call or create_timeout= on the client.")
USER_AGENT = f"browsa-python/{__version__}"


def user_agent(suffix: Optional[str] = None) -> str:
    """The User-Agent the client sends: ``browsa-python/<version>``, then the
    suffix an integration adds (``langchain-browsa/0.1.2``). The API counts
    calls per client and version from it; nothing else is read from it."""
    extra = " ".join(str(suffix or "").split())[:80]
    return f"{USER_AGENT} {extra}" if extra else USER_AGENT


def _llm_key_path(llm_key_id: str) -> str:
    return "/v1/llm-keys/" + urllib.parse.quote(str(llm_key_id), safe="")


def _q(segment: str) -> str:
    """One URL path segment, escaped."""
    return urllib.parse.quote(str(segment), safe="")


class _Transport:
    """Internal sync HTTP transport. Splits request → response → error parsing
    so the same logic can be reused by AsyncClient via run_in_executor."""

    def __init__(self, api_key: str, base_url: str, timeout: float, user_agent_suffix: Optional[str] = None,
                 create_timeout: Optional[float] = None, retries: int = MAX_RETRIES,
                 sleep: Any = time.sleep) -> None:
        self.create_timeout = create_timeout
        self.retries = max(0, min(MAX_RETRIES, retries))
        self.sleep = sleep
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.user_agent = user_agent(user_agent_suffix)

    def request(self, method: str, path: str, *, timeout: Optional[float] = None,
                extra_headers: Optional[dict] = None, retries: Optional[int] = None,
                hint: Optional[str] = None, **kw: Any) -> Any:
        """One call with a deadline. GET and DELETE are repeated after a timeout,
        a reset connection, a 429 or a gateway 502/503/504 (at most 2 repeats,
        jittered backoff). A POST with an Idempotency-Key is repeated with the same
        key; any other POST is sent once. A create that gets no answer raises
        CreateTimeoutError: the browser may exist."""
        m = method.upper()
        keyed = m == "POST" and bool((extra_headers or {}).get("Idempotency-Key"))
        safe = m in ("GET", "DELETE")
        limit = min(self.retries, MAX_RETRIES if retries is None else retries) if (safe or keyed) else 0
        if keyed and timeout is None and self.create_timeout is not None:
            timeout = self.create_timeout
        for attempt in range(limit + 1):
            try:
                return self._send(method, path, timeout=timeout, extra_headers=extra_headers, **kw)
            except errors.BrowsaError as e:
                if keyed and getattr(e, "not_sent", False):
                    raise  # nothing was sent: no retry, no "may have been created"
                no_answer = isinstance(e, errors.TimeoutError) or (e.status is None and e.code is None)
                again = attempt < limit and (
                    no_answer
                    or (isinstance(e, errors.RateLimitError))
                    or (safe and e.status in (502, 503, 504) and e.code is None)
                    or (keyed and e.status == 409 and e.code == "IDEMPOTENCY_CONFLICT"))
                after = getattr(e, "retry_after", None)
                if again and after is not None and after > MAX_RETRY_AFTER_S:
                    again = False
                if again:
                    # a conflict means the first try is still being carried out: give it time
                    self.sleep(after if after is not None else 2.0 * (attempt + 1) if e.status == 409 else backoff_s(attempt))
                    continue
                if keyed and no_answer:
                    raise create_timeout_error(path, timeout if timeout is not None else self.timeout, attempt + 1, hint) from e
                raise

    def _send(
        self,
        method: str,
        path: str,
        *,
        body: Any = None,
        query: Optional[dict] = None,
        timeout: Optional[float] = None,
        extra_headers: Optional[dict] = None,
        raw: bool = False,
        file: Optional[tuple] = None,
        parts: Optional[list] = None,
    ) -> Any:
        """``file=(field, filename, bytes)`` sends a multipart/form-data
        upload instead of a JSON body; ``parts=[(field, filename or None, bytes), ...]``
        sends several parts (a part without a filename is a plain field). raw=True returns the response body as bytes whatever its
        Content-Type (file downloads: a .json output file stays bytes)."""
        url = f"{self.base_url}{path}"
        if query:
            url = f"{url}?{urllib.parse.urlencode({k: v for k, v in query.items() if v is not None})}"

        data = None
        headers = {
            "X-API-Key": self.api_key,
            "Accept": "*/*" if raw else "application/json",
            "User-Agent": self.user_agent,
        }
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        if file is not None:
            parts = [file]
        if parts is not None:
            boundary = "browsa" + uuid.uuid4().hex
            data = b""
            for field, filename, content in parts:
                disp = f'form-data; name="{field}"'
                if filename is not None:
                    safe_name = str(filename).replace('"', "").replace("\r", "").replace("\n", "")
                    disp += f'; filename="{safe_name}"'
                ctype = "application/octet-stream" if filename is not None else "application/json"
                data += (f"--{boundary}\r\nContent-Disposition: {disp}\r\nContent-Type: {ctype}\r\n\r\n"
                         ).encode("utf-8") + bytes(content) + b"\r\n"
            data += f"--{boundary}--\r\n".encode("utf-8")
            headers["Content-Type"] = f"multipart/form-data; boundary={boundary}"
        if extra_headers:
            # Caller-provided headers (e.g. Idempotency-Key) take priority
            # but never overwrite auth — silently drop X-API-Key overrides.
            for k, v in extra_headers.items():
                if k.lower() in ("x-api-key", "authorization"):
                    continue
                if v is not None:
                    headers[k] = str(v)

        req = urllib.request.Request(url, method=method.upper(), headers=headers, data=data)
        eff_timeout = timeout if timeout is not None else self.timeout

        try:
            with urllib.request.urlopen(req, timeout=eff_timeout) as resp:
                data_bytes = resp.read()
                if raw:
                    return data_bytes
                ctype = (resp.headers.get("Content-Type") or "").lower()
                if not data_bytes:
                    return None
                if "application/json" in ctype:
                    return json.loads(data_bytes)
                # Some endpoints (CSV/NDJSON export) return raw bytes.
                return data_bytes
        except urllib.error.HTTPError as e:
            try:
                err_body = json.loads(e.read())
            except Exception:
                err_body = {"error": e.reason or str(e), "code": None, "request_id": None}
            retry_after = None
            try:
                ra = e.headers.get("Retry-After") if e.headers else None
                if ra:
                    retry_after = float(ra)
            except Exception:
                pass
            if e.code == 429:
                raise errors.RateLimitError(
                    err_body.get("error") or "rate limited",
                    code=err_body.get("code"),
                    request_id=err_body.get("request_id"),
                    status=e.code,
                    body=err_body,
                    retry_after=retry_after,
                )
            raise errors.from_response(e.code, err_body)
        except urllib.error.URLError as e:
            # A connect timeout arrives wrapped in URLError.
            if isinstance(e.reason, (socket.timeout, TimeoutError)):
                raise errors.TimeoutError(f"request timed out after {eff_timeout}s") from e
            err = errors.BrowsaError(f"network error: {e}")
            # certificate, name lookup and refused connection fail before any request is sent
            err.not_sent = isinstance(e.reason, (ssl.SSLCertVerificationError, socket.gaierror, ConnectionRefusedError))
            raise err from e
        except (socket.timeout, TimeoutError) as e:
            # A read timeout is raised bare by http.client, not as URLError.
            # (socket.timeout is TimeoutError itself from Python 3.10.)
            raise errors.TimeoutError(f"request timed out after {eff_timeout}s") from e
        except (http.client.HTTPException, OSError) as e:
            # Connection reset or closed mid-response.
            raise errors.BrowsaError(f"network error: {e}") from e


_STOP_REASON_TEXT = {
    "stopped": "it was stopped",
    "ttl_reached": "it reached the end of its time",
    "out_of_credits": "the workspace ran out of credits",
    "budget_reached": "it reached its spending limit",
    "idle": "it sat idle for too long",
    "max_runtime": "it reached the longest run time allowed",
}


def _cdp_retryable(e: Exception) -> bool:
    """Network errors, 502/503/504 and 409 AGENT_NOT_RUNNING (still starting)."""
    if not isinstance(e, errors.BrowsaError):
        return False
    return e.status is None or e.status in (502, 503, 504) or (e.status == 409 and e.code == "AGENT_NOT_RUNNING")


def _major_minor(v: Any) -> str:
    return ".".join(str(v).split(".")[:2])


def _firefox_mismatch(pinned: Any, have: Any) -> str:
    """Why the installed Playwright is not the one the Firefox family pins, or ''."""
    if pinned and have and _major_minor(pinned) != _major_minor(have):
        return (f"Playwright {have} is installed but the Firefox family needs {_major_minor(pinned)}.x "
                f"(pip install 'playwright=={_major_minor(pinned)}.*')")
    return ""


def _installed_playwright() -> Optional[str]:
    try:
        from importlib.metadata import version
        return version("playwright")
    except Exception:
        return None


def _cdp_delay(i: int) -> float:
    """0.5 s doubling to 8 s, minus up to a quarter of jitter (never above the cap)."""
    return min(8.0, 0.5 * 2 ** i) * (1 - 0.25 * random.random())


def _not_running(agent_id: str, agent: dict) -> errors.BrowsaError:
    why = _STOP_REASON_TEXT.get(agent.get("stop_reason") or "", f"its status is {agent.get('status')}")
    return errors.APIError(
        f"Phantom browser {agent_id} is no longer running ({why}), so it was not reconnected",
        code="AGENT_NOT_RUNNING", status=409,
        body={"status": agent.get("status"), "stop_reason": agent.get("stop_reason")},
    )


def _connect_failed(agent_id: str, k: int, e: Exception) -> errors.BrowsaError:
    """After a drop, the connect itself kept failing: the browser is gone, or still running but unreachable."""
    if isinstance(e, errors.BrowsaError) and (e.status == 404 or e.code == "AGENT_NOT_RUNNING"):
        return errors.APIError(
            f"Phantom browser {agent_id} is gone (closed or expired), so it was not reconnected. "
            "Open a new browser with create_agent().", code="AGENT_NOT_RUNNING", status=409)
    return errors.BrowsaError(
        f"Phantom browser {agent_id} is still running but could not be reached after {k} tries ({e}). "
        "Check your network, then call with_reconnect again.", code="BROWSER_UNREACHABLE")


def _reconnect_limit(agent_id: str, n: int, max_reconnects: int) -> errors.BrowsaError:
    return errors.BrowsaError(
        f"The connection to Phantom browser {agent_id} was cut {n + 1} times; gave up after "
        f"{max_reconnects} reconnects. The browser is still running.",
        code="RECONNECT_LIMIT",
    )


def _close_browser(browser: Any) -> None:
    """Disconnect from the Phantom browser (it keeps running) and stop our Playwright driver."""
    try:
        browser.close()
    except Exception:
        pass
    pw = getattr(browser, "_browsa_pw", None)
    if pw is not None:
        try:
            pw.stop()
        except Exception:
            pass


async def _aclose_browser(browser: Any) -> None:
    try:
        await browser.close()
    except Exception:
        pass
    pw = getattr(browser, "_browsa_pw", None)
    if pw is not None:
        try:
            await pw.stop()
        except Exception:
            pass


_UNSET: Any = object()


class Robots:
    """``client.robots``: saved browser jobs over recipes, run on demand, on a
    schedule or from the API. A row costs the recipe's price_credits; failed
    rows are free.

    ``settings`` is ``{"model": {"llm", "llm_key_id"?}, "proxy": {"network":
    "datacenter" | "residential", "country"?} or {"proxy_id"}, "browser":
    {"os": "mac" | "windows" | "linux", "screen": "1920x1080"}, "secrets":
    ["GITHUB_LOGIN", ...]}``; a missing or None part is Auto (no secrets).
    ``secrets`` names the workspace secrets (names or ids) every row may
    type. ``schedule`` is ``{"interval_seconds": 86400, "at": "09:00",
    "weekday": 1, "tz": "Europe/Paris"}``.
    """

    def __init__(self, t: _Transport) -> None:
        self._t = t

    @staticmethod
    def _path(robot_id: str, rest: str = "") -> str:
        return f"/v1/robots/{_q(robot_id)}{rest}"

    def create(
        self,
        *,
        name: str,
        from_job_id: Optional[str] = None,
        recipe_id: Optional[str] = None,
        description: Optional[str] = None,
        inputs: Optional[List[dict]] = None,
        schedule: Optional[dict] = None,
        destinations: Optional[List[dict]] = None,
        monitors: Optional[List[dict]] = None,
        profile_id: Optional[str] = None,
        settings: Optional[dict] = None,
    ) -> Robot:
        """POST /v1/robots from a task run recorded with ``record_recipe=True``
        (``from_job_id``) or from a recipe (``recipe_id``). ``inputs``: one
        dict per row, up to 500.

        profile_id: run on a saved profile of this workspace. A robot run
        needs the profile closed: with a browser open on it, or another
        automated job using it, the row fails with ``profile_in_use`` and is
        not charged."""
        body = {k: v for k, v in {
            "name": name, "from_job_id": from_job_id, "recipe_id": recipe_id,
            "description": description, "inputs": inputs, "schedule": schedule,
            "destinations": destinations, "monitors": monitors,
            "profile_id": profile_id, "settings": settings,
        }.items() if v is not None}
        return Robot.from_response(self._t.request("POST", "/v1/robots", body=body))

    def list(self, *, limit: Optional[int] = None) -> List[Robot]:
        """GET /v1/robots, newest first."""
        body = self._t.request("GET", "/v1/robots", query={"limit": limit}) or {}
        return [Robot.from_response(r) for r in body.get("robots") or []]

    def get(self, robot_id: str) -> Robot:
        """GET /v1/robots/:id with health and the last run."""
        return Robot.from_response(self._t.request("GET", self._path(robot_id)))

    def update(
        self,
        robot_id: str,
        *,
        name: Any = _UNSET,
        description: Any = _UNSET,
        inputs: Any = _UNSET,
        schedule: Any = _UNSET,
        destinations: Any = _UNSET,
        monitors: Any = _UNSET,
        profile_id: Any = _UNSET,
        settings: Any = _UNSET,
        from_job_id: Any = _UNSET,
        recipe_id: Any = _UNSET,
    ) -> Robot:
        """PATCH /v1/robots/:id. Only the fields you pass change. None clears
        ``schedule``, ``profile_id`` and ``settings`` (every part Auto, no
        secrets). ``from_job_id`` re-records the robot. ``profile_id`` is a
        saved profile of this workspace; it must be closed when a run starts,
        else the row fails with ``profile_in_use``.

        ``settings`` changes only the parts you pass: ``settings={"proxy":
        {"network": "residential"}}`` keeps the robot's model, browser and
        secrets. The API replaces the whole settings object, so the SDK reads
        the robot first and sends its current settings with your parts over
        them (one extra GET). A part set to None goes back to Auto;
        ``{"secrets": []}`` removes every secret."""
        fields = {
            "name": name, "description": description, "inputs": inputs, "schedule": schedule,
            "destinations": destinations, "monitors": monitors, "profile_id": profile_id,
            "settings": settings, "from_job_id": from_job_id, "recipe_id": recipe_id,
        }
        body = {k: v for k, v in fields.items() if v is not _UNSET}
        if isinstance(settings, dict):
            body["settings"] = self._merged_settings(robot_id, settings)
        return Robot.from_response(self._t.request("PATCH", self._path(robot_id), body=body))

    def _merged_settings(self, robot_id: str, parts: dict) -> dict:
        """The robot's current settings with ``parts`` over them, key by key.
        PATCH /v1/robots/:id replaces settings whole, so sending only the
        given parts would drop the others (settings.secrets among them)."""
        current = self._t.request("GET", self._path(robot_id)) or {}
        cur = current.get("settings") if isinstance(current, dict) else None
        merged = dict(cur) if isinstance(cur, dict) else {}
        merged.update(parts)
        return merged

    def delete(self, robot_id: str) -> None:
        """DELETE /v1/robots/:id. Past runs stay as billing history."""
        self._t.request("DELETE", self._path(robot_id))

    def run(self, robot_id: str, *, inputs: Optional[List[dict]] = None) -> RobotRun:
        """POST /v1/robots/:id/run. ``inputs`` replaces the saved rows for this
        run only. Returns the queued run; see robot_runs.wait."""
        body = {"inputs": inputs} if inputs is not None else {}
        return RobotRun.from_response(self._t.request("POST", self._path(robot_id, "/run"), body=body))

    def pause(self, robot_id: str) -> Robot:
        return Robot.from_response(self._t.request("POST", self._path(robot_id, "/pause")))

    def resume(self, robot_id: str) -> Robot:
        """POST /v1/robots/:id/resume. A robot waiting for a sign-in
        (``waiting_for == "sign_in"``) also runs again the rows the sign-out
        stopped, at the normal price: that run is ``robot.run``. Any other
        robot is only resumed (``run`` is None)."""
        return Robot.from_response(self._t.request("POST", self._path(robot_id, "/resume")))

    def sign_in(self, robot_id: str, *, initial_url: Optional[str] = None) -> dict:
        """POST /v1/robots/:id/sign-in: open the robot's saved profile so a
        person can sign in again. Same rules and charge as opening a session
        on the profile; a browser already open is answered as it is.
        ``live_url`` in the answer is a single-use live link: sign in there,
        then call resume(). ProfileError ROBOT_NO_PROFILE (409) when the robot
        has no saved profile."""
        body = {"initial_url": initial_url} if initial_url else {}
        return self._t.request("POST", self._path(robot_id, "/sign-in"), body=body)

    def runs(self, robot_id: str, *, limit: Optional[int] = None) -> List[RobotRun]:
        """GET /v1/robots/:id/runs, newest first (rows come with robot_runs.get)."""
        body = self._t.request("GET", self._path(robot_id, "/runs"), query={"limit": limit}) or {}
        return [RobotRun.from_response(r) for r in body.get("runs") or []]

    def alerts(self, robot_id: str, *, limit: Optional[int] = None) -> List[RobotAlert]:
        """GET /v1/robots/:id/alerts: what the monitors caught, newest first."""
        body = self._t.request("GET", self._path(robot_id, "/alerts"), query={"limit": limit}) or {}
        return [RobotAlert.from_response(a) for a in body.get("alerts") or []]

    def mark_alerts_read(self, robot_id: str) -> None:
        """POST /v1/robots/:id/alerts/read: alerts_unread goes to 0."""
        self._t.request("POST", self._path(robot_id, "/alerts/read"))


class RobotRuns:
    """``client.robot_runs``: one run of a robot, with a row per input."""

    def __init__(self, t: _Transport) -> None:
        self._t = t

    def get(self, run_id: str) -> RobotRun:
        """GET /v1/robot-runs/:id with rows."""
        return RobotRun.from_response(self._t.request("GET", f"/v1/robot-runs/{_q(run_id)}"))

    def wait(self, run_id: str, *, timeout: float = 600.0, poll: float = 3.0) -> RobotRun:
        """Poll get() until the run is completed, partial or failed."""
        deadline = time.monotonic() + timeout
        while True:
            run = self.get(run_id)
            if run.done:
                return run
            if time.monotonic() + poll > deadline:
                raise errors.TimeoutError(f"robot run {run_id} still {run.status} after {timeout}s")
            time.sleep(poll)

    def export(self, run_id: str, *, format: str = "csv", items: Optional[int] = None) -> Any:
        """GET /v1/robot-runs/:id/export. CSV (default) comes back as a str,
        JSON as a dict with ``rows``. ``items`` caps list items per CSV cell
        (default 5, up to 50)."""
        out = self._t.request("GET", f"/v1/robot-runs/{_q(run_id)}/export",
                              query={"format": format, "items": items})
        if isinstance(out, (bytes, bytearray)):
            text = out.decode("utf-8")
            return json.loads(text) if format == "json" else text
        return out


def _secret_path(id_or_name: str, rest: str = "") -> str:
    return f"/v1/secrets/{_q(id_or_name)}{rest}"


class Secrets:
    """``client.secrets``: the workspace vault for what an agent may type but
    must never read: site logins (``type="login"``: username, password and
    an optional one-time-code seed), one-time-code seeds (``"totp"``) and
    plain values such as API keys (``"value"``). Values are write-only; no
    call returns one.

    Use a secret by attaching it, by name or id, in ``secret_ids`` on
    create_task / run_task / auto / create_schedule / run_recipe /
    send_message (or a robot's ``settings["secrets"]``), and refer to it in
    the task text: ``secrets.NAME`` (the value, or a login's username and
    password as the page needs), ``secrets.NAME.username``,
    ``secrets.NAME.password``, ``secrets.NAME.totp`` (the current one-time
    code). Attachment is explicit: a reference to a secret that is not in
    ``secret_ids`` is 400 SECRET_NOT_ATTACHED, an unknown name 400
    SECRET_NOT_FOUND. The older ``{{secret:NAME}}`` and ``%NAME%`` forms
    still work. A secret is typed only on its ``origins``.

    Values may be sent plain (over TLS). To seal them on your side instead,
    fetch keypair() and send ``sealed_<field>`` with ``keypair_id`` as extra
    keyword arguments of create() / update() (RFC 9180 HPKE base mode; the
    SDK adds no crypto dependency, so bring your own HPKE library).

    Changing secrets needs a key with the ``secrets:write`` scope (403
    KEY_SCOPE_REQUIRED otherwise) or, from the dashboard, an owner or admin.
    """

    def __init__(self, t: _Transport) -> None:
        self._t = t

    def list(self) -> List[Secret]:
        """GET /v1/secrets: every secret of the workspace with ``used_by``.
        The workspace limit is on ``list_page()["limit"]``."""
        return self.list_page()["secrets"]

    def list_page(self) -> dict:
        """GET /v1/secrets as ``{"secrets": [Secret], "limit": int}``."""
        body = self._t.request("GET", "/v1/secrets") or {}
        return {"secrets": [Secret.from_response(s) for s in body.get("secrets") or []],
                "limit": body.get("limit")}

    def get(self, id_or_name: str) -> Secret:
        """GET /v1/secrets/:id_or_name with ``used_by``."""
        return Secret.from_response(self._t.request("GET", _secret_path(id_or_name)))

    def create(
        self,
        name: str,
        type: str,
        origins: List[str],
        *,
        description: Optional[str] = None,
        username: Optional[str] = None,
        password: Optional[str] = None,
        value: Optional[str] = None,
        totp_secret: Optional[str] = None,
        digits: Optional[int] = None,
        algorithm: Optional[str] = None,
        period: Optional[int] = None,
        totp_code: Optional[str] = None,
        allow_any_origin: Optional[bool] = None,
        **extra: Any,
    ) -> Secret:
        """POST /v1/secrets. ``name`` is ``[A-Z0-9_]`` (lower case is
        upper-cased). ``type``: ``"login"`` (username + password, optional
        totp_secret), ``"totp"`` (value or totp_secret: a base32 seed or an
        otpauth:// URI) or ``"value"`` (value, one line). ``origins``:
        where it may be typed, e.g. ``["github.com"]`` (it and its
        subdomains) or ``["https://app.example.com"]``; ``["*"]`` only with
        ``allow_any_origin=True``. ``totp_code``: the code your
        authenticator shows now, checked before anything is saved.
        ``description`` is shown to the model: say what it is for, never the
        value. Sealed fields (``sealed_password=..., keypair_id=...``) go in
        as extra keyword arguments."""
        body: dict = {"name": name, "type": type, "origins": list(origins)}
        for k, v in {
            "description": description, "username": username, "password": password,
            "value": value, "totp_secret": totp_secret, "digits": digits,
            "algorithm": algorithm, "period": period, "totp_code": totp_code,
            "allow_any_origin": allow_any_origin,
        }.items():
            if v is not None:
                body[k] = v
        body.update({k: v for k, v in extra.items() if v is not None})
        return Secret.from_response(self._t.request("POST", "/v1/secrets", body=body))

    def update(
        self,
        id_or_name: str,
        *,
        description: Optional[str] = None,
        origins: Optional[List[str]] = None,
        username: Optional[str] = None,
        password: Optional[str] = None,
        value: Optional[str] = None,
        totp_secret: Optional[str] = None,
        digits: Optional[int] = None,
        algorithm: Optional[str] = None,
        period: Optional[int] = None,
        totp_code: Optional[str] = None,
        allow_any_origin: Optional[bool] = None,
        **extra: Any,
    ) -> Secret:
        """PATCH /v1/secrets/:id_or_name. Only the fields you pass change;
        the name and type are fixed. ``totp_secret=""`` removes a login's
        one-time-code seed."""
        body: dict = {}
        for k, v in {
            "description": description, "origins": list(origins) if origins is not None else None,
            "username": username, "password": password, "value": value,
            "totp_secret": totp_secret, "digits": digits, "algorithm": algorithm,
            "period": period, "totp_code": totp_code, "allow_any_origin": allow_any_origin,
        }.items():
            if v is not None:
                body[k] = v
        body.update({k: v for k, v in extra.items() if v is not None})
        return Secret.from_response(self._t.request("PATCH", _secret_path(id_or_name), body=body))

    def delete(self, id_or_name: str, *, force: bool = False) -> dict:
        """DELETE /v1/secrets/:id_or_name -> ``{"deleted": True, "id", "name"}``.

        A secret a robot or schedule uses is not deleted: APIError with code
        ``SECRET_IN_USE`` (409) whose ``err.body["used_by"]`` lists them.
        ``force=True`` deletes it anyway (robots keep the name and warn,
        schedules fail their next run with SECRET_MISSING)."""
        query = {"force": "1"} if force else None
        return self._t.request("DELETE", _secret_path(id_or_name), query=query) or {}

    def import_env(
        self,
        env: str,
        origins: List[str],
        *,
        description: Optional[str] = None,
        on_conflict: Optional[str] = None,
        allow_any_origin: Optional[bool] = None,
    ) -> dict:
        """POST /v1/secrets/import: every ``NAME=value`` line of a .env text
        becomes a ``value`` secret typed only on ``origins``. ``on_conflict``:
        ``"fail"`` (default: nothing is written when one name exists),
        ``"skip"`` or ``"overwrite"``. One transaction, at most 100 lines.
        Returns ``{"secrets": [Secret], "created": int, "updated": int,
        "skipped": [names]}``."""
        body: dict = {"env": env, "origins": list(origins)}
        if description is not None:
            body["description"] = description
        if on_conflict is not None:
            body["on_conflict"] = on_conflict
        if allow_any_origin is not None:
            body["allow_any_origin"] = allow_any_origin
        out = self._t.request("POST", "/v1/secrets/import", body=body) or {}
        out = dict(out) if isinstance(out, dict) else {}
        out["secrets"] = [Secret.from_response(s) for s in out.get("secrets") or []]
        return out

    def usage(self, id_or_name: str, *, limit: Optional[int] = None,
              cursor: Optional[str] = None) -> dict:
        """GET /v1/secrets/:id_or_name/usage, newest first: ``{"usage":
        [{"job_id", "origin", "action": "typed" | "totp" | "blocked",
        "source", "at", ...}], "next_cursor"}``. Pass ``next_cursor`` back as
        ``cursor`` for older rows; it is None on the last page. ``limit`` up
        to 500 (default 100)."""
        return self._t.request("GET", _secret_path(id_or_name, "/usage"),
                               query={"limit": limit, "cursor": cursor}) or {}

    def keypair(self) -> dict:
        """GET /v1/secrets/keypair: the server's current HPKE public key for
        sealing values on your side (``id``, ``public_key``, ``suite``,
        ``info_prefix``, ``use_until``). Optional: plain values over TLS are
        accepted too."""
        return self._t.request("GET", "/v1/secrets/keypair") or {}


class _AsyncWrap:
    """Runs each method of a sync namespace in a worker thread."""

    def __init__(self, inner: Any) -> None:
        self._inner = inner

    def __getattr__(self, name: str) -> Any:
        fn = getattr(self._inner, name)
        if not callable(fn):
            return fn

        async def call(*a: Any, **kw: Any) -> Any:
            return await asyncio.to_thread(fn, *a, **kw)

        call.__name__ = name
        call.__doc__ = fn.__doc__
        return call


KEYS_URL = "https://app.browsa.io/dashboard/keys"


def resolve_api_key(api_key: Optional[str] = None) -> str:
    """The key to use: the argument, or ``BROWSA_API_KEY`` from the environment.

    Raises ValueError with what to do when there is none, or when it is not a Browsa key."""
    key = (api_key or os.environ.get("BROWSA_API_KEY") or "").strip()
    if not key:
        raise ValueError(
            f"api_key is required: pass api_key or set BROWSA_API_KEY. Create a key at {KEYS_URL}"
        )
    if not key.startswith("agt_"):
        raise ValueError(f"api_key must start with 'agt_'. Create a key at {KEYS_URL}")
    return key


class Client:
    """Synchronous REST client.

    The simplest usage is `client.run_task(...)` which submits a task and
    blocks until it finishes. For fire-and-poll, call `create_task` +
    `get_job` directly.

    Args:
        api_key: An `agt_live_*` key. Default: the `BROWSA_API_KEY` environment
            variable. Create a key at https://app.browsa.io/dashboard/keys
        base_url: Another Browsa API (staging). Default: `BROWSA_BASE_URL`, else https://browsa.io
        timeout: Per-request HTTP timeout (seconds). Long-poll calls override
            this internally; this is the upper bound for one round trip.
        user_agent_suffix: Added after ``browsa-python/<version>`` in the
            User-Agent, for a library built on this SDK
            (``"langchain-browsa/0.1.2"``).
    """

    def __init__(
        self,
        api_key: Optional[str] = None,
        *,
        base_url: Optional[str] = None,
        timeout: float = DEFAULT_TIMEOUT,
        user_agent_suffix: Optional[str] = None,
        create_timeout: Optional[float] = None,
        retries: int = MAX_RETRIES,
        sleep: Any = time.sleep,
    ) -> None:
        """``timeout``: the deadline in seconds for every call (default 30).
        ``create_timeout``: the deadline for calls that create a browser
        (default: ``timeout``). ``retries``: repeats for GET and DELETE and for
        creates sent with an Idempotency-Key (default 2, at most 2; 0 for none).
        ``sleep``: replaces the wait between repeats (for tests)."""
        api_key = resolve_api_key(api_key)
        base_url = base_url or os.environ.get("BROWSA_BASE_URL") or DEFAULT_BASE_URL
        self._t = _Transport(api_key, base_url, timeout, user_agent_suffix, create_timeout, retries, sleep)
        #: Robots: saved browser jobs (create, list, get, update, delete, run, pause, resume).
        self.robots = Robots(self._t)
        #: One run of a robot (get, wait, export).
        self.robot_runs = RobotRuns(self._t)
        #: Secrets: the workspace vault (list, get, create, update, delete, import_env, usage, keypair).
        self.secrets = Secrets(self._t)
        # Page view sessions seen by observe()/act(): agent id ->
        # {"last": tab id, "tabs": {tab id: session}}. Sent back so the
        # server can tell when element ids are from a view it no longer has.
        self._page_sessions: dict = {}

    # ── Tasks ────────────────────────────────────────────────────────────

    def create_task(
        self,
        *,
        task: str,
        llm: Optional[str] = None,
        llm_api_key: Optional[str] = None,
        llm_key_id: Optional[str] = None,
        framework: str = "browser-use",
        llm_base_url: Optional[str] = None,
        country: Optional[str] = None,
        os_type: Optional[str] = None,
        max_steps: Optional[int] = None,
        reasoning: Optional[str] = None,
        max_credits: Optional[int] = None,
        ja3_profile: Optional[str] = None,
        initial_url: Optional[str] = None,
        profile_id: Optional[str] = None,
        webhook_url: Optional[str] = None,
        # Round-4 fingerprint overrides. Forwarded to the temporary browser the
        # task runs on (POST /v1/agents under the hood). Same accepted
        # values as create_agent().
        screen_resolution: Optional[str] = None,
        webrtc_mode: Optional[str] = None,
        geolocation_mode: Optional[str] = None,
        geolocation_data: Optional[str] = None,
        media_devices_mode: Optional[str] = None,
        port_scan_protection: Optional[str] = None,
        secrets: Optional[dict[str, dict[str, str]]] = None,
        keep_browser: Optional[bool] = None,
        browser_ttl_seconds: Optional[int] = None,
        keep_open: Optional[Union[str, int]] = None,
        idle_timeout: Optional[str] = None,
        proxy: Optional[Proxy] = None,
        proxy_id: Optional[str] = None,
        record_recipe: Optional[bool] = None,
        remember: Optional[bool] = None,
        captcha_handoff: Optional[bool] = None,
        secret_ids: Optional[List[str]] = None,
        save_secrets: Optional[bool] = None,
        engine: Optional[str] = None,
        **extra: Any,
    ) -> Job:
        """POST /v1/tasks — submit a task; returns immediately with a job id.

        engine: the engine of the task's own browser: "chrome" (the default,
        the Chrome family) or "firefox" (the Firefox family). A task on
        profile_id runs on that profile's engine. On the Firefox family
        record_recipe, keep_browser, keep_open, the fingerprint options and
        an os_type other than linux or android are 400 ENGINE_UNSUPPORTED, before
        anything is charged.

        Which LLM key the task uses, first match wins:

        1. ``llm_api_key``: a per-task key (deleted from the job when it ends).
        2. ``llm_key_id``: a key saved in this workspace (see create_llm_key()).
        3. The workspace's default saved key for the provider of ``llm``
           (e.g. ``llm="anthropic:claude-sonnet-5-5"`` uses the default
           Anthropic key). With ``llm`` omitted, the first default key in the
           order anthropic, openai, google is used with that provider's
           default model.
        4. A hosted tier: ``llm="browsa"`` (the default hosted model),
           ``"browsa-fast"`` (fastest and lightest) or ``"browsa-smart"``
           (for harder tasks). No LLM key needed; hosted tiers are billed per
           step taken, with no flat fee per task ($0.01 a step on ``browsa``
           and ``browsa-fast``, $0.03 on ``browsa-smart``; $0.01 with your own
           key). models() lists the tiers and their step prices.

        So with a default key saved in the dashboard you can omit both
        ``llm`` and ``llm_api_key``. See run_task() to block until completion.

        reasoning: how much the model reasons: ``"low"``, ``"medium"`` or
        ``"high"``. Omit for the tier's or the provider's default. The API
        answers 400 for any other value. The finished job has the level that
        was applied as ``job.reasoning``.

        max_credits: most credits this task may charge (its browser, base and
        step credits, and the hosted-model surcharge). The task stops before
        the step that would go over it: with a partial result it completes
        with ``partial``, otherwise it fails with error_code
        MAX_CREDITS_REACHED and keeps its browser charge. At least 7 on a new
        browser (3 with profile_id), plus the hosted tier's credits_per_task
        (see models()) when ``llm`` is a hosted tier; at most 10000.

        profile_id: run on this saved profile (its cookies, logins and
        settings). A task on a closed profile opens its browser and closes it
        when the task ends (cookies and tabs saved), billed per minute;
        keep_browser or keep_open keeps that browser open. A profile that
        was already open is reused and left open. One automated job per
        profile at a time: while another task, robot row or page read uses
        it, the call raises ProfileError PROFILE_IN_USE (409, nothing
        charged); retry when the other run ends. On create_schedule the
        schedule's runs use the profile (a run that finds it busy is skipped
        until the next one).

        secrets: credentials the agent can type by name without the model
        reading them, as ``{"<domain>": {"<name>": "<value>"}}``, e.g.
        ``{"*.example.com": {"x_password": os.environ["EXAMPLE_PASSWORD"]}}``.
        Refer to a secret in the task by its name ("log in with x_password").
        The model is given only the names; a value is typed only on pages
        whose URL matches its domain ("example.com" = https://example.com,
        "*.example.com" = it and its subdomains). Up to 20 secrets; names
        are a-z, 0-9 and _ (max 40); values are 3 to 512 characters. Values
        are encrypted at rest and deleted when the task ends; the job shows
        only ``secret_names``.

        secret_ids: workspace secrets (``client.secrets``) the task may type,
        by name or id, at most 20. Refer to them in the task text as
        ``secrets.NAME``, ``secrets.NAME.username``, ``secrets.NAME.password``
        or ``secrets.NAME.totp`` (a one-time code), e.g. "log in with
        secrets.GITHUB_LOGIN". Attachment is explicit: a reference to a
        secret not in secret_ids is 400 SECRET_NOT_ATTACHED, an unknown name
        400 SECRET_NOT_FOUND. ``{{secret:NAME}}`` and ``%NAME%`` still work.

        save_secrets: when the run creates a login (a signup), the runner
        saves it as a workspace secret; the finished job lists it in
        ``job.saved_secrets`` (or says why not in ``job.secrets_not_saved``).
        On by default on the server; pass False to opt out. Sent only when
        given.

        keep_browser: start a session. The browser stays up after the task
        ends, until ``browser_ttl_seconds`` after it launched (300 to 3600,
        default 900), so send_message() can run follow-ups on it. The job
        then has ``session_id`` (equal to its id) and ``session_url``. Same
        price as a normal task browser. See create_session().

        keep_open: keep the browser open for this long AFTER the task ends:
        "15m", "1h", "4h", "8h", "24h", any duration, a number of seconds,
        or "until_stopped" (until destroy_agent(), idle_timeout, or the
        credits run out); "none" closes it when the task ends. Starts a
        session like keep_browser, and the finished job's ``browser`` says
        where it is (agent_id, expires_at, live_url), so you can take it
        over, extend_agent() it, or send_message() a follow-up. Billed per
        minute like any browser, one hour held at a time. Over 1h and
        "until_stopped" need a workspace that has bought credits (else it is
        cut to 1h, or a 402). Not with browser_ttl_seconds. idle_timeout
        (with keep_open): stop after this long with nothing connected
        ("10m"; "off" = never).

        proxy: the proxy of the task's browser, one of two forms. Your own
        proxy: ``{"type": "socks5", "host": ..., "port": ..., "username":
        ..., "password": ...}``. Or a tier of Browsa's built-in network,
        billed per GB from credits: ``{"network": "datacenter"}`` or
        ``{"network": "residential", "country": "us"}``, with nothing else
        next to network. The built-in network is available only when
        proxy_network() reports enabled; the price per GB is returned there.
        proxy_id: a saved proxy instead of proxy (not both, and not with a
        network).

        record_recipe: record the run as a recipe draft (replays). When the
        task has finished, ``job.recipe_draft_id`` is set; create_recipe(
        from_job_id=job.id) turns it into a recipe for run_recipe().

        remember: remember the steps of a successful run and repeat them the
        next time the same task runs; it costs the same as the task. The
        finished job has ``job.memory`` (state, steps_replayed, reason).
        Chrome family only; not with record_recipe, secrets or a saved
        profile (400 MEMORY_CONFLICT; 400 MEMORY_UNAVAILABLE when
        limits() ``features["memory"]`` is off).

        captcha_handoff: opt in to a captcha hand-off. When the solver gives
        up on a captcha still on the page, the task pauses (status
        ``input_required``) and the ``task.needs_user`` webhook carries a
        ``live_url``. Solve it there and the task continues. It waits up to
        10 minutes. Off by default.
        """
        body: dict = {
            "task": task,
            "framework": framework,
        }
        for k, v in {
            "llm": llm,
            "llm_api_key": llm_api_key,
            "llm_key_id": llm_key_id,
            "llm_base_url": llm_base_url,
            "country": country,
            "os_type": os_type,
            "max_steps": max_steps,
            "reasoning": reasoning,
            "max_credits": max_credits,
            "ja3_profile": ja3_profile,
            "initial_url": initial_url,
            "profile_id": profile_id,
            "engine": engine,
            "webhook_url": webhook_url,
            "screen_resolution": screen_resolution,
            "webrtc_mode": webrtc_mode,
            "geolocation_mode": geolocation_mode,
            "geolocation_data": geolocation_data,
            "media_devices_mode": media_devices_mode,
            "port_scan_protection": port_scan_protection,
            "secrets": secrets,
            "keep_browser": keep_browser,
            "browser_ttl_seconds": browser_ttl_seconds,
            "keep_open": keep_open,
            "idle_timeout": idle_timeout,
            "proxy": proxy,
            "proxy_id": proxy_id,
            "record_recipe": record_recipe,
            "remember": remember,
            "captcha_handoff": captcha_handoff,
            "secret_ids": list(secret_ids) if secret_ids is not None else None,
            "save_secrets": save_secrets,
        }.items():
            if v is not None:
                body[k] = v
        body.update(extra)
        return Job.from_response(self._t.request("POST", "/v1/tasks", body=body))

    def get_job(self, job_id: str, *, wait: int = 0) -> Job:
        """GET /v1/jobs/:id. Pass `wait=N` (1–120s) to long-poll until the job
        reaches a terminal state or N seconds elapse — saves polling round
        trips on short tasks.

        Client-side timeout is set to wait+10s so we don't race the server's
        own long-poll deadline (was: identical timeout caused TimeoutError
        right when the server was about to return). Discovered via the SDK
        end-to-end test against prod 2026-06-08.
        """
        query = {"wait": wait} if wait else None
        eff_timeout = (wait + 10.0) if wait else None
        return Job.from_response(
            self._t.request("GET", f"/v1/jobs/{job_id}", query=query, timeout=eff_timeout)
        )

    def get_job_status(self, job_id: str) -> str:
        """GET /v1/jobs/:id/status — lightweight status-only poll."""
        body = self._t.request("GET", f"/v1/jobs/{job_id}/status")
        return body.get("status") if isinstance(body, dict) else ""

    def cancel_job(self, job_id: str) -> None:
        """POST /v1/jobs/:id/cancel — 204 on success."""
        self._t.request("POST", f"/v1/jobs/{job_id}/cancel")

    def respond_to_job(self, job_id: str, response: str) -> Job:
        """POST /v1/jobs/:id/respond — answer an `input_required` question
        (e.g. captcha solutions, decision-point prompts) and flip the job
        back to `running`."""
        body = self._t.request("POST", f"/v1/jobs/{job_id}/respond", body={"response": response})
        return Job.from_response(body)

    def wait_for_job(
        self,
        job_id: str,
        *,
        poll: float = DEFAULT_POLL_INTERVAL,
        timeout: Optional[float] = None,
        on_progress: Optional[Any] = None,
        return_on_input_required: bool = False,
    ) -> Job:
        """Block until the job reaches a terminal state.

        Uses a server-side long-poll (`wait=30`) when possible to minimize
        round trips; falls back to client-side sleep + GET if the server
        cuts the connection (e.g. NAT or LB idle timeout).

        Args:
            job_id: UUID of the job to wait on.
            poll: Backoff seconds between polls (default 2s).
            timeout: Total wall-clock seconds to wait. None = forever.
            on_progress: Optional callable(Job) called after every poll —
                great for tqdm progress bars or live UI updates.
            return_on_input_required: also return when the job is
                ``input_required`` (paused for you), as it is. run_task sets
                it when captcha_handoff=True.
        """
        start = time.monotonic()
        while True:
            j = self.get_job(job_id, wait=30)
            if on_progress is not None:
                try:
                    on_progress(j)
                except Exception:
                    # never let a user callback break the wait loop
                    pass
            if j.is_terminal or (return_on_input_required and j.status == JobStatus.INPUT_REQUIRED):
                return j
            if timeout is not None and (time.monotonic() - start) > timeout:
                raise errors.TimeoutError(
                    f"wait_for_job exceeded {timeout}s — last status: {j.status}",
                    status=None,
                )
            time.sleep(poll)

    def stream_job_events(
        self,
        job_id: str,
        *,
        after: int = 0,
        wait: int = 25,
    ) -> Iterator[dict]:
        """Yield a job's events as they happen, ending when the job ends.

        Long-polls GET /v1/jobs/:id/events?after=<n>&wait=<wait>. Each item
        is a plain dict:

        - ``{"type": "step", "n", "t", "action", "url", "goal", "result"}``
          for every agent step with ``n > after``, in order.
        - ``{"type": "status", "status", "error_code"}`` once, last, when the
          job is ``completed`` or ``failed``. The generator then returns.

        To resume after a disconnect or a restart, call again with ``after``
        set to the ``n`` of the last step you handled; nothing is skipped or
        repeated. ``wait`` is how long each request may be held open (the
        server caps it at 30s). Errors (network, 404, ...) are raised, not
        retried.

        Example::

            for ev in client.stream_job_events(job.id):
                if ev["type"] == "step":
                    print(ev["n"], ev["action"], ev["url"])
                else:
                    print("finished:", ev["status"])
        """
        wait = max(0, min(int(wait), 30))
        cursor = max(0, int(after))
        while True:
            body = self._t.request(
                "GET",
                f"/v1/jobs/{job_id}/events",
                query={"after": cursor, "wait": wait},
                timeout=wait + 10.0,
            ) or {}
            for ev in body.get("events") or []:
                yield ev
            nxt = body.get("next_after")
            if isinstance(nxt, int) and nxt > cursor:
                cursor = nxt
            if body.get("done"):
                return

    def run_task(
        self,
        *,
        task: str,
        llm: Optional[str] = None,
        llm_api_key: Optional[str] = None,
        framework: str = "browser-use",
        timeout: Optional[float] = 600,
        on_progress: Optional[Any] = None,
        secrets: Optional[dict[str, dict[str, str]]] = None,
        max_credits: Optional[int] = None,
        llm_key_id: Optional[str] = None,
        reasoning: Optional[str] = None,
        secret_ids: Optional[List[str]] = None,
        save_secrets: Optional[bool] = None,
        **kwargs: Any,
    ) -> Job:
        """One-shot: submit + wait + return the terminal Job. The "hello world"
        entry point — five lines from `pip install` to a real-browser-driven
        AI agent.

        secrets: ``{"<domain>": {"<name>": "<value>"}}`` credentials the agent
        types by name; the model sees only the names. See create_task().

        secret_ids: workspace secrets (names or ids) the task may type, as
        ``secrets.NAME`` in the task text. save_secrets=False: do not save a
        login the run creates (``job.saved_secrets``). See create_task().

        max_credits: per-task credit cap, see create_task().

        llm_key_id: a saved LLM key to use instead of llm_api_key. Omit both
        to use the workspace's default saved key. See create_task().

        reasoning: "low", "medium" or "high"; see create_task(). The returned
        job has ``usage``, ``llm_cost_usd``, ``llm_tier`` and ``reasoning``
        when the server reports them.
        """
        job = self.create_task(
            task=task,
            llm=llm,
            llm_api_key=llm_api_key,
            llm_key_id=llm_key_id,
            framework=framework,
            secrets=secrets,
            max_credits=max_credits,
            reasoning=reasoning,
            secret_ids=secret_ids,
            save_secrets=save_secrets,
            **kwargs,
        )
        return self.wait_for_job(job.id, timeout=timeout, on_progress=on_progress,
                                 return_on_input_required=kwargs.get("captcha_handoff") is True)

    # ── Sessions (follow-up messages on the same browser) ────────────────

    def create_session(
        self,
        task: str,
        *,
        llm: Optional[str] = None,
        llm_api_key: Optional[str] = None,
        browser_ttl_seconds: Optional[int] = None,
        reasoning: Optional[str] = None,
        **kwargs: Any,
    ) -> Job:
        """POST /v1/tasks with keep_browser=True: run the first task of a
        session and keep its browser up afterwards.

        Returns the accepted Job; ``job.session_id`` (equal to ``job.id``) is
        what send_message(), get_session() and stop_session() take. The
        browser stays up until ``browser_ttl_seconds`` after it launched
        (300 to 3600, default 900). Same price as a normal task browser (5
        credits). Takes every create_task() option, including agent_id.
        """
        return self.create_task(
            task=task,
            llm=llm,
            llm_api_key=llm_api_key,
            keep_browser=True,
            browser_ttl_seconds=browser_ttl_seconds,
            reasoning=reasoning,
            **kwargs,
        )

    def send_message(
        self,
        session_id: str,
        task: str,
        *,
        llm: Optional[str] = None,
        llm_api_key: Optional[str] = None,
        llm_base_url: Optional[str] = None,
        llm_key_id: Optional[str] = None,
        max_steps: Optional[int] = None,
        reasoning: Optional[str] = None,
        # Accepted and ignored by the API; use max_credits to cap spend.
        max_cost_usd: Optional[float] = None,
        max_credits: Optional[int] = None,
        secrets: Optional[dict[str, dict[str, str]]] = None,
        idempotency_key: Optional[str] = None,
        secret_ids: Optional[List[str]] = None,
        save_secrets: Optional[bool] = None,
        **extra: Any,
    ) -> Job:
        """POST /v1/sessions/:id/messages: queue a follow-up task on the
        session's browser. Returns the accepted Job of the new turn, with
        ``session_id`` and ``turn`` (1-based) set; wait on it with
        wait_for_job(job.id), or use run_message().

        The agent continues on the page where the last turn ended and is
        given the previous task and its result. Model fields left out reuse
        the previous turn's model, but a BYOK ``llm_api_key`` must be sent
        again on every message (keys are deleted when a task ends), or use
        a hosted tier (llm="browsa", "browsa-fast" or "browsa-smart"). A
        follow-up on a kept temporary browser pays no browser, only the task's base and
        step credits. reasoning ("low", "medium" or "high") applies to this
        turn; see create_task().

        Raises APIError with code BROWSER_EXPIRED (409) when the browser is
        gone (start a new session), SESSION_BUSY (409) while a turn is still
        queued or running, and NotFoundError for an unknown id.
        idempotency_key dedupes retries for 24h, like the other create calls.

        secret_ids: workspace secrets (names or ids) this turn may type, as
        ``secrets.NAME`` in the task text; save_secrets=False: do not save a
        login this turn creates. See create_task().
        """
        body: dict = {"task": task}
        for k, v in {
            "llm": llm,
            "llm_api_key": llm_api_key,
            "llm_base_url": llm_base_url,
            "llm_key_id": llm_key_id,
            "max_steps": max_steps,
            "reasoning": reasoning,
            "max_cost_usd": max_cost_usd,
            "max_credits": max_credits,
            "secrets": secrets,
            "secret_ids": list(secret_ids) if secret_ids is not None else None,
            "save_secrets": save_secrets,
        }.items():
            if v is not None:
                body[k] = v
        body.update(extra)
        headers = {"Idempotency-Key": idempotency_key} if idempotency_key else None
        return Job.from_response(self._t.request(
            "POST", f"/v1/sessions/{session_id}/messages", body=body, extra_headers=headers))

    def run_message(
        self,
        session_id: str,
        task: str,
        *,
        timeout: Optional[float] = 600,
        on_progress: Optional[Any] = None,
        **kwargs: Any,
    ) -> Job:
        """send_message() + wait_for_job(): returns the turn's terminal Job,
        with ``session_id`` and ``turn`` kept from the accepted turn (GET
        /v1/jobs/:id does not return ``turn``)."""
        job = self.send_message(session_id, task, **kwargs)
        done = self.wait_for_job(job.id, timeout=timeout, on_progress=on_progress)
        if done.turn is None:
            done.turn = job.turn
        if done.session_id is None:
            done.session_id = job.session_id or session_id
        return done

    def get_session(self, session_id: str) -> Session:
        """GET /v1/sessions/:id: the session's turns in order and its
        browser. Any task job id works: a task run without keep_browser
        comes back as a closed one-turn session (closed_reason
        "single_task")."""
        return Session.from_response(self._t.request("GET", f"/v1/sessions/{session_id}"))

    def stop_session(self, session_id: str) -> Session:
        """POST /v1/sessions/:id/stop: cancel a turn still in progress (it
        keeps its browser charge, like any cancel) and stop the browser (a
        temporary browser is destroyed; a saved-profile session is closed and its cookies
        saved). Idempotent. Returns the session after the stop."""
        return Session.from_response(self._t.request("POST", f"/v1/sessions/{session_id}/stop"))

    # ── Job files ────────────────────────────────────────────────────────

    def list_job_files(self, job_id: str) -> list[JobFile]:
        """GET /v1/jobs/:id/files — output files the agent wrote (metadata)."""
        body = self._t.request("GET", f"/v1/jobs/{job_id}/files") or {}
        return [JobFile.from_response(f) for f in body.get("files", [])]

    def download_job_file(self, job_id: str, name: str) -> bytes:
        """GET /v1/jobs/:id/files/:name — download one output file's bytes."""
        path = f"/v1/jobs/{job_id}/files/{urllib.parse.quote(name)}"
        return self._t.request("GET", path, raw=True)

    # ── Scheduled tasks ──────────────────────────────────────────────────

    def create_schedule(
        self,
        *,
        interval_seconds: int,
        task: str,
        llm: Optional[str] = None,
        name: Optional[str] = None,
        llm_api_key: Optional[str] = None,
        llm_key_id: Optional[str] = None,
        framework: str = "browser-use",
        llm_base_url: Optional[str] = None,
        max_steps: Optional[int] = None,
        reasoning: Optional[str] = None,
        initial_url: Optional[str] = None,
        country: Optional[str] = None,
        os_type: Optional[str] = None,
        proxy: Optional[Proxy] = None,
        proxy_id: Optional[str] = None,
        secret_ids: Optional[List[str]] = None,
        save_secrets: Optional[bool] = None,
        profile_id: Optional[str] = None,
        remember: Optional[bool] = None,
        **extra: Any,
    ) -> Schedule:
        """POST /v1/schedules — create a recurring task (interval 3600–2592000s).

        LLM key: pass llm_key_id to run every run with a saved key (the
        schedule stores only the id, and a rotated key is picked up by the
        next run), or omit llm_api_key and llm_key_id to use the workspace's
        default saved key, or pass a hosted tier (llm="browsa",
        "browsa-fast" or "browsa-smart"). Same precedence as create_task().
        reasoning ("low", "medium" or "high") applies to every run.

        proxy / proxy_id: as on create_task(), used for every run.

        secret_ids: workspace secrets (names or ids) every run may type,
        resolved when the schedule is saved; each run reads the current
        value. save_secrets=False: runs do not save logins they create. See
        create_task().

        profile_id: run every run on a saved profile, as on create_task()
        (a closed profile's browser is opened for the run and closed when it
        ends; a run that finds the profile in use is skipped and the
        schedule runs again at its next time). The schedule's ``agent_id`` is
        the profile.
        """
        body: dict = {"task": task, "framework": framework,
                      "interval_seconds": interval_seconds}
        for k, v in {
            "llm": llm, "name": name, "llm_api_key": llm_api_key,
            "llm_key_id": llm_key_id, "llm_base_url": llm_base_url,
            "max_steps": max_steps, "reasoning": reasoning,
            "initial_url": initial_url, "country": country,
            "os_type": os_type, "proxy": proxy, "proxy_id": proxy_id,
            "secret_ids": list(secret_ids) if secret_ids is not None else None,
            "save_secrets": save_secrets, "profile_id": profile_id,
            "remember": remember, **extra,
        }.items():
            if v is not None:
                body[k] = v
        return Schedule.from_response(self._t.request("POST", "/v1/schedules", body=body))

    def list_schedules(self) -> list[Schedule]:
        """GET /v1/schedules — this workspace's schedules (secrets redacted)."""
        body = self._t.request("GET", "/v1/schedules") or {}
        return [Schedule.from_response(s) for s in body.get("schedules", [])]

    def get_schedule(self, schedule_id: str) -> Schedule:
        """GET /v1/schedules/:id."""
        return Schedule.from_response(self._t.request("GET", f"/v1/schedules/{schedule_id}"))

    def set_schedule_enabled(self, schedule_id: str, enabled: bool) -> Schedule:
        """PATCH /v1/schedules/:id — pause (False) or resume (True)."""
        return Schedule.from_response(
            self._t.request("PATCH", f"/v1/schedules/{schedule_id}", body={"enabled": enabled}))

    def update_schedule(self, schedule_id: str, *, enabled: Optional[bool] = None,
                        name: Optional[str] = None,
                        interval_seconds: Optional[int] = None) -> Schedule:
        """PATCH /v1/schedules/:id — change ``enabled``, ``name`` and/or
        ``interval_seconds`` (3600–2592000); fields left out stay as they are."""
        body = {k: v for k, v in (("enabled", enabled), ("name", name),
                                  ("interval_seconds", interval_seconds)) if v is not None}
        return Schedule.from_response(
            self._t.request("PATCH", f"/v1/schedules/{schedule_id}", body=body))

    def delete_schedule(self, schedule_id: str) -> None:
        """DELETE /v1/schedules/:id."""
        self._t.request("DELETE", f"/v1/schedules/{schedule_id}")

    # ── Recipes (replays) ────────────────────────────────────────────────

    def create_recipe(
        self,
        *,
        from_job_id: Optional[str] = None,
        recipe: Optional[dict] = None,
        name: Optional[str] = None,
        params: Optional[dict] = None,
        output: Optional[dict] = None,
        repair_mode: Optional[str] = None,
    ) -> Recipe:
        """POST /v1/recipes: a recipe from a task run made with
        ``record_recipe=True`` (``from_job_id``) or from a recipe JSON
        (``recipe``). ``params``/``output`` replace the recorded JSON Schemas.
        ``repair_mode``: "auto" (default), "review" or "off". Version 1 is active."""
        body = {k: v for k, v in {
            "from_job_id": from_job_id, "recipe": recipe, "name": name,
            "params": params, "output": output, "repair_mode": repair_mode,
        }.items() if v is not None}
        return Recipe.from_response(self._t.request("POST", "/v1/recipes", body=body))

    def list_recipes(self, *, limit: Optional[int] = None) -> list[Recipe]:
        """GET /v1/recipes: this workspace's recipes, newest first."""
        body = self._t.request("GET", "/v1/recipes", query={"limit": limit}) or {}
        return [Recipe.from_response(r) for r in body.get("recipes") or []]

    def get_recipe(self, recipe_id: str) -> Recipe:
        """GET /v1/recipes/:id, with the body of the current version."""
        return Recipe.from_response(self._t.request("GET", f"/v1/recipes/{_q(recipe_id)}"))

    def update_recipe(self, recipe_id: str, *, name: Optional[str] = None,
                      repair_mode: Optional[str] = None) -> Recipe:
        """PATCH /v1/recipes/:id: rename, or change repair_mode."""
        body = {k: v for k, v in {"name": name, "repair_mode": repair_mode}.items() if v is not None}
        return Recipe.from_response(self._t.request("PATCH", f"/v1/recipes/{_q(recipe_id)}", body=body))

    def list_recipe_versions(self, recipe_id: str, *, include_recipe: bool = False) -> list[RecipeVersion]:
        """GET /v1/recipes/:id/versions, newest first."""
        body = self._t.request("GET", f"/v1/recipes/{_q(recipe_id)}/versions",
                               query={"include": "recipe"} if include_recipe else None) or {}
        return [RecipeVersion.from_response(v) for v in body.get("versions") or []]

    def promote_recipe_version(self, recipe_id: str, version: int) -> Recipe:
        """POST /v1/recipes/:id/versions/:version/promote: make a verified
        version the one runs use (409 VERSION_NOT_VERIFIED otherwise)."""
        return Recipe.from_response(self._t.request(
            "POST", f"/v1/recipes/{_q(recipe_id)}/versions/{int(version)}/promote"))

    def rollback_recipe(self, recipe_id: str, *, version: Optional[int] = None) -> Recipe:
        """POST /v1/recipes/:id/rollback: back to the previous active
        version, or to ``version``."""
        body = {"version": version} if version is not None else {}
        return Recipe.from_response(self._t.request("POST", f"/v1/recipes/{_q(recipe_id)}/rollback", body=body))

    def delete_recipe(self, recipe_id: str) -> None:
        """DELETE /v1/recipes/:id. Its runs stay readable."""
        self._t.request("DELETE", f"/v1/recipes/{_q(recipe_id)}")

    def run_recipe(
        self,
        recipe_id: str,
        *,
        params: Optional[dict] = None,
        wait: Optional[float] = None,
        webhook_url: Optional[str] = None,
        proxy: Optional[dict] = None,
        profile_id: Optional[str] = None,
        allow_mutations: bool = False,
        secret_ids: Optional[List[str]] = None,
    ) -> RecipeRun:
        """POST /v1/recipes/:id/run. ``params`` are checked against the
        recipe's params schema (400 PARAMS_INVALID). With ``wait`` (seconds,
        up to 60) the call returns the finished run when it ends in time;
        otherwise the queued run (see get_recipe_run). ``proxy`` is
        ``{"network": "auto" | "datacenter" | "residential" | "none" | "default",
        "country": "us"}``; the recipe's exit when omitted. ``"none"`` leaves from
        Browsa's own address only, never residential. A successful run
        costs the recipe's price_credits; failed runs cost nothing.

        ``secret_ids``: the workspace secrets (names or ids) the recipe's
        ``{{secret:NAME}}`` steps may type. A recipe never attaches a secret
        itself: a step whose secret is not listed is 400 SECRET_NOT_ATTACHED."""
        body: dict = {"params": params or {}}
        if secret_ids is not None:
            body["secret_ids"] = list(secret_ids)
        if wait is not None:
            body["wait"] = wait
        if webhook_url is not None:
            body["webhook_url"] = webhook_url
        if proxy is not None:
            body["proxy"] = proxy
        if profile_id is not None:
            body["profile_id"] = profile_id
        if allow_mutations:
            body["allow_mutations"] = True
        w = min(max(float(wait or 0), 0.0), 60.0)
        return RecipeRun.from_response(self._t.request(
            "POST", f"/v1/recipes/{_q(recipe_id)}/run", body=body,
            timeout=(w + 10) if w > 0 else None))

    def get_recipe_run(self, run_id: str, *, wait: Optional[float] = None) -> RecipeRun:
        """GET /v1/recipe-runs/:id. ``wait`` (seconds, up to 60) holds the
        answer until the run ends."""
        w = min(max(float(wait or 0), 0.0), 60.0)
        return RecipeRun.from_response(self._t.request(
            "GET", f"/v1/recipe-runs/{_q(run_id)}",
            query={"wait": int(w) if w == int(w) else w} if w > 0 else None,
            timeout=(w + 10) if w > 0 else None))

    def cancel_recipe_run(self, run_id: str) -> RecipeRun:
        """POST /v1/recipe-runs/:id/cancel (the job cancel path)."""
        return RecipeRun.from_response(self._t.request("POST", f"/v1/recipe-runs/{_q(run_id)}/cancel"))

    # ── Webhooks ─────────────────────────────────────────────────────────

    def list_webhooks(self) -> list[Webhook]:
        body = self._t.request("GET", "/v1/webhooks")
        return [Webhook.from_response(w) for w in (body.get("webhooks") or [])]

    def create_webhook(self, *, url: str, events: Optional[Iterable[str]] = None) -> Webhook:
        body = {"url": url}
        if events is not None:
            body["events"] = list(events)
        return Webhook.from_response(self._t.request("POST", "/v1/webhooks", body=body))

    def delete_webhook(self, webhook_id: str) -> None:
        self._t.request("DELETE", f"/v1/webhooks/{webhook_id}")

    def test_webhook(self, webhook_id: str) -> dict:
        """POST /v1/webhooks/:id/test — fires a synthetic delivery so you
        can verify the receiver before depending on real lifecycle traffic."""
        return self._t.request("POST", f"/v1/webhooks/{webhook_id}/test")

    def list_webhook_deliveries(self, webhook_id: str, *, limit: Optional[int] = None) -> list[dict]:
        """GET /v1/webhooks/:id/deliveries: the latest delivery attempts,
        newest first (limit 1 to 200, default 50). Each row: id, event_id,
        event_type, status_code, delivered_at, duration_ms, error, attempt,
        response_body. Use it to see why a receiver missed an event."""
        body = self._t.request("GET", f"/v1/webhooks/{webhook_id}/deliveries",
                               query={"limit": limit} if limit is not None else None) or {}
        return body.get("deliveries") or []

    def get_signing_secret(self) -> str:
        body = self._t.request("GET", "/v1/webhooks/signing-secret")
        return body.get("secret") if isinstance(body, dict) else ""

    # ── Saved LLM keys ───────────────────────────────────────────────────
    # The API never returns a saved secret: responses carry only `masked`
    # (prefix + last 4). The api_key argument is sent once, in the request
    # body, and is never logged or kept on the client.

    def create_llm_key(
        self,
        provider: str,
        api_key: str,
        *,
        name: Optional[str] = None,
        base_url: Optional[str] = None,
        default: Optional[bool] = None,
    ) -> LLMKey:
        """POST /v1/llm-keys: save an LLM provider key for this workspace.

        provider: ``anthropic`` | ``openai`` | ``google`` |
        ``openai_compatible`` (needs ``base_url``, a public http(s) URL).
        The key is checked first with a free model-list call; if the
        provider says it is invalid this raises APIError with code
        ``LLM_KEY_INVALID`` (status 422) and nothing is saved.

        default: True makes it the default for its provider (the previous
        default is unset). Omitted, it becomes the default only if it is the
        first key of that provider. Up to 20 keys per workspace
        (409 ``LLM_KEY_LIMIT``).
        """
        body: dict = {"provider": provider, "api_key": api_key}
        for k, v in {"name": name, "base_url": base_url, "default": default}.items():
            if v is not None:
                body[k] = v
        return LLMKey.from_response(self._t.request("POST", "/v1/llm-keys", body=body))

    def list_llm_keys(self) -> list[LLMKey]:
        """GET /v1/llm-keys: this workspace's saved LLM keys, newest first."""
        body = self._t.request("GET", "/v1/llm-keys") or {}
        return [LLMKey.from_response(k) for k in body.get("llm_keys") or []]

    def get_llm_key(self, llm_key_id: str) -> LLMKey:
        """GET /v1/llm-keys/:id."""
        return LLMKey.from_response(self._t.request("GET", _llm_key_path(llm_key_id)))

    def validate_llm_key(self, llm_key_id: str) -> LLMKey:
        """POST /v1/llm-keys/:id/validate: check the saved key with the
        provider again; returns the key with its fresh status."""
        return LLMKey.from_response(
            self._t.request("POST", _llm_key_path(llm_key_id) + "/validate"))

    def rotate_llm_key(self, llm_key_id: str, api_key: str, *,
                       base_url: Optional[str] = None) -> LLMKey:
        """POST /v1/llm-keys/:id/rotate: replace the secret, keeping the id.

        The new key is validated first; on 422 ``LLM_KEY_INVALID`` the old
        secret stays. Queued and scheduled runs pick up the new secret.
        """
        body: dict = {"api_key": api_key}
        if base_url is not None:
            body["base_url"] = base_url
        return LLMKey.from_response(
            self._t.request("POST", _llm_key_path(llm_key_id) + "/rotate", body=body))

    def update_llm_key(self, llm_key_id: str, *, name: Optional[str] = None,
                       default: Optional[bool] = None) -> LLMKey:
        """POST /v1/llm-keys/:id: rename it, or set (True) or remove (False)
        its default flag. The secret can only change via rotate_llm_key()."""
        body: dict = {}
        if name is not None:
            body["name"] = name
        if default is not None:
            body["default"] = default
        if not body:
            raise ValueError("update_llm_key needs name or default")
        return LLMKey.from_response(
            self._t.request("POST", _llm_key_path(llm_key_id), body=body))

    def delete_llm_key(self, llm_key_id: str) -> None:
        """DELETE /v1/llm-keys/:id: delete the key and its encrypted value.
        Queued or scheduled runs that use it fail with LLM_KEY_MISSING."""
        self._t.request("DELETE", _llm_key_path(llm_key_id))

    # ── Models ───────────────────────────────────────────────────────────

    def models(self) -> Models:
        """GET /v1/models: the hosted tiers and the own-key providers.
        Read-only and free.

        ``.hosted`` is one HostedModel per tier (``id`` is what you pass as
        ``llm``: "browsa", "browsa-fast", "browsa-smart"), with the model it
        runs on, its fallback models, its default reasoning level and
        ``credits_per_task``. ``.own_key`` has the providers you can bring a
        key for and each one's default model. The models and credit numbers
        are server settings and can change, so read them here instead of
        hardcoding them.
        """
        return Models.from_response(self._t.request("GET", "/v1/models"))

    # ── Keys / Credits / Team ────────────────────────────────────────────

    def list_keys(self) -> list[dict]:
        body = self._t.request("GET", "/v1/keys")
        return body.get("keys") if isinstance(body, dict) else []

    def credits(self) -> dict:
        """GET /v1/credits: the balance, top-up packs and the price list.

        ``balance`` is whole credits, rounded down; ``balance_usd`` (a string
        with 3 decimals) and ``balance_mills`` (1 mill = $0.001) are exact.
        Under price list v3, ``prices["mills"]`` has every price, e.g.
        ``prices["mills"]["task_step_by_model"]["browsa"]["usd"]``. See
        ``browsa.Credits``.
        """
        return self._t.request("GET", "/v1/credits")

    def proxy_network(self) -> ProxyNetwork:
        """GET /v1/proxy-network: the built-in proxy network of this server.

        ``enabled`` says whether ``proxy={"network": ...}`` can be used at
        all; ``tiers`` lists each network with its ``countries`` and its
        price (``credits_per_gb``, ``mb_per_credit``). An API that does not
        have the endpoint yet (404) reads as not enabled.
        """
        try:
            return ProxyNetwork.from_response(self._t.request("GET", "/v1/proxy-network"))
        except errors.NotFoundError:
            return ProxyNetwork()

    def list_ledger(self, *, limit: int = 50) -> dict:
        """GET /v1/credits/ledger?limit=N — per-job credit-ledger entries.

        Returns `{balance, count, entries: [{id, delta, balance, reason,
        agent_id, created_at}, ...]}`. Every job-completion writes one
        debit row tagged with the linked job id; signup bonuses, refunds,
        and Stripe top-ups write positive rows. Use this to bill your own
        clients from Browsa usage data.
        """
        return self._t.request("GET", "/v1/credits/ledger", query={"limit": limit})

    # ── Quick endpoints (sync or async=true) ──────────────────────────────
    # These don't need an LLM — they're server-side scrape primitives the
    # platform runs in a fresh temporary browser and returns the result directly.
    # Pass async_=True for fire-and-poll (returns a Job envelope you can
    # wait_for_job() on). Without async_, the call blocks server-side
    # until the scrape finishes (~5-30s typical).

    def scrape(self, url: str, *, async_: bool = False,
               idempotency_key: Optional[str] = None,
               wait_until: Optional[str] = None, wait_for: Optional[str] = None,
               wait_for_response: Optional[dict] = None,
               profile_id: Optional[str] = None, **opts: Any) -> dict:
        """POST /v1/quick/scrape — fetch a URL and return rendered HTML +
        readable text + metadata. No LLM involved. ~5s typical. $0.001 a
        page, $0.005 when a browser on a residential address read it, data
        included; the answer has ``cost_usd`` (a string
        with 3 decimals, exact) beside ``cost_credits`` (whole credits).

        Args:
            url: Target URL.
            async_: True = return a Job envelope immediately; False = block
                    until complete (default).
            idempotency_key: Optional. If provided, the platform dedupes
                    requests with the same (workspace, key) within 24h —
                    a retry returns the cached response without
                    re-provisioning a temporary browser. Use a UUID per logical
                    request to make retries billing-safe.
            wait_until: Optional. "fixed" (default), "load" (the load event) or
                    "stable" (load, then the network and page go quiet;
                    "networkidle" is the same).
            wait_for: Optional CSS selector that must match before the page
                    is read. Not seen inside iframes or shadow DOM.
            wait_for_response: Optional {"url_contains": "/api/x", "status": 200}
                    (status optional): wait for a completed response.
                    wait_for and wait_for_response alone mean "load"; none
                    combine with "fixed". The waits share one deadline
                    (wait_ms, default 15000, at most 60000, with "load" or
                    "stable"). A miss is a 408 WAIT_TIMEOUT, charged like any
                    page; only an invalid request (400) is free.
                    A response that used any wait carries a ``ready`` dict:
                    {"mode", "waited_ms", "deadline_hit"}, plus an optional
                    "stale_requests" (int): the count of requests still open
                    that the "stable" wait chose to ignore. Only present
                    for "stable".
            profile_id: Optional. A saved profile's id (sent as ``agent_id``):
                    the page is read in that profile's own Phantom browser,
                    with its cookies, so a page behind a login the profile
                    is signed in to can be read. Synchronous calls only: the
                    API answers 400 with ``async_=True``, and on batch() and
                    crawl(). ``proxy``, ``country`` and ``os`` conflict with
                    the profile's own settings and are refused (400). One
                    automated job per profile at a time: while another task,
                    robot row or page read uses it, the call raises
                    ProfileError PROFILE_IN_USE (409, nothing charged); retry
                    when that run ends.
            **opts: country, wait_ms, screenshot, etc. — see API docs.
                    ``proxy={"network": "none"}`` keeps Browsa's own address
                    only and never uses residential.
                    ``scroll`` (0-20) scrolls up to that many windows before
                    the read, for lists that load more on scroll; the
                    answer's ``scrolled`` is the windows scrolled.
                    ``select`` maps names to a CSS selector or to a rule
                    ``{"selector", "attr", "all", "regex", "number",
                    "fields"}``; ``fields`` nests rules one level. The values
                    come back in ``selected``: str, None, number, dict, or a
                    list of those.

        With ``formats=["pdf"]`` the answer keeps the API's base64 ``pdf``
        and adds ``pdf_bytes``: the decoded file as ``bytes`` (at most 20 MB;
        over that the API answers 413 and refunds the credit).

        With ``formats=["data"]`` the answer has ``data``, the JSON the page
        embeds (``json_ld``, ``next_data``, ``nuxt``, ``state``,
        ``json_scripts``: only what the page has), and ``data_truncated`` is
        true when the largest parts were left out at 2 MB. A sign-in page is
        ``blocked`` with ``challenge["kind"] == "login_required"`` and a page
        with no content has ``error_code == "EMPTY_PAGE"``; neither raises
        or is charged. ``proxy_data == "included"`` means the data of
        Browsa's proxy network is in ``cost_usd``.
        """
        body = {"url": url}
        _put_waits(body, wait_until, wait_for, wait_for_response)
        if profile_id is not None: body["agent_id"] = profile_id
        body.update(opts)
        path = "/v1/quick/scrape" + ("?async=true" if async_ else "")
        headers = {"Idempotency-Key": idempotency_key} if idempotency_key else None
        r = self._t.request("POST", path, body=body, timeout=120.0, extra_headers=headers)
        if isinstance(r, dict) and isinstance(r.get("pdf"), str):
            r["pdf_bytes"] = base64.b64decode(r["pdf"])
        return r

    def extract(self, url: str, *, schema: Any = None, prompt: Optional[str] = None,
                async_: bool = False, idempotency_key: Optional[str] = None,
                wait_until: Optional[str] = None, wait_for: Optional[str] = None,
                wait_for_response: Optional[dict] = None,
                profile_id: Optional[str] = None, **opts: Any) -> dict:
        """POST /v1/quick/extract — LLM-driven structured extraction. Returns
        JSON matching `schema` (or per `prompt`). Pass exactly one of
        `schema` or `prompt`; `schema` wins if both are supplied.

        idempotency_key (Stripe-compatible) dedupes retries for 24h.
        wait_until, wait_for and wait_for_response work as in scrape() and
        add a ``ready`` dict to the response.

        profile_id: read the page in a saved profile's own Phantom browser
        (sent as ``agent_id``), as on scrape(). Synchronous only: the API
        answers 400 with ``async_=True``. ``proxy``, ``country`` and ``os``
        are refused with it (400). One automated job per profile at a time:
        ProfileError PROFILE_IN_USE (409, nothing charged) while another run
        uses it; retry when that run ends.
        """
        body: dict = {"url": url}
        if schema is not None: body["schema"] = schema
        if prompt is not None: body["prompt"] = prompt
        if profile_id is not None: body["agent_id"] = profile_id
        _put_waits(body, wait_until, wait_for, wait_for_response)
        body.update(opts)
        path = "/v1/quick/extract" + ("?async=true" if async_ else "")
        headers = {"Idempotency-Key": idempotency_key} if idempotency_key else None
        return self._t.request("POST", path, body=body, timeout=180.0, extra_headers=headers)

    def screenshot(self, url: str, *, full_page: bool = True, async_: bool = False,
                   idempotency_key: Optional[str] = None, **opts: Any) -> dict:
        """POST /v1/quick/screenshot — capture a screenshot (base64 PNG by
        default). No LLM. ~3-10s typical. idempotency_key dedupes retries.
        """
        body: dict = {"url": url, "full_page": full_page}
        body.update(opts)
        path = "/v1/quick/screenshot" + ("?async=true" if async_ else "")
        headers = {"Idempotency-Key": idempotency_key} if idempotency_key else None
        return self._t.request("POST", path, body=body, timeout=60.0, extra_headers=headers)

    def batch(self, urls: Iterable[str], *, mode: str = "scrape",
              async_: bool = True, **opts: Any) -> dict:
        """POST /v1/quick/batch: scrape up to 100 URLs (4 at a time) as one
        job. Always asynchronous, whatever async_ says: returns the 202 job
        envelope (``job_id``); wait with wait_for_job(job_id).

        Batch only scrapes: mode must be "scrape" (for extract or screenshot,
        call extract()/screenshot() per URL). Takes the scrape options
        (formats, max_chars, wait_ms, country, block).
        """
        if mode != "scrape":
            raise ValueError(f"batch only scrapes (got mode={mode!r}); call {mode}() per URL instead")
        body: dict = {"urls": list(urls)}
        body.update(opts)
        return self._t.request("POST", "/v1/quick/batch", body=body, timeout=300.0)

    def crawl(self, start_url: str, *, max_pages: int = 25,
              async_: bool = True, **opts: Any) -> dict:
        """POST /v1/quick/crawl — BFS crawl starting from `start_url`, capped at
        `max_pages` (default 25, at most 200). Async by default."""
        body: dict = {"start_url": start_url, "max_pages": max_pages}
        body.update(opts)
        path = "/v1/quick/crawl" + ("?async=true" if async_ else "")
        return self._t.request("POST", path, body=body, timeout=300.0)

    # ── Agents (temporary browsers + saved profiles) ──────────────────────────────────────

    def create_agent(self, *, ttl: Optional[str] = None, country: Optional[str] = None,
                     persona: Optional[str] = None, os_type: Optional[str] = None,
                     ja3_profile: Optional[str] = None,
                     screen_resolution: Optional[str] = None,
                     cores: Optional[int] = None, device_memory: Optional[int] = None,
                     fingerprint_seed: Optional[int] = None,
                     webrtc_mode: Optional[str] = None,
                     geolocation_mode: Optional[str] = None,
                     geolocation_data: Optional[str] = None,
                     media_devices_mode: Optional[str] = None,
                     port_scan_protection: Optional[str] = None,
                     proxy: Optional[Proxy] = None,
                     proxy_id: Optional[str] = None,
                     idle_timeout: Optional[str] = None,
                     captcha: Optional[str] = None,
                     engine: Optional[str] = None,
                     match_exit: Optional[bool] = None,
                     timeout: Optional[float] = None,
                     idempotency_key: Optional[str] = None,
                     **opts: Any) -> dict:
        """POST /v1/agents — provision an agent.

        timeout: the deadline in seconds for this call (default: the client's
        ``create_timeout``). idempotency_key: sent as the Idempotency-Key, so
        a repeat after a timeout cannot make a second browser (a random one is
        used when you leave it out). With no answer after the repeats you get
        ``CreateTimeoutError``: the browser may exist; list your browsers.

        match_exit: True keeps the timezone and languages automatic, so they
        follow the exit at every launch. Together with a pinned ``timezone``
        or ``languages`` the API answers 400. Read only where the exit check
        is switched on.

        engine: "chrome" (the default, the Chrome family, driven over CDP) or
        "firefox" (the Firefox family: no CDP; the answer has
        ``playwright_ws``, connect with Playwright 1.62.x
        ``firefox.connect(playwright_ws, headers={"X-API-Key": key})``).
        the operating systems listed in limits() ``engine_features`` on the Firefox family; the options it cannot
        take are 400 ENGINE_UNSUPPORTED. limits() lists ``engines`` and
        ``engine_features``.

        ttl: how long it runs, e.g. "15m", "8h" (up to 24h), or
        "until_stopped" (runs until destroy_agent(), 30 min with nothing
        connected, or the credits run out). Longer than 1h and
        "until_stopped" need a workspace that has bought credits; a long
        browser holds one hour of credits at a time. idle_timeout: stop
        after this long with no connection ("10m"; "off" = never).

        Mode auto-detection:
          - if `persona` set + no `ttl` → saved profile (monthly)
          - else → temporary browser (pay-per-call)

        Fingerprint overrides (power-user — leave empty for platform defaults):
          - screen_resolution: "1366x768" | "1920x1080" | "2560x1440" |
                               "3840x2160" | "mobile-iphone" |
                               "mobile-android-pixel" | "WxH" custom
          - webrtc_mode:        "masked" | "real" | "disabled"
          - geolocation_mode:   "prompt" | "allow" | "block"
          - geolocation_data:   "lat,lng" (when geolocation_mode="allow")
          - media_devices_mode: "masked" | "real"
          - port_scan_protection: "masked" | "real"

        os_type: "linux" (default), "macos", "windows" or "android" (Chrome
        on a real Android phone: one of 9 models drawn automatically,
        Android 13 to 15, touch, phone screen; a saved profile keeps its
        phone). "android" needs the Chrome family (the Firefox family
        answers 400), ignores screen_resolution, and is a phone browser: it
        does not run Android apps.

        Mismatched combinations (e.g. mobile resolution + os_type=MACOS)
        will return a non-fatal `warnings` array in the fingerprint
        preview AND may lower the agent's trust score.

        proxy: your own proxy (``{"type", "host", "port", ...}``) or a tier
        of Browsa's built-in network (``{"network": "datacenter",
        "country": "us"}``, nothing else next to network; only when
        proxy_network() reports enabled). proxy_id: a saved proxy instead.

        captcha: "auto" (default) lets Browsa solve a captcha widget in this
        browser by itself while your code drives it, charged per solve;
        "off" means it never touches the browser. The captchas met are
        listed in the browser's `captcha` (see BrowserUsageFields).

        Returns the agent envelope incl. `id`, `cdp_http`, `cdp_url`, `expires_at`.
        With the built-in network it also has `proxy_network`, `proxy_bytes`
        and `proxy_credits`.
        """
        body: dict = {}
        for k, v in {
            "ttl": ttl, "country": country, "persona": persona,
            "os_type": os_type, "ja3_profile": ja3_profile,
            "screen_resolution": screen_resolution,
            "cores": cores, "device_memory": device_memory,
            "fingerprint_seed": fingerprint_seed,
            "webrtc_mode": webrtc_mode,
            "geolocation_mode": geolocation_mode,
            "geolocation_data": geolocation_data,
            "media_devices_mode": media_devices_mode,
            "port_scan_protection": port_scan_protection,
            "proxy": proxy, "proxy_id": proxy_id,
            "idle_timeout": idle_timeout,
            "captcha": captcha,
            "engine": engine, "match_exit": match_exit,
        }.items():
            if v is not None: body[k] = v
        body.update(opts)
        return self._t.request(
            "POST", "/v1/agents", body=body, timeout=timeout,
            extra_headers={"Idempotency-Key": idempotency_key or str(uuid.uuid4())},
            hint=f'You set persona "{persona}": look for a browser with that persona.' if persona else None)

    def extend_agent(self, agent_id: str, *, by: Optional[str] = None,
                     until: Optional[str] = None, until_stopped: bool = False) -> dict:
        """POST /v1/agents/:id/extend — give a running browser more time.

        Pass exactly one: ``by="1h"`` (the end moves later), ``until=`` an
        RFC 3339 time, or ``until_stopped=True`` (no fixed end). Returns
        ``expires_at``, ``ends_at``, ``until_stopped``, ``paid_until`` and
        ``max_end_at``. Past 1 hour needs a workspace that bought credits."""
        given = [x for x in (by, until, until_stopped or None) if x]
        if len(given) != 1:
            raise ValueError("extend_agent: pass exactly one of by, until, until_stopped")
        body: dict = {"until_stopped": True} if until_stopped else ({"by": by} if by else {"until": until})
        return self._t.request("POST", f"/v1/agents/{agent_id}/extend", body=body)

    def get_agent(self, agent_id: str) -> dict:
        return self._t.request("GET", f"/v1/agents/{agent_id}")

    def destroy_agent(self, agent_id: str) -> None:
        self._t.request("DELETE", f"/v1/agents/{agent_id}")

    def get_cdp_url(self, agent_id: str) -> str:
        """GET /v1/agents/:id/cdp — returns `cdp_url`, the page-level CDP
        WebSocket of a running agent (it needs auth). Note: this endpoint
        (and get_agent) give it with a placeholder page id
        (".../ws/page/..."); only create_agent() returns the real page URL.
        To attach Playwright or Puppeteer, use the agent's `cdp_http` with
        an X-API-Key header:
        `p.chromium.connect_over_cdp(agent["cdp_http"], headers={"X-API-Key": API_KEY})`."""
        r = self._t.request("GET", f"/v1/agents/{agent_id}/cdp")
        return r.get("cdp_url") if isinstance(r, dict) else ""

    def open_session(self, agent_id: str, *, ttl: Optional[str] = None,
                     idle_timeout: Optional[str] = None) -> dict:
        """POST /v1/agents/:id/sessions: open a new session on a
        saved profile (returns `cdp_http` bound to a fresh session).
        ttl: "1h" by default, up to "24h", or "until_stopped" (1 credit an
        hour). Temporary browsers already have an implicit session; use their
        `cdp_http` (from create_agent or get_agent) for those."""
        body: dict = {}
        if ttl is not None: body["ttl"] = ttl
        if idle_timeout is not None: body["idle_timeout"] = idle_timeout
        return self._t.request("POST", f"/v1/agents/{agent_id}/sessions", body=body)

    def fingerprint(self, agent_id: str) -> dict:
        """GET /v1/agents/:id/fingerprint — return the wire-level fingerprint
        preview (navigator, screen, webgl, timezone, canvas, audio, tls).
        Lets you pin a saved profile and validate it against your own
        anti-fingerprint test suite before running tasks. Competitor parity-plus:
        browser-use cloud profiles don't expose this at all."""
        return self._t.request("GET", f"/v1/agents/{agent_id}/fingerprint")

    def trust_breakdown(self, agent_id: str) -> dict:
        """GET /v1/agents/:id/trust — return the per-factor breakdown of the
        agent's trust_score (baseline + mode + os + warmup + age + sessions +
        harness signal). Tells you WHY the profile scored what it did and
        which knob to turn to raise it (e.g. add a warmup_recipe, or
        promote a temporary browser to a saved profile)."""
        return self._t.request("GET", f"/v1/agents/{agent_id}/trust")

    def detection_signal(self, agent_id: str) -> dict:
        """GET /v1/agents/:id/detection-signal — return the most-recent
        detection-harness verdict for this profile's fingerprint shape.
        Returns {signal: null} when no recent harness run is on file
        (trust score falls back to the static formula). When populated,
        includes sites_tested + sites_passed + per-site verdicts.
        The empirical proof behind the trust score number."""
        return self._t.request("GET", f"/v1/agents/{agent_id}/detection-signal")

    # ── Downloads and Phantom Live ───────────────────────────────────────

    def list_downloads(self, agent_id: str) -> list[dict]:
        """GET /v1/agents/:id/downloads: the files a running browser has
        downloaded, newest first. Each row: name, size (bytes), modified_at.
        With Playwright a file's name is the last part of
        `await download.path()`. The folder is removed when the browser
        stops, so fetch files first. Free."""
        body = self._t.request("GET", f"/v1/agents/{agent_id}/downloads") or {}
        return list(body.get("files") or [])

    def download_file(self, agent_id: str, name: str) -> bytes:
        """GET /v1/agents/:id/downloads/:name: one downloaded file's bytes.
        `name` comes from list_downloads(). Free."""
        path = f"/v1/agents/{agent_id}/downloads/{urllib.parse.quote(name, safe='')}"
        return self._t.request("GET", path, raw=True, timeout=max(self._t.timeout, 120.0))

    def create_live_link(self, agent_id: str, *, scope: Optional[str] = None,
                         ttl_seconds: Optional[int] = None, job_id: Optional[str] = None) -> dict:
        """POST /v1/agents/:id/live: a Phantom Live link to a running
        browser. scope is "view" (watch only, the default) or "control"
        (click and type). ttl_seconds is 60 to 86400. job_id ties the link
        to one task on that browser and shows its steps.

        Returns {live_url, expires_at, scope, agent_id, job_id?}. A link
        opens once: make one per person or tab, and call this again for
        another. Free."""
        body: dict = {}
        if scope is not None:
            body["scope"] = scope
        if ttl_seconds is not None:
            body["ttl_seconds"] = ttl_seconds
        if job_id is not None:
            body["job_id"] = job_id
        return self._t.request("POST", f"/v1/agents/{agent_id}/live", body=body)

    # ── Page view: observe and act without CDP ───────────────────────────

    def _page_session(self, agent_id: str, tab: Optional[str], session: Optional[str]) -> Optional[str]:
        if session is not None:
            return session or None
        seen = self._page_sessions.get(agent_id)
        if not seen:
            return None
        return seen["tabs"].get(tab or seen["last"])

    def _remember_page(self, agent_id: str, r: Any) -> Any:
        if isinstance(r, dict) and r.get("tab") and r.get("session"):
            seen = self._page_sessions.setdefault(agent_id, {"last": "", "tabs": {}})
            seen["last"] = r["tab"]
            seen["tabs"][r["tab"]] = r["session"]
        return r

    def solve_captcha(self, agent_id: str, *, type: Optional[str] = None) -> CaptchaSolveResult:
        """POST /v1/agents/:id/captcha/solve: solve the captcha on the page
        of a running browser, on both engines, and answer when done (about
        80 s at most). Without ``type`` Browsa looks for the captcha on the
        open pages; ``type`` is one of ``recaptcha_v2``, ``hcaptcha``,
        ``turnstile``, ``image_text``, ``press_and_hold``, ``slider``,
        ``aws_waf``.

        Returns ``{ok, kind, reason?, message?, rounds, seconds, puzzle,
        charged_usd, trial?, trial_left?, trial_message?}``. A solved captcha
        is charged (``charged_usd``); a refusal, a miss and a page with no
        captcha are not. A miss is ``ok`` false with a ``reason``, not an
        exception. Errors: 400 INVALID_CAPTCHA_TYPE (``allowed_types`` in the
        body), 409 AGENT_NOT_RUNNING, CAPTCHA_BUSY, ENGINE_UNSUPPORTED or
        HELD_BY_HUMAN (HeldByHumanError), 501/502 CAPTCHA_UNAVAILABLE, 502
        BROWSER_UNREACHABLE."""
        body: dict = {} if type is None else {"type": type}
        return self._t.request("POST", f"/v1/agents/{agent_id}/captcha/solve", body=body, timeout=180.0)

    def observe(
        self,
        agent_id: str,
        *,
        scope: Optional[str] = None,
        budget: Optional[int] = None,
        expand: Optional[int] = None,
        tab: Optional[str] = None,
        json: bool = False,
        session: Optional[str] = None,
    ) -> dict:
        """POST /v1/agents/:id/observe — the page of a running browser as
        compact text for a model: one line per element, ``[id] role "name"
        state``, inside a token budget. Use the ids with act(). Free.

        scope: ``"viewport"`` (default) lists what is in the viewport and
        counts the rest; ``"page"`` lists the whole page.
        budget: approximate tokens (characters / 4), default 2000, -1 for none.
        expand: id of a container, table, list or select to list in full.
        tab: a tab id from the answer's ``tabs``; default the tab used last.
        json: also return the view as a structure under ``view``.

        Returns a dict: ``text``, ``state`` (``ok``, ``challenge`` on a
        full-page bot check, ``dialog`` with a JavaScript dialog open),
        ``url``, ``title``, ``tabs``, ``session``, ``ids_reset`` and sizes.

        Ids are valid while the server keeps its view session (``session``).
        ``ids_reset`` true means this call started a new one: ids from
        earlier answers are not valid. The client sends the last ``session``
        it saw for you; pass ``session=""`` to send none.
        """
        body: dict = {}
        for k, v in {"scope": scope, "budget": budget, "expand": expand, "tab": tab}.items():
            if v is not None: body[k] = v
        if json: body["json"] = True
        sess = self._page_session(agent_id, tab, session)
        if sess: body["session"] = sess
        r = self._t.request("POST", f"/v1/agents/{agent_id}/observe", body=body, timeout=90.0)
        return self._remember_page(agent_id, r)

    def act(
        self,
        agent_id: str,
        action: Union[str, dict],
        *,
        tab: Optional[str] = None,
        json: bool = False,
        session: Optional[str] = None,
        **fields: Any,
    ) -> dict:
        """POST /v1/agents/:id/act — one action in a running browser, with
        real input events; returns what changed instead of the whole page.
        Free.

        action: ``click``, ``type``, ``press``, ``select``, ``check``,
        ``uncheck``, ``hover``, ``scroll``, ``navigate``, ``back``,
        ``forward``, ``reload``, ``wait``, ``upload`` or ``dialog``, with
        its fields as keyword arguments, or the whole action as a dict::

            c.act(agent_id, "type", id=14, text="10115", clear=True)
            c.act(agent_id, "click", role="button", name="Continue")
            c.act(agent_id, {"action": "navigate", "url": "https://example.com"})

        Fields: ``id`` | ``role`` + ``name`` | ``x`` + ``y`` (click);
        ``text``, ``clear``, ``submit`` (type); ``keys`` (press); ``option``
        (select); ``dy`` | ``to`` (scroll); ``url`` (navigate); ``ms`` |
        ``for_`` + ``text`` / ``id``, ``timeout`` (wait, at most 30000 ms);
        ``files`` (upload); ``accept``, ``text`` (dialog). ``for_`` is sent
        as ``for``.

        ``secret`` instead of ``text`` on ``type`` types a workspace secret
        by reference: ``c.act(agent_id, "type", id=14,
        secret="GITHUB_LOGIN:password")`` (``NAME``, ``NAME:username``,
        ``NAME:password`` or ``TOTP:NAME``). The value never reaches you; it
        is typed only when the page's origin is one of the secret's origins
        (status ``secret_origin`` and nothing typed otherwise).

        Returns a dict: ``text`` (the diff, how the page settled, a new view
        after a navigation), ``status``, ``reason``, ``url``, ``session``,
        ``ids_reset``. ``status`` is ``ok``, ``failed``, ``blocked``,
        ``challenge`` or ``stale``; none of them raises. ``stale``: the id
        is from a view the server no longer has; nothing was done and
        ``text`` carries a new view to pick from.
        """
        body: dict = dict(action) if isinstance(action, dict) else {"action": action}
        for k, v in fields.items():
            if v is not None: body["for" if k == "for_" else k] = v
        if tab is not None: body["tab"] = tab
        if json: body["json"] = True
        sess = self._page_session(agent_id, body.get("tab"), session if session is not None else body.get("session"))
        body.pop("session", None)
        if sess: body["session"] = sess
        r = self._t.request("POST", f"/v1/agents/{agent_id}/act", body=body, timeout=90.0)
        return self._remember_page(agent_id, r)

    def upload(self, agent_id: str, files: List[Any], *, id: Optional[int] = None,
               role: Optional[str] = None, name: Optional[str] = None,
               tab: Optional[str] = None, session: Optional[str] = None) -> dict:
        """POST /v1/agents/:id/act as multipart/form-data: puts files into a
        file input of the page (the ``upload`` action with the bytes). Free.

        ``files``: paths (str or PathLike), ``(name, bytes)`` pairs, or open
        binary file objects. Target the input with ``id`` (from a view) or
        ``role`` + ``name``. At most 10 files and 25 MB in all (413
        PAYLOAD_TOO_LARGE); names must differ; a failure inside the browser is
        422 UPLOAD_FAILED and the page is untouched. Where the server has
        file bytes off, the API answers 404. Returns what act() returns::

            c.upload(agent_id, ["cv.pdf"], id=14)
        """
        action: dict = {"action": "upload"}
        for k, v in (("id", id), ("role", role), ("name", name), ("tab", tab)):
            if v is not None: action[k] = v
        sess = self._page_session(agent_id, tab, session)
        if sess: action["session"] = sess
        parts: list = [("action", None, json.dumps(action).encode("utf-8"))]
        for f in files:
            if isinstance(f, tuple):
                fname, content = f
                parts.append(("file", fname, content if isinstance(content, (bytes, bytearray)) else content.read()))
            elif hasattr(f, "read"):
                parts.append(("file", os.path.basename(str(getattr(f, "name", "file"))), f.read()))
            else:
                with open(f, "rb") as fh:
                    parts.append(("file", os.path.basename(str(f)), fh.read()))
        r = self._t.request("POST", f"/v1/agents/{agent_id}/act", parts=parts, timeout=90.0)
        return self._remember_page(agent_id, r)

    def auto(self, task: str, *, llm: Optional[str] = None,
             llm_api_key: Optional[str] = None, llm_base_url: Optional[str] = None,
             max_steps: Optional[int] = None,
             # Accepted and ignored by the API; use max_credits to cap spend.
             max_cost_usd: Optional[float] = None,
             max_credits: Optional[int] = None,
             country: Optional[str] = None, llm_key_id: Optional[str] = None,
             secret_ids: Optional[List[str]] = None,
             save_secrets: Optional[bool] = None,
             profile_id: Optional[str] = None,
             **opts: Any) -> dict:
        """POST /v1/auto — smart-router. Same body as create_task but the
        platform inspects the task wording:
        - fetch-only ("go to URL, return text/h1/json", no clicks/types)
          short-circuits to /v1/quick/scrape → ~5s response.
        - interactive (clicks, form submits, login flows) falls through
          to the regular task path (job_id + poll).

        Other task fields (e.g. ``reasoning``) pass through as keyword
        arguments.

        Response carries `routed_via: "scrape" | "task"` so you can
        branch your client code accordingly.

        secret_ids / save_secrets: as on create_task(). A task that names a
        secret always runs as an agent task, never the plain fetch.

        profile_id: run on a saved profile (sent as ``agent_id``), as on
        create_task(): a closed profile's browser is opened for the run and
        closed after it; ProfileError PROFILE_IN_USE (409, nothing charged)
        while another automated job uses the profile. Synchronous only;
        ``country`` conflicts with the profile's own settings.
        """
        body: dict = {"task": task}
        if llm is not None: body["llm"] = llm
        if llm_api_key is not None: body["llm_api_key"] = llm_api_key
        if llm_key_id is not None: body["llm_key_id"] = llm_key_id
        if llm_base_url is not None: body["llm_base_url"] = llm_base_url
        if max_steps is not None: body["max_steps"] = max_steps
        if max_cost_usd is not None: body["max_cost_usd"] = max_cost_usd
        if max_credits is not None: body["max_credits"] = max_credits
        if country is not None: body["country"] = country
        if secret_ids is not None: body["secret_ids"] = list(secret_ids)
        if save_secrets is not None: body["save_secrets"] = save_secrets
        if profile_id is not None: body["agent_id"] = profile_id
        body.update(opts)
        return self._t.request("POST", "/v1/auto", body=body, timeout=120.0)

    def connect(self, agent_id: str, *, framework: str = "playwright_py") -> dict:
        """Convenience helper: returns a ready-to-paste connect snippet
        for the given client framework. No round-trip if the agent's
        cdp_url is already in scope — we just format the boilerplate.

        framework choices: 'playwright_py', 'playwright_ts', 'puppeteer_js',
        'curl'. Returns {framework, cdp_http, cdp_url, snippet}.

        To connect from code (and survive a cut connection) use
        ``connect_playwright`` or ``with_reconnect`` instead.

        Competitor-audit 2026-06-09 P0: browser-use cloud forces devs to
        hand-write the connect boilerplate every time. We surface it as
        one SDK call.
        """
        agent = self.get_agent(agent_id)
        profile_id = agent.get("profile_id") or ""
        cdp_ws_base = "wss://" + DEFAULT_CDP_BASE_URL.split("://", 1)[1]
        cdp_http = agent.get("cdp_http") or (
            f"{DEFAULT_CDP_BASE_URL}/api/v1/cdp/{profile_id}" if profile_id else ""
        )
        cdp_url = agent.get("cdp_url") or (
            f"{cdp_ws_base}/api/v1/cdp/{profile_id}/ws/page/..." if profile_id else ""
        )
        if not cdp_http:
            raise RuntimeError(
                f"agent {agent_id} has no CDP URL — is it status=running? "
                f"current status: {agent.get('status', 'unknown')}"
            )
        snippets = {
            "playwright_py": (
                "import asyncio\n"
                "import os\n"
                "from playwright.async_api import async_playwright\n\n"
                f'CDP_URL = "{cdp_http}"\n'
                'API_KEY = os.environ["BROWSA_API_KEY"]\n\n'
                "async def main():\n"
                "    async with async_playwright() as p:\n"
                '        browser = await p.chromium.connect_over_cdp(CDP_URL, headers={"X-API-Key": API_KEY})\n'
                "        context = browser.contexts[0]\n"
                "        page = context.pages[0] if context.pages else await context.new_page()\n"
                '        await page.goto("https://example.com")\n'
                "        print(await page.title())\n"
                "        await browser.close()\n\n"
                "asyncio.run(main())\n"
            ),
            "playwright_ts": (
                'import { chromium } from "playwright";\n\n'
                f'const CDP_URL = "{cdp_http}";\n'
                "const API_KEY = process.env.BROWSA_API_KEY!;\n\n"
                'const browser = await chromium.connectOverCDP(CDP_URL, { headers: { "X-API-Key": API_KEY } });\n'
                "const context = browser.contexts()[0];\n"
                "const page = context.pages()[0] ?? await context.newPage();\n"
                'await page.goto("https://example.com");\n'
                "console.log(await page.title());\n"
                "await browser.close();\n"
            ),
            "puppeteer_js": (
                'import puppeteer from "puppeteer";\n\n'
                f'const CDP_URL = "{cdp_http}";\n'
                "const API_KEY = process.env.BROWSA_API_KEY;\n\n"
                'const browser = await puppeteer.connect({ browserURL: CDP_URL, headers: { "X-API-Key": API_KEY } });\n'
                "const page = await browser.newPage();\n"
                'await page.goto("https://example.com");\n'
                "console.log(await page.title());\n"
                "await browser.disconnect();\n"
            ),
            "curl": (
                "# CDP HTTP endpoint (Playwright/Puppeteer call this for /json/version):\n"
                f'curl -H "X-API-Key: {self._t.api_key[:14]}..." {cdp_http}/json/version\n\n'
                "# Page-level CDP WebSocket (needs auth; for raw CDP clients, not Playwright/Puppeteer):\n"
                f"# {cdp_url}\n"
            ),
        }
        if framework not in snippets:
            raise ValueError(
                f"unknown framework {framework!r} — "
                f"choose from {list(snippets.keys())}"
            )
        return {
            "framework": framework,
            "cdp_http": cdp_http,
            "cdp_url": cdp_url,
            "snippet": snippets[framework],
        }

    def cdp_url(self, agent_id: str, *, attempts: int = 5, sleep: Any = time.sleep) -> str:
        """A fresh CDP address (``cdp_http``) for a running browser:
        GET /v1/agents/:id/cdp. Retries network errors, 502/503/504 and
        409 AGENT_NOT_RUNNING (the browser may still be starting): 5 tries,
        waits 0.5 s doubling to 8 s with some jitter, about 30 s at most.
        401, 402, 404 and other 4xx are raised at once as the usual typed
        error. Connect with the ``X-API-Key`` header, or use
        ``connect_playwright``. ``sleep`` is a hook for tests."""
        started = time.monotonic()
        i = 0
        while True:
            try:
                r = self._t.request("GET", f"/v1/agents/{_q(agent_id)}/cdp", retries=0)
            except errors.BrowsaError as e:
                if not _cdp_retryable(e) or i + 1 >= attempts or time.monotonic() - started > 30:
                    raise
                sleep(_cdp_delay(i))
                i += 1
                continue
            if not isinstance(r, dict) or not r.get("cdp_http"):
                raise errors.BrowsaError(
                    f"Phantom browser {agent_id} answered without a connect address", code="NO_CDP_ADDRESS", status=200)
            return r["cdp_http"]

    def _pinned_firefox_playwright(self) -> Optional[str]:
        try:
            return ((self.limits().get("engine_features") or {}).get("firefox") or {}).get("playwright_version")
        except Exception:
            return None

    def connect_playwright(self, agent_id: str, *, attempts: int = 5, timeout_ms: Optional[int] = None) -> Any:
        """Attach Playwright to a running browser and return the connected
        sync ``Browser``. Needs ``playwright`` installed. Closing it leaves
        the browser running; ``browser.close()`` also stops the Playwright
        driver this call started. Chrome family: ``chromium.connect_over_cdp``.
        Firefox family (``engine="firefox"``, the browser has ``playwright_ws``):
        ``firefox.connect``, which needs the Playwright version the API pins
        (limits() ``engine_features["firefox"]["playwright_version"]``, 1.62
        now); another major.minor gives a warning, and the error of a failed
        connect then names it."""
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            raise ImportError("playwright is not installed. Install it with: pip install playwright") from None
        agent = self.get_agent(agent_id)
        ff = agent.get("engine") == "firefox" or bool(agent.get("playwright_ws"))
        if ff and not agent.get("playwright_ws"):
            raise errors.BrowsaError(
                f"Firefox family browser {agent_id} has no playwright_ws yet (is it running?)", code="NO_PLAYWRIGHT_WS", status=200)
        url = agent["playwright_ws"] if ff else self.cdp_url(agent_id, attempts=attempts)
        mismatch = _firefox_mismatch(self._pinned_firefox_playwright(), _installed_playwright()) if ff else ""
        if mismatch:
            warnings.warn(f"browsa: {mismatch}", stacklevel=2)
        pw = sync_playwright().start()
        try:
            kw: dict = {"headers": {"X-API-Key": self._t.api_key}}
            if timeout_ms:
                kw["timeout"] = timeout_ms
            browser = pw.firefox.connect(url, **kw) if ff else pw.chromium.connect_over_cdp(url, **kw)
        except Exception as e:
            pw.stop()
            if mismatch:
                raise RuntimeError(f"{e} ({mismatch})") from e
            raise
        browser._browsa_pw = pw
        close = browser.close

        def close_and_stop(*args: Any, **kw: Any) -> Any:  # the driver stops with the browser
            try:
                return close(*args, **kw)
            finally:
                try:
                    pw.stop()
                except Exception:
                    pass

        browser.close = close_and_stop
        return browser

    def with_reconnect(self, agent_id: str, fn: Any, *, max_reconnects: int = 3, attempts: int = 5,
                       sleep: Any = time.sleep, connector: Any = None) -> Any:
        """Run ``fn(browser)`` with a Playwright browser and, when the
        connection is cut while the Phantom browser is still running (a
        service restart closes it with code 1001, or a network blip), fetch a
        fresh address, connect again and call ``fn`` again, up to
        ``max_reconnects`` times. Returns what ``fn`` returns.

        ``fn`` starts again from its beginning on every reconnect. The
        browser itself was never closed, so its pages are still open: take
        the existing page (``browser.contexts[0].pages[0]``) instead of
        assuming a fresh one.

        It does not reconnect when the browser was stopped, expired or ran
        out of credits: it raises an APIError (``code`` AGENT_NOT_RUNNING,
        ``body["stop_reason"]``) that says why. Errors raised by ``fn`` while
        the connection is fine are passed on unchanged. ``connector(cdp_http,
        headers)`` replaces the Playwright connect step (for tests); it must
        return an object with ``is_connected()`` and ``close()``."""
        n = 0
        while True:
            k = 0
            while True:  # after a drop the host may be unreachable for a few seconds (a restart): retry the connect itself
                try:
                    if connector is not None:
                        browser = connector(self.cdp_url(agent_id, attempts=attempts, sleep=sleep), {"X-API-Key": self._t.api_key})
                    else:
                        browser = self.connect_playwright(agent_id, attempts=attempts)
                    break
                except Exception as e:
                    k += 1
                    if n == 0:
                        raise
                    gone = isinstance(e, errors.BrowsaError) and (e.status == 404 or e.code == "AGENT_NOT_RUNNING")
                    if gone or k >= attempts:
                        raise _connect_failed(agent_id, k, e) from e
                    if isinstance(e, errors.BrowsaError) and e.status and e.status < 500:
                        raise
                    sleep(backoff_s(k - 1))
            try:
                result = fn(browser)
            except Exception:
                if browser.is_connected():
                    _close_browser(browser)
                    raise
            else:
                _close_browser(browser)
                return result
            _close_browser(browser)
            try:
                agent = self.get_agent(agent_id)
            except errors.NotFoundError:  # a stopped browser can be gone by now: that is a stop too
                agent = {"status": "closed", "stop_reason": "stopped"}
            if agent.get("status") and agent.get("status") != "running":
                raise _not_running(agent_id, agent)
            if n >= max_reconnects:
                raise _reconnect_limit(agent_id, n, max_reconnects)
            n += 1

    # ── API keys ──────────────────────────────────────────────────────────

    def mint_key(self, *, name: str) -> dict:
        """POST /v1/keys — mint a new API key.

        IMPORTANT: The full secret is returned EXACTLY ONCE in the `secret`
        field. The dashboard surface only ever has the prefix after this
        call. Copy + store it immediately.
        """
        return self._t.request("POST", "/v1/keys", body={"name": name})

    def revoke_key(self, key_id: str) -> None:
        """DELETE /v1/keys/:id — revoke. Idempotent; revoked keys cannot
        be unrevoked."""
        self._t.request("DELETE", f"/v1/keys/{key_id}")

    def set_key_budget(self, key_id: str, monthly_budget_credits: Optional[int]) -> dict:
        """PUT /v1/keys/:id/budget — set this key's monthly spending limit in
        credits (1 to 1000000), or None to remove it. Once the key's spend
        this UTC month plus a new action's cost would go over it, new
        browsers, sessions and tasks started with the key get 402
        KEY_BUDGET_REACHED; work already running may finish. Returns
        {id, monthly_budget_credits, spent_this_month, resets_at}.
        list_keys() rows carry monthly_budget_credits and spent_this_month."""
        return self._t.request("PUT", f"/v1/keys/{key_id}/budget",
                               body={"monthly_budget_credits": monthly_budget_credits})

    def list_team(self) -> dict:
        return self._t.request("GET", "/v1/team/members")

    # ── Saved profiles (/v1/profiles) ─────────────────────────────
    # A saved profile keeps cookies, logins and fingerprint between browsers.
    # The older names (create_agent(persona=...), list_identities,
    # open_session) are the same thing and still work.

    def create_profile(self, *, name: Optional[str] = None, notes: Optional[str] = None,
                       country: Optional[str] = None, os_type: Optional[str] = None,
                       ja3_profile: Optional[str] = None,
                       screen_resolution: Optional[str] = None,
                       cores: Optional[int] = None, device_memory: Optional[int] = None,
                       fingerprint_seed: Optional[int] = None,
                       webrtc_mode: Optional[str] = None,
                       geolocation_mode: Optional[str] = None,
                       geolocation_data: Optional[str] = None,
                       media_devices_mode: Optional[str] = None,
                       port_scan_protection: Optional[str] = None,
                       proxy: Optional[Proxy] = None,
                       proxy_id: Optional[str] = None,
                       idle_timeout: Optional[str] = None,
                       captcha: Optional[str] = None,
                       tags: Optional[list[str]] = None,
                       favorite: Optional[bool] = None,
                       timezone: Optional[str] = None,
                       languages: Any = None,
                       startup: Optional[str] = None,
                       extensions: Optional[list[str]] = None,
                       status_label: Optional[str] = None,
                       storage_mode: Optional[str] = None,
                       engine: Optional[str] = None,
                       match_exit: Optional[bool] = None,
                       initial_url: Optional[str] = None,
                       ttl: Optional[str] = None,
                       until_stopped: Optional[bool] = None,
                       record: Optional[bool] = None,
                       idempotency_key: Optional[str] = None,
                       **opts: Any) -> dict:
        """POST /v1/profiles: create a saved profile and open its first
        browser. A saved profile keeps its cookies, logins and fingerprint
        between browsers. Charges 10 credits ($1.00) now and 10 more every
        30 days. ``name`` (up to 80 characters) and ``notes`` (up to 1500)
        can be changed later with update_profile(). ``tags`` (up to 10, each
        1 to 24 characters) and ``favorite`` set the labels and the star. The
        other options are those of create_agent() (``os_type="android"`` gives
        the profile a phone, which it keeps). ``timezone`` (an IANA name,
        or ``"auto"``, the default, to follow the exit country), ``languages``
        (1 to 6 tags, most preferred first; ``[]`` or ``"auto"`` follows the
        exit country), ``startup`` (``"start_page"`` or ``"restore"``) and
        ``extensions`` (up to 5 ids from list_extensions()) are saved with the
        profile. A timezone or language that does not match the exit country
        can look unusual to a site. ``status_label`` is a label of your own
        ("active", "warming_up", "banned"; a lower-case slug of at most 32
        characters). ``storage_mode="clear_on_close"`` makes every browser on
        the profile start with empty storage (the default "keep" keeps
        cookies and logins). In a workspace that requires a proxy
        (set_workspace_settings()), a create without one is 409
        PROXY_REQUIRED. ``engine`` ("chrome", the default, or "firefox", the
        Firefox family; see create_agent()) is fixed when the profile is
        created. ``match_exit=True`` keeps the timezone and languages
        automatic, so they follow the exit at every launch (400 together
        with a pinned ``timezone`` or ``languages``; read only where the exit
        check is switched on). ``initial_url`` is the page the first browser opens
        on, ``ttl`` (e.g. "30m", up to 24h) or ``until_stopped=True`` set how
        long it runs, ``record=True`` records its screen (Chrome family).
        The older way is create_agent(persona=...)."""
        body: dict = {}
        for k, v in {
            "name": name, "notes": notes, "country": country, "os_type": os_type,
            "ja3_profile": ja3_profile, "screen_resolution": screen_resolution,
            "cores": cores, "device_memory": device_memory,
            "fingerprint_seed": fingerprint_seed,
            "webrtc_mode": webrtc_mode, "geolocation_mode": geolocation_mode,
            "geolocation_data": geolocation_data, "media_devices_mode": media_devices_mode,
            "port_scan_protection": port_scan_protection, "proxy": proxy,
            "proxy_id": proxy_id, "idle_timeout": idle_timeout, "captcha": captcha,
            "tags": tags, "favorite": favorite, "timezone": timezone,
            "languages": languages, "startup": startup, "extensions": extensions,
            "status_label": status_label, "storage_mode": storage_mode,
            "engine": engine, "match_exit": match_exit, "initial_url": initial_url,
            "ttl": ttl, "until_stopped": until_stopped, "record": record,
        }.items():
            if v is not None:
                body[k] = v
        body.update(opts)
        headers = {"Idempotency-Key": idempotency_key} if idempotency_key else None
        return self._t.request("POST", "/v1/profiles", body=body, extra_headers=headers)

    def list_profiles(self, *, include_deleted: bool = False, limit: Optional[int] = None,
                      status: Optional[str] = None, tag: Optional[str] = None,
                      favorite: Optional[bool] = None, status_label: Optional[str] = None,
                      q: Optional[str] = None, include_data_used: bool = False,
                      state: Optional[str] = None) -> list[dict]:
        """GET /v1/profiles: the workspace's saved profiles, newest first.
        Deleted ones only with ``include_deleted=True``. ``tag`` keeps the
        profiles carrying that tag (case-insensitive), ``favorite=True`` or
        ``False`` keeps the starred or the other ones, ``limit`` takes the
        newest N (1 to 200, default 50). ``status_label`` keeps the profiles
        with that status label (``status`` is the record's own status, not
        the label). ``q`` searches (at most 200 characters): free words must
        all be in the name or the notes; ``tag:x``, ``status:x`` (the label)
        and ``state:x`` (open, closed, creating, deleted, failed) narrow the
        list. ``include_data_used=True`` adds ``data_used`` to each profile.
        ``state="trashed"`` lists the trash (list_trashed_profiles() does the
        same). (list_identities() is the older name and also returns temporary
        browsers.)"""
        body = self._t.request("GET", "/v1/profiles", query={
            "limit": limit, "include_deleted": "true" if include_deleted else None, "status": status,
            "tag": tag, "favorite": None if favorite is None else ("true" if favorite else "false"),
            "status_label": status_label, "q": q, "include": "data_used" if include_data_used else None,
            "state": state})
        return list((body or {}).get("agents") or []) if isinstance(body, dict) else []

    def profile_tags(self) -> list[dict]:
        """GET /v1/profiles/tags: every tag on an existing saved profile with
        how many profiles carry it, sorted by tag: ``[{"tag": "shop", "count": 3}]``."""
        body = self._t.request("GET", "/v1/profiles/tags")
        return list((body or {}).get("tags") or []) if isinstance(body, dict) else []

    def limits(self) -> dict:
        """GET /v1/limits: the workspace's limits, ``engines`` and what each
        engine supports (``engine_features``: operating systems in
        ``os_types``, extensions, live view, recording), and which optional
        ``features`` are on. Free."""
        return self._t.request("GET", "/v1/limits")

    def fingerprint_checks(self) -> FingerprintChecks:
        """GET /v1/fingerprints/checks: what was measured on the live browser
        engine, per system, detector and exit. Included with browser usage.
        404 where the fingerprint routes are not switched on."""
        return self._t.request("GET", "/v1/fingerprints/checks")

    def generate_fingerprints(self, *, os: Optional[str] = None, timezone: Optional[str] = None,
                              languages: Optional[list[str]] = None, seed: Optional[int] = None,
                              count: Optional[int] = None) -> list[dict]:
        """POST /v1/fingerprints/generate: 1 to 20 Linux fingerprints
        (``count``), reproducible by ``seed``: ``[{"seed": 7, "fingerprint": {...}}]``.
        Windows, Mac and Android phone identities are applied at launch, so ``os`` is "linux"
        only. Included with browser usage."""
        body = {k: v for k, v in {"os": os, "timezone": timezone, "languages": languages,
                                  "seed": seed, "count": count}.items() if v is not None}
        r = self._t.request("POST", "/v1/fingerprints/generate", body=body)
        return list((r or {}).get("fingerprints") or []) if isinstance(r, dict) else []

    def verified_fingerprint(self, *, os: Optional[str] = None, timezone: Optional[str] = None,
                             languages: Optional[list[str]] = None) -> dict:
        """POST /v1/fingerprints/verified: one Linux fingerprint that passed in a
        real browser on the live engine: ``{seed, fingerprint, verified}``.
        NotFoundError NO_VERIFIED_FINGERPRINT when none is yet. Included with browser usage."""
        body = {k: v for k, v in {"os": os, "timezone": timezone, "languages": languages}.items() if v is not None}
        return self._t.request("POST", "/v1/fingerprints/verified", body=body)

    def upgrade_profile_identity(self, profile_id: str) -> IdentityUpgrade:
        """POST /v1/profiles/:id/identity/upgrade: a saved Windows profile made
        before 2026-12-25 21:57 UTC wears the current Windows identity from its
        next launch (``identity_upgrade_available`` says when this succeeds).
        Cookies and settings stay. Included with browser usage. ProfileError
        NOT_WINDOWS, NOT_CHROME_FAMILY, ALREADY_CURRENT or SESSION_OPEN (close
        the browser first)."""
        return self._t.request("POST", f"/v1/profiles/{_q(profile_id)}/identity/upgrade")

    def bulk_profiles(self, ids: list[str], action: str, *, tags: Optional[list[str]] = None,
                      permanent: bool = False) -> list[dict]:
        """POST /v1/profiles/bulk: one action on 1 to 50 saved profiles.
        ``action`` is "close", "delete" (to the trash where it is on; ``permanent=True``
        deletes for good), "tag", "untag" (these two
        need ``tags``), "favorite" or "unfavorite". Returns one
        ``{"id", "ok", "error"?}`` per id, in the order sent: a failure on one
        id does not raise, check ``ok``. For the newer actions see
        set_profile_status(), bulk_update_profiles() and
        bulk_open_profiles()."""
        body: dict = {"ids": list(ids), "action": action}
        if tags is not None:
            body["tags"] = tags
        if permanent:
            body["permanent"] = True
        r = self._t.request("POST", "/v1/profiles/bulk", body=body)
        return list((r or {}).get("results") or []) if isinstance(r, dict) else []

    def set_profile_status(self, ids: list[str], status_label: Optional[str]) -> list[dict]:
        """POST /v1/profiles/bulk, action "set_status": set the status label
        of 1 to 50 saved profiles ("active", "warming_up", "banned" or any
        lower-case slug); ``None`` clears it. One ``{"id", "ok", "error"?}``
        per id. For one profile, update_profile(status_label=...) does the
        same. Free."""
        r = self._t.request("POST", "/v1/profiles/bulk",
                            body={"ids": list(ids), "action": "set_status", "status_label": status_label})
        return list((r or {}).get("results") or []) if isinstance(r, dict) else []

    def bulk_update_profiles(self, ids: list[str], settings: dict) -> list[dict]:
        """POST /v1/profiles/bulk, action "update": apply the same
        ``settings`` (the fields of update_profile() as the API names them,
        for example ``{"timezone": "Europe/Berlin", "tags": ["eu"]}``) to 1
        to 50 saved profiles. Each is checked as a single update; ``name`` is
        refused. One ``{"id", "ok", "error"?}`` per id. Free."""
        r = self._t.request("POST", "/v1/profiles/bulk",
                            body={"ids": list(ids), "action": "update", "settings": settings})
        return list((r or {}).get("results") or []) if isinstance(r, dict) else []

    def bulk_open_profiles(self, ids: list[str], *, max_browsers: int,
                           idempotency_key: Optional[str] = None) -> dict:
        """POST /v1/profiles/bulk, action "open": open a browser on each
        saved profile, at the price of open_profile(); one already open is
        answered as it is, free. ``max_browsers`` is the most browsers this
        call may open, at most the workspace's browser limit; more ids than
        that is 422 TOO_MANY_PROFILES and nothing opens. Returns
        ``{"opened", "already_open", "failed", "results": [{"id", "ok",
        "opened"?, "browser"?, "error"?}]}``. The API needs an
        Idempotency-Key: pass ``idempotency_key`` to make a retry safe; a
        random one is sent when you leave it out."""
        return self._t.request("POST", "/v1/profiles/bulk",
                               body={"ids": list(ids), "action": "open", "max_browsers": max_browsers},
                               extra_headers={"Idempotency-Key": idempotency_key or str(uuid.uuid4())})

    def bulk_create_profiles(self, count: int, *, from_profile_id: Optional[str] = None,
                             settings: Optional[dict] = None, proxy_ids: Optional[list[str]] = None,
                             name_pattern: Optional[str] = None, start: Optional[int] = None,
                             idempotency_key: Optional[str] = None) -> dict:
        """POST /v1/profiles/bulk-create: 1 to 50 saved profiles from one
        template, either an existing profile (``from_profile_id``, copied as
        clone_profile() copies) or ``settings`` (the body of a single create
        as the API names it, without name; ``{}`` for the defaults). Pass
        exactly one. ``name_pattern`` names them ("shop-{n}"; ``{n}`` counts
        from ``start``, default 1). With ``proxy_ids``, profile i gets saved
        proxy i: at least ``count`` ids, none twice. Names, proxies, free
        browser slots and the balance are checked before anything is created
        or charged. Each profile costs what create_profile() costs and is
        left closed. Returns ``{"requested", "created", "failed",
        "not_started", "complete", "charged_usd", "results", "next_start"?}``:
        when ``complete`` is False the run stopped early, and ``next_start``
        is the ``start`` for a follow-up call. The API needs an
        Idempotency-Key: pass ``idempotency_key`` to make a retry safe; a
        random one is sent when you leave it out."""
        body: dict = {"count": count}
        for k, v in {"from_profile_id": from_profile_id, "settings": settings, "proxy_ids": proxy_ids,
                     "name_pattern": name_pattern, "start": start}.items():
            if v is not None:
                body[k] = v
        return self._t.request("POST", "/v1/profiles/bulk-create", body=body,
                               extra_headers={"Idempotency-Key": idempotency_key or str(uuid.uuid4())})

    def export_profile(self, profile_id: str, *, cookies: bool = True) -> dict:
        """GET /v1/profiles/:id/export: the profile as one document (a dict:
        name, settings, exit kind, tags, notes, favorite, status label and the
        cookies of its open browser). The document contains live sign-ins:
        whoever holds it can use the accounts the profile is signed in to, so
        store it like a password. It never holds the fingerprint, a proxy's
        address or password, or secrets. The cookies come from the open
        browser: with none open this is ProfileError NO_OPEN_SESSION, or pass
        ``cookies=False`` for the document without them. Needs an API key
        without scopes or with the "profiles:write" scope."""
        return self._t.request("GET", f"/v1/profiles/{_q(profile_id)}/export",
                               query={"cookies": None if cookies else "skip"})

    def import_profile(self, document: dict, *, name: Optional[str] = None, proxy: Any = _UNSET,
                       proxy_id: Optional[str] = None, persist_session: Optional[bool] = None,
                       idempotency_key: Optional[str] = None) -> dict:
        """POST /v1/profiles/import: a new saved profile from the document
        export_profile() returned. Priced and checked as create_profile(),
        with a new id and a new fingerprint; the document's cookies are set in
        its first browser and the answer's ``import`` says what was set.
        ``name`` wins over the document's. A document from a profile on a
        saved proxy or a proxy of your own does not carry that proxy: pass
        ``proxy`` (``None`` for none) or ``proxy_id``, else ProfileError
        PROXY_NOT_COPYABLE. ``persist_session=True`` keeps cookies without an
        expiry for 30 days."""
        body: dict = {"document": document}
        if name is not None:
            body["name"] = name
        if proxy is not _UNSET:
            body["proxy"] = proxy
        if proxy_id is not None:
            body["proxy_id"] = proxy_id
        if persist_session is not None:
            body["persist_session"] = persist_session
        headers = {"Idempotency-Key": idempotency_key} if idempotency_key else None
        return self._t.request("POST", "/v1/profiles/import", body=body, extra_headers=headers)

    # ── Workspace settings and saved proxies ──────────────────────

    def workspace_settings(self) -> dict:
        """GET /v1/workspace/settings: ``{"require_proxy": bool}``."""
        return self._t.request("GET", "/v1/workspace/settings")

    def set_workspace_settings(self, *, require_proxy: bool) -> dict:
        """PUT /v1/workspace/settings. ``require_proxy=True``: a browser or
        saved profile created or opened without a proxy (your own, a saved
        one, or Browsa's proxy network) is refused with 409 PROXY_REQUIRED and
        nothing is charged. Returns the settings as stored."""
        return self._t.request("PUT", "/v1/workspace/settings", body={"require_proxy": require_proxy})

    def create_proxy(self, **fields: Any) -> dict:
        """POST /v1/proxies: save the settings of a proxy of your own
        (``name``, ``type``, ``host``, ``port`` or ``server``, ``username``,
        ``password``, ``country``) so ``proxy_id`` can stand in for ``proxy``.
        ``rotate_url`` is your proxy provider's link that changes the exit
        address; like the password it is stored encrypted and never returned
        (the proxy shows ``has_rotate_url``)."""
        return self._t.request("POST", "/v1/proxies", body=fields)

    def update_proxy(self, proxy_id: str, **fields: Any) -> dict:
        """PATCH /v1/proxies/:id: change the fields you pass.
        ``rotate_url=""`` removes the rotation link."""
        return self._t.request("PATCH", f"/v1/proxies/{_q(proxy_id)}", body=fields)

    def rotate_proxy(self, proxy_id: str) -> dict:
        """POST /v1/proxies/:id/rotate: request the saved proxy's rotation
        link once and check the proxy again: ``{"id", "rotated", "status",
        "elapsed_ms", "check", "check_error"?}``. ``rotated`` True means the
        link answered 2xx; compare ``check["exit"]["ip"]`` with the address
        before. Once a minute per proxy (RateLimitError). 409 NO_ROTATE_URL
        without a link, 422 PROXY_ROTATE_FAILED when the link did not answer
        2xx in time."""
        return self._t.request("POST", f"/v1/proxies/{_q(proxy_id)}/rotate")

    def clone_profile(self, profile_id: str, *, name: Optional[str] = None,
                      tags: Optional[list[str]] = None, proxy: Any = _UNSET,
                      proxy_id: Optional[str] = None,
                      idempotency_key: Optional[str] = None) -> dict:
        """POST /v1/profiles/:id/clone: a new saved profile with the settings
        of another (new fingerprint, no cookies or notes), with its first
        browser open. Charged like create_profile() (10 credits). Without
        ``name`` it is the source's name plus " (copy)"; without ``tags`` it
        gets the source's. ``proxy`` (a dict, or None for no proxy) or
        ``proxy_id`` are only for a source whose exit cannot be copied
        (otherwise ProfileError PROXY_NOT_COPYABLE)."""
        body: dict = {}
        if name is not None:
            body["name"] = name
        if tags is not None:
            body["tags"] = tags
        if proxy is not _UNSET:
            body["proxy"] = proxy
        if proxy_id is not None:
            body["proxy_id"] = proxy_id
        headers = {"Idempotency-Key": idempotency_key} if idempotency_key else None
        return self._t.request("POST", f"/v1/profiles/{profile_id}/clone", body=body, extra_headers=headers)

    def get_profile(self, profile_id: str, *, include_deleted: bool = False) -> dict:
        """GET /v1/profiles/:id. A temporary browser's id is a NotFoundError.
        ``include_deleted=True`` also reads a deleted profile."""
        return self._t.request("GET", f"/v1/profiles/{profile_id}",
                               query={"include_deleted": "true" if include_deleted else None})

    def update_profile(self, profile_id: str, *, name: Optional[str] = None,
                       notes: Optional[str] = None, tags: Optional[list[str]] = None,
                       favorite: Optional[bool] = None, proxy: Any = _UNSET,
                       proxy_id: Optional[str] = None,
                       country: Optional[str] = None,
                       initial_url: Optional[str] = None,
                       screen_resolution: Optional[str] = None,
                       webrtc_mode: Optional[str] = None,
                       geolocation_mode: Optional[str] = None,
                       geolocation_data: Optional[str] = None,
                       media_devices_mode: Optional[str] = None,
                       port_scan_protection: Optional[str] = None,
                       captcha: Optional[str] = None,
                       timezone: Optional[str] = None,
                       languages: Any = None,
                       startup: Optional[str] = None,
                       extensions: Optional[list[str]] = None,
                       cores: Optional[int] = None,
                       device_memory: Optional[int] = None,
                       status_label: Any = _UNSET,
                       storage_mode: Optional[str] = None,
                       match_exit: Optional[bool] = None,
                       reset_location: Optional[bool] = None) -> dict:
        """PATCH /v1/profiles/:id: set any of ``name``, ``notes``, ``tags``
        (replaces the whole list; ``[]`` clears it) and ``favorite``. A field
        you leave out stays; an empty string clears name or notes. Free.

        Change location: ``proxy`` (``{"network": "residential", "country":
        "de"}``, your own proxy, or ``None`` for no proxy), ``proxy_id`` (a
        saved proxy) or ``country`` alone (a new country on the proxy
        network). Only while no browser is open (else ProfileError
        SESSION_OPEN: close_profile() first); it applies from the next
        open_profile(). The answer's ``exit_setting`` shows the new choice.

        Change settings: ``initial_url`` (``""`` clears it), ``screen_resolution``,
        ``webrtc_mode``, ``geolocation_mode``, ``geolocation_data``,
        ``media_devices_mode``, ``port_scan_protection``, ``cores`` and
        ``device_memory`` (as at creation; 0 = automatic), ``captcha``,
        ``timezone`` (IANA name or ``"auto"``), ``languages`` (1 to 6 tags, or
        ``[]``/``"auto"``), ``startup`` (``"start_page"`` or ``"restore"``) and
        ``extensions`` (replaces the list with up to 5 ids from
        list_extensions(); ``[]`` removes them all). Same terms as a location
        change: SESSION_OPEN while a browser is open, applied from the next
        open_profile(). ``os_type`` can't be changed (ProfileError
        SETTING_FIXED). A timezone or language that does not match the exit
        country can look unusual to a site.

        ``status_label`` sets the profile's status label (``None`` clears
        it). ``storage_mode`` is "keep" or "clear_on_close" (every browser
        starts with empty storage) and takes effect at the next open.

        ``match_exit=True`` or ``reset_location=True`` (the same thing here)
        clears a pinned timezone and languages so both follow the exit
        again; the answer then carries ``exit_check``. Together with a pinned
        ``timezone`` or ``languages`` in the same call the API answers 400.
        Read only where the exit check is switched on."""
        body: dict = {}
        if status_label is not _UNSET:
            body["status_label"] = status_label
        if storage_mode is not None:
            body["storage_mode"] = storage_mode
        if name is not None:
            body["name"] = name
        if notes is not None:
            body["notes"] = notes
        if tags is not None:
            body["tags"] = tags
        if favorite is not None:
            body["favorite"] = favorite
        if proxy is not _UNSET:
            body["proxy"] = proxy
        if proxy_id is not None:
            body["proxy_id"] = proxy_id
        if country is not None:
            body["country"] = country
        for k, v in {
            "initial_url": initial_url, "screen_resolution": screen_resolution, "webrtc_mode": webrtc_mode,
            "geolocation_mode": geolocation_mode, "geolocation_data": geolocation_data,
            "media_devices_mode": media_devices_mode, "port_scan_protection": port_scan_protection,
            "captcha": captcha, "timezone": timezone, "languages": languages, "startup": startup,
            "extensions": extensions, "cores": cores, "device_memory": device_memory,
            "match_exit": match_exit, "reset_location": reset_location,
        }.items():
            if v is not None:
                body[k] = v
        if not body:
            raise ValueError("update_profile: pass at least one field to change (name, notes, tags, favorite, proxy, proxy_id, country or a setting)")
        return self._t.request("PATCH", f"/v1/profiles/{profile_id}", body=body)

    def delete_profile(self, profile_id: str, *, permanent: bool = False) -> Optional[dict]:
        """DELETE /v1/profiles/:id. Where the trash is on, the profile moves
        to the trash and the answer is ``{"id", "state": "trashed",
        "trashed_at", "purge_after"}``: restore_profile() brings it back until
        ``purge_after``. Elsewhere, and always with ``permanent=True``, it is
        deleted for good with its cookies and logins and None is returned.
        To stop only the browser use close_profile()."""
        return self._t.request("DELETE", f"/v1/profiles/{profile_id}",
                               query={"permanent": "true" if permanent else None}) or None

    def list_trashed_profiles(self, *, limit: Optional[int] = None) -> list[dict]:
        """GET /v1/profiles?state=trashed: the saved profiles in the trash,
        each with ``trashed_at`` and ``purge_after``."""
        body = self._t.request("GET", "/v1/profiles", query={"state": "trashed", "limit": limit})
        return list((body or {}).get("agents") or []) if isinstance(body, dict) else []

    def restore_profile(self, profile_id: str) -> dict:
        """POST /v1/profiles/:id/restore: take a saved profile back out of the
        trash: ``{"restored": True, "renewal_usd", "storage_usd", "profile"}``
        (the two amounts are what the restore charged). 409
        PROFILE_NOT_TRASHED when it is not there, 410 TRASH_EXPIRED after
        ``purge_after``."""
        return self._t.request("POST", f"/v1/profiles/{profile_id}/restore")

    def network_log(self, agent_id: str, *, since: Optional[str] = None, limit: Optional[int] = None) -> dict:
        """GET /v1/agents/:id/network: the requests a running browser's pages
        made, oldest first (a NetworkLog), with masked addresses and header
        names only: no header values, bodies or cookies. It records while a
        page-view session is attached, that is after observe() or act().
        ``since`` is the ``next_cursor`` of the answer before; ``limit`` is 1
        to 200 (default 100). Free."""
        return self._t.request("GET", f"/v1/agents/{agent_id}/network", query={"since": since, "limit": limit})

    def network_log_har(self, agent_id: str, *, limit: Optional[int] = None) -> dict:
        """GET /v1/agents/:id/network?format=har: the same log as a parsed
        HAR 1.2 document (``{"log": {"entries": [...]}}``): start time,
        duration, method, masked address, query string and status per entry;
        header lists and cookies are empty. ``limit`` defaults to the whole
        log (500). Free. Save it with ``json.dump(har, f)``."""
        r = self._t.request("GET", f"/v1/agents/{agent_id}/network", query={"format": "har", "limit": limit})
        return json.loads(r) if isinstance(r, (bytes, bytearray, str)) else r

    def computer(self, agent_id: str, action: str, *, tab: Optional[str] = None, **options: Any) -> dict:
        """POST /v1/agents/:id/computer: one pixel-coordinate action for
        computer-use models. Free, like act().

        action: ``screenshot``, ``mouse_move``, ``left_click``,
        ``right_click``, ``double_click``, ``drag``, ``scroll``, ``key``,
        ``type`` or ``wait``. Options: ``x``, ``y`` (viewport CSS pixels;
        mouse_move, the clicks, a drag's start, a scroll's position),
        ``to_x``, ``to_y`` (drag end), ``delta_x``, ``delta_y`` (scroll),
        ``key`` (``"ctrl+a"``), ``text``, ``ms`` (wait, at most 30000),
        ``screenshot_after``, ``space`` (``"viewport"``, the default, or
        ``"screenshot"``: x, y, to_x, to_y are then pixels of the
        screenshot the API returns and the server divides by the scale)::

            shot = c.computer(agent_id, "screenshot")
            x, y = to_viewport_point(320, 180, shot["screenshot"]["scale"])
            c.computer(agent_id, "left_click", x=x, y=y)

        Returns ``{"ok", "width", "height", "screenshot"?}``: width and
        height are the viewport in CSS pixels; ``screenshot`` (a
        ComputerScreenshot) is there for ``screenshot`` or when
        ``screenshot_after`` is true. A point outside the viewport is a 400;
        HELD_BY_HUMAN, DIALOG_OPEN and BROWSER_BUSY are 409s as for act()."""
        body: dict = {"action": action}
        for k, v in options.items():
            if v is not None: body[k] = v
        if tab is not None: body["tab"] = tab
        return self._t.request("POST", f"/v1/agents/{agent_id}/computer", body=body, timeout=90.0)

    def open_profile(self, profile_id: str, *, start_url: Optional[str] = None,
                     country: Optional[str] = None, ttl: Optional[str] = None,
                     until_stopped: bool = False, idle_timeout: Optional[str] = None,
                     restart: bool = False,
                     idempotency_key: Optional[str] = None) -> dict:
        """POST /v1/profiles/:id/sessions: open a browser on the profile,
        with its cookies. ``start_url`` is the page it opens on
        (``initial_url`` on the wire). $0.10 an hour, billed per minute;
        unused time is refunded when it closes.

        If a browser is already open on the profile, this returns that
        browser as it is (its ``cdp_http``, ``cost_usd`` "0.000") and charges
        nothing. ``restart=True`` closes it and opens (and pays for) a new
        one. While a location change is applied: ProfileError EXIT_CHANGING;
        retry in a few seconds."""
        body: dict = {}
        if restart:
            body["restart"] = True
        if start_url is not None:
            body["initial_url"] = start_url
        if country is not None:
            body["country"] = country
        if ttl is not None:
            body["ttl"] = ttl
        if until_stopped:
            body["until_stopped"] = True
        if idle_timeout is not None:
            body["idle_timeout"] = idle_timeout
        headers = {"Idempotency-Key": idempotency_key} if idempotency_key else None
        return self._t.request("POST", f"/v1/profiles/{profile_id}/sessions", body=body, extra_headers=headers)

    def close_profile(self, profile_id: str) -> dict:
        """DELETE /v1/profiles/:id/sessions: stop the open browser and save
        its cookies; the profile stays. Nothing open is not an error
        (``closed_sessions`` is empty)."""
        return self._t.request("DELETE", f"/v1/profiles/{profile_id}/sessions")

    def profile_runs(self, profile_id: str, *, limit: Optional[int] = None) -> dict:
        """GET /v1/profiles/:id/sessions: the profile's browser sessions,
        newest first: ``{"sessions": [ProfileRun, ...], "total": n}``."""
        body = self._t.request("GET", f"/v1/profiles/{profile_id}/sessions", query={"limit": limit}) or {}
        sessions = list(body.get("sessions") or [])
        return {"sessions": sessions, "total": body.get("total", len(sessions))}

    def profile_live(self, profile_id: str, *, scope: Optional[str] = None,
                     ttl_seconds: Optional[int] = None, job_id: Optional[str] = None) -> dict:
        """POST /v1/profiles/:id/live: a single-use Phantom Live link to the
        profile's open browser: ``{live_url, expires_at, scope, agent_id}``.
        Open one first (open_profile) or it is a 409 NO_OPEN_SESSION."""
        body: dict = {}
        if scope is not None:
            body["scope"] = scope
        if ttl_seconds is not None:
            body["ttl_seconds"] = ttl_seconds
        if job_id is not None:
            body["job_id"] = job_id
        return self._t.request("POST", f"/v1/profiles/{profile_id}/live", body=body)

    def solve_profile_captcha(self, profile_id: str, *, type: Optional[str] = None) -> CaptchaSolveResult:
        """POST /v1/profiles/:id/captcha/solve: solve_captcha() on the
        profile's open browser. No open session is a 409 AGENT_NOT_RUNNING;
        an id that is not a profile of this workspace is a 404."""
        body: dict = {} if type is None else {"type": type}
        return self._t.request("POST", f"/v1/profiles/{profile_id}/captcha/solve", body=body, timeout=180.0)

    def profile_cookies(self, profile_id: str, *, domain: Optional[str] = None) -> dict:
        """GET /v1/profiles/:id/cookies: the cookies of the browser open on
        the profile: ``{"cookies": [Cookie, ...], "count": n}``. ``domain``
        keeps that domain and its subdomains. Needs an open browser
        (ProfileError NO_OPEN_SESSION)."""
        body = self._t.request("GET", f"/v1/profiles/{_q(profile_id)}/cookies", query={"domain": domain}) or {}
        cookies = body.get("cookies") or []
        return {"cookies": cookies, "count": body.get("count", len(cookies))}

    def import_profile_cookies(self, profile_id: str, cookies: Any, *, format: Optional[str] = None,
                               domain: Optional[str] = None, persist_session: Optional[bool] = None) -> dict:
        """POST /v1/profiles/:id/cookies: set cookies in the browser open on
        the profile. Pass a list of cookies (this API's shape or a browser
        cookie export) or the text of a cookies.txt file (Netscape format) as a
        string. Cookies that can't be used are listed in ``skipped``; the
        others are set: ``{"imported": n, "skipped": [{"index", "name",
        "reason"}]}``; an ``adjusted`` list is added when the API reports one.
        At most 5000 cookies and 4 MB. Needs an open browser (ProfileError
        NO_OPEN_SESSION).

        Where the API reads any common format: a dict is sent as it is (a
        storageState ``{"cookies": [...], "origins": [...]}``), and a string
        with ``format="header"`` (a Cookie header, with ``domain`` for its
        site) or ``format="auto"`` (told apart by content) is sent as that; a
        string without ``format`` stays a cookies.txt. ``persist_session=True``
        keeps cookies without an expiry for 30 days. The answer then also has
        ``format`` and ``repaired`` (what was fixed so a cookie could be set)
        and, for a storageState, ``ignored``."""
        if isinstance(cookies, str):
            body: dict = {"format": format or "netscape", "text": cookies}
        elif isinstance(cookies, dict):
            body = dict(cookies)
        else:
            body = {"cookies": cookies}
        if domain is not None:
            body["domain"] = domain
        if persist_session is not None:
            body["persist_session"] = persist_session
        r = self._t.request("POST", f"/v1/profiles/{_q(profile_id)}/cookies", body=body) or {}
        out = {"imported": r.get("imported", 0), "skipped": r.get("skipped") or []}
        for k in ("adjusted", "repaired", "format", "ignored"):
            if k in r:
                out[k] = r[k]
        return out

    def list_extensions(self) -> list[dict]:
        """GET /v1/extensions: the workspace's extension library (at most 20)."""
        body = self._t.request("GET", "/v1/extensions") or {}
        return body.get("extensions") or []

    def add_extension(self, *, store_url: Optional[str] = None, file: Any = None,
                      filename: Optional[str] = None) -> dict:
        """POST /v1/extensions: add an extension to the library, from the
        Chrome Web Store (``store_url``) or as a zip (``file``: a path, or the
        zip's bytes with ``filename``; at most 20 MB). Attach it to a profile
        with update_profile(id, extensions=[...])."""
        if (store_url is None) == (file is None):
            raise ValueError("add_extension: pass store_url or file, not both")
        if store_url is not None:
            return self._t.request("POST", "/v1/extensions", body={"store_url": store_url})
        if isinstance(file, (bytes, bytearray)):
            content, name = bytes(file), filename or "extension.zip"
        else:
            with open(file, "rb") as fh:
                content = fh.read()
            name = filename or os.path.basename(str(file))
        return self._t.request("POST", "/v1/extensions", file=("file", name, content))

    def delete_extension(self, extension_id: str) -> None:
        """DELETE /v1/extensions/:id: removes it from the library and from
        every profile it was attached to."""
        self._t.request("DELETE", f"/v1/extensions/{_q(extension_id)}")

    def list_identities(self) -> list[dict]:
        """GET /v1/agents: every browser, saved profiles and recent temporary
        ones. An older name: list_profiles() lists only the saved profiles."""
        body = self._t.request("GET", "/v1/agents")
        return body.get("agents") if isinstance(body, dict) else []

    def __repr__(self) -> str:
        return f"<browsa.Client base_url={self._t.base_url!r}>"


# ─── Async client ────────────────────────────────────────────────────────


class AsyncClient:
    """Asyncio-friendly wrapper.

    Backed by `asyncio.to_thread` over the sync client — keeps the codebase
    small. If we ever need true high-concurrency streaming, swap in aiohttp
    behind the same surface.
    """

    def __init__(
        self,
        api_key: Optional[str] = None,
        *,
        base_url: Optional[str] = None,
        timeout: float = DEFAULT_TIMEOUT,
        user_agent_suffix: Optional[str] = None,
        create_timeout: Optional[float] = None,
        retries: int = MAX_RETRIES,
        sleep: Any = time.sleep,
    ) -> None:
        self._sync = Client(api_key, base_url=base_url, timeout=timeout, user_agent_suffix=user_agent_suffix,
                            create_timeout=create_timeout, retries=retries, sleep=sleep)
        #: Same methods as Client.robots, awaitable.
        self.robots: Any = _AsyncWrap(self._sync.robots)
        #: Same methods as Client.robot_runs, awaitable.
        self.robot_runs: Any = _AsyncWrap(self._sync.robot_runs)
        #: Same methods as Client.secrets, awaitable.
        self.secrets: Any = _AsyncWrap(self._sync.secrets)

    async def __aenter__(self) -> "AsyncClient":
        return self

    async def __aexit__(self, *exc: Any) -> None:
        return None

    async def create_task(self, *, remember: Optional[bool] = None, **kw: Any) -> Job:
        return await asyncio.to_thread(self._sync.create_task, remember=remember, **kw)

    async def get_job(self, job_id: str, *, wait: int = 0) -> Job:
        return await asyncio.to_thread(self._sync.get_job, job_id, wait=wait)

    async def get_job_status(self, job_id: str) -> str:
        return await asyncio.to_thread(self._sync.get_job_status, job_id)

    async def cancel_job(self, job_id: str) -> None:
        await asyncio.to_thread(self._sync.cancel_job, job_id)

    async def respond_to_job(self, job_id: str, response: str) -> Job:
        return await asyncio.to_thread(self._sync.respond_to_job, job_id, response)

    async def wait_for_job(self, job_id: str, *, poll: float = DEFAULT_POLL_INTERVAL,
                           timeout: Optional[float] = None, on_progress: Optional[Any] = None,
                           return_on_input_required: bool = False) -> Job:
        return await asyncio.to_thread(self._sync.wait_for_job, job_id,
                                        poll=poll, timeout=timeout, on_progress=on_progress,
                                        return_on_input_required=return_on_input_required)

    async def stream_job_events(self, job_id: str, *, after: int = 0,
                                wait: int = 25) -> AsyncIterator[dict]:
        """Async version of Client.stream_job_events: ``async for ev in ...``.
        Each long-poll request runs in a worker thread."""
        it = self._sync.stream_job_events(job_id, after=after, wait=wait)
        done = object()
        while True:
            ev = await asyncio.to_thread(next, it, done)
            if ev is done:
                return
            yield ev

    async def run_task(self, **kw: Any) -> Job:
        return await asyncio.to_thread(self._sync.run_task, **kw)

    # Sessions
    async def create_session(self, task: str, **kw: Any) -> Job:
        return await asyncio.to_thread(lambda: self._sync.create_session(task, **kw))

    async def send_message(self, session_id: str, task: str, **kw: Any) -> Job:
        return await asyncio.to_thread(lambda: self._sync.send_message(session_id, task, **kw))

    async def run_message(self, session_id: str, task: str, **kw: Any) -> Job:
        return await asyncio.to_thread(lambda: self._sync.run_message(session_id, task, **kw))

    async def get_session(self, session_id: str) -> Session:
        return await asyncio.to_thread(self._sync.get_session, session_id)

    async def stop_session(self, session_id: str) -> Session:
        return await asyncio.to_thread(self._sync.stop_session, session_id)

    async def list_job_files(self, job_id: str) -> list[JobFile]:
        return await asyncio.to_thread(self._sync.list_job_files, job_id)

    async def download_job_file(self, job_id: str, name: str) -> bytes:
        return await asyncio.to_thread(self._sync.download_job_file, job_id, name)

    async def create_schedule(self, **kw: Any) -> Schedule:
        return await asyncio.to_thread(lambda: self._sync.create_schedule(**kw))

    async def list_schedules(self) -> list[Schedule]:
        return await asyncio.to_thread(self._sync.list_schedules)

    async def get_schedule(self, schedule_id: str) -> Schedule:
        return await asyncio.to_thread(self._sync.get_schedule, schedule_id)

    async def set_schedule_enabled(self, schedule_id: str, enabled: bool) -> Schedule:
        return await asyncio.to_thread(self._sync.set_schedule_enabled, schedule_id, enabled)

    async def update_schedule(self, schedule_id: str, **fields: Any) -> Schedule:
        return await asyncio.to_thread(self._sync.update_schedule, schedule_id, **fields)

    async def delete_schedule(self, schedule_id: str) -> None:
        await asyncio.to_thread(self._sync.delete_schedule, schedule_id)

    # Recipes (replays)
    async def create_recipe(self, **kw: Any) -> Recipe:
        return await asyncio.to_thread(self._sync.create_recipe, **kw)

    async def list_recipes(self, **kw: Any) -> list[Recipe]:
        return await asyncio.to_thread(self._sync.list_recipes, **kw)

    async def get_recipe(self, recipe_id: str) -> Recipe:
        return await asyncio.to_thread(self._sync.get_recipe, recipe_id)

    async def update_recipe(self, recipe_id: str, **kw: Any) -> Recipe:
        return await asyncio.to_thread(self._sync.update_recipe, recipe_id, **kw)

    async def list_recipe_versions(self, recipe_id: str, **kw: Any) -> list[RecipeVersion]:
        return await asyncio.to_thread(self._sync.list_recipe_versions, recipe_id, **kw)

    async def promote_recipe_version(self, recipe_id: str, version: int) -> Recipe:
        return await asyncio.to_thread(self._sync.promote_recipe_version, recipe_id, version)

    async def rollback_recipe(self, recipe_id: str, **kw: Any) -> Recipe:
        return await asyncio.to_thread(self._sync.rollback_recipe, recipe_id, **kw)

    async def delete_recipe(self, recipe_id: str) -> None:
        await asyncio.to_thread(self._sync.delete_recipe, recipe_id)

    async def run_recipe(self, recipe_id: str, **kw: Any) -> RecipeRun:
        return await asyncio.to_thread(self._sync.run_recipe, recipe_id, **kw)

    async def get_recipe_run(self, run_id: str, **kw: Any) -> RecipeRun:
        return await asyncio.to_thread(self._sync.get_recipe_run, run_id, **kw)

    async def cancel_recipe_run(self, run_id: str) -> RecipeRun:
        return await asyncio.to_thread(self._sync.cancel_recipe_run, run_id)

    async def list_webhooks(self) -> list[Webhook]:
        return await asyncio.to_thread(self._sync.list_webhooks)

    async def create_webhook(self, **kw: Any) -> Webhook:
        return await asyncio.to_thread(self._sync.create_webhook, **kw)

    async def delete_webhook(self, webhook_id: str) -> None:
        await asyncio.to_thread(self._sync.delete_webhook, webhook_id)

    async def test_webhook(self, webhook_id: str) -> dict:
        return await asyncio.to_thread(self._sync.test_webhook, webhook_id)

    async def list_webhook_deliveries(self, webhook_id: str, **kw: Any) -> list[dict]:
        return await asyncio.to_thread(self._sync.list_webhook_deliveries, webhook_id, **kw)

    async def get_signing_secret(self) -> str:
        return await asyncio.to_thread(self._sync.get_signing_secret)

    # Saved LLM keys
    async def create_llm_key(self, provider: str, api_key: str, **kw: Any) -> LLMKey:
        return await asyncio.to_thread(self._sync.create_llm_key, provider, api_key, **kw)

    async def list_llm_keys(self) -> list[LLMKey]:
        return await asyncio.to_thread(self._sync.list_llm_keys)

    async def get_llm_key(self, llm_key_id: str) -> LLMKey:
        return await asyncio.to_thread(self._sync.get_llm_key, llm_key_id)

    async def validate_llm_key(self, llm_key_id: str) -> LLMKey:
        return await asyncio.to_thread(self._sync.validate_llm_key, llm_key_id)

    async def rotate_llm_key(self, llm_key_id: str, api_key: str, **kw: Any) -> LLMKey:
        return await asyncio.to_thread(self._sync.rotate_llm_key, llm_key_id, api_key, **kw)

    async def update_llm_key(self, llm_key_id: str, **kw: Any) -> LLMKey:
        return await asyncio.to_thread(self._sync.update_llm_key, llm_key_id, **kw)

    async def delete_llm_key(self, llm_key_id: str) -> None:
        await asyncio.to_thread(self._sync.delete_llm_key, llm_key_id)

    async def models(self) -> Models:
        return await asyncio.to_thread(self._sync.models)

    async def list_keys(self) -> list[dict]:
        return await asyncio.to_thread(self._sync.list_keys)

    async def set_key_budget(self, key_id: str, monthly_budget_credits: Optional[int]) -> dict:
        return await asyncio.to_thread(self._sync.set_key_budget, key_id, monthly_budget_credits)

    async def credits(self) -> dict:
        return await asyncio.to_thread(self._sync.credits)

    async def proxy_network(self) -> ProxyNetwork:
        return await asyncio.to_thread(self._sync.proxy_network)

    async def list_ledger(self, *, limit: int = 50) -> dict:
        return await asyncio.to_thread(self._sync.list_ledger, limit=limit)

    # Quick endpoints
    async def scrape(self, url: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.scrape, url, **kw)

    async def extract(self, url: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.extract, url, **kw)

    async def screenshot(self, url: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.screenshot, url, **kw)

    async def batch(self, urls: Iterable[str], **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.batch, urls, **kw)

    async def crawl(self, start_url: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.crawl, start_url, **kw)

    # Agents
    async def create_agent(self, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.create_agent, **kw)

    async def get_agent(self, agent_id: str) -> dict:
        return await asyncio.to_thread(self._sync.get_agent, agent_id)

    async def destroy_agent(self, agent_id: str) -> None:
        await asyncio.to_thread(self._sync.destroy_agent, agent_id)

    async def extend_agent(self, agent_id: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.extend_agent, agent_id, **kw)

    async def get_cdp_url(self, agent_id: str) -> str:
        return await asyncio.to_thread(self._sync.get_cdp_url, agent_id)

    async def open_session(self, agent_id: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.open_session, agent_id, **kw)

    async def fingerprint(self, agent_id: str) -> dict:
        return await asyncio.to_thread(self._sync.fingerprint, agent_id)

    async def trust_breakdown(self, agent_id: str) -> dict:
        return await asyncio.to_thread(self._sync.trust_breakdown, agent_id)

    async def detection_signal(self, agent_id: str) -> dict:
        return await asyncio.to_thread(self._sync.detection_signal, agent_id)

    async def list_downloads(self, agent_id: str) -> list[dict]:
        return await asyncio.to_thread(self._sync.list_downloads, agent_id)

    async def download_file(self, agent_id: str, name: str) -> bytes:
        return await asyncio.to_thread(self._sync.download_file, agent_id, name)

    async def create_live_link(self, agent_id: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.create_live_link, agent_id, **kw)

    async def solve_captcha(self, agent_id: str, **kw: Any) -> CaptchaSolveResult:
        return await asyncio.to_thread(self._sync.solve_captcha, agent_id, **kw)

    async def solve_profile_captcha(self, profile_id: str, **kw: Any) -> CaptchaSolveResult:
        return await asyncio.to_thread(self._sync.solve_profile_captcha, profile_id, **kw)

    async def observe(self, agent_id: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.observe, agent_id, **kw)

    async def act(self, agent_id: str, action: Union[str, dict], **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.act, agent_id, action, **kw)

    async def upload(self, agent_id: str, files: List[Any], **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.upload, agent_id, files, **kw)

    async def connect(self, agent_id: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.connect, agent_id, **kw)

    async def cdp_url(self, agent_id: str, **kw: Any) -> str:
        """See ``Client.cdp_url``."""
        return await asyncio.to_thread(self._sync.cdp_url, agent_id, **kw)

    async def connect_playwright(self, agent_id: str, *, attempts: int = 5, timeout_ms: Optional[int] = None) -> Any:
        """Attach async Playwright to a running browser; see ``Client.connect_playwright``
        (Chrome family over CDP, Firefox family with ``firefox.connect``).
        ``await browser.close()`` also stops the driver this call started."""
        try:
            from playwright.async_api import async_playwright
        except ImportError:
            raise ImportError("playwright is not installed. Install it with: pip install playwright") from None
        agent = await self.get_agent(agent_id)
        ff = agent.get("engine") == "firefox" or bool(agent.get("playwright_ws"))
        if ff and not agent.get("playwright_ws"):
            raise errors.BrowsaError(
                f"Firefox family browser {agent_id} has no playwright_ws yet (is it running?)", code="NO_PLAYWRIGHT_WS", status=200)
        url = agent["playwright_ws"] if ff else await self.cdp_url(agent_id, attempts=attempts)
        mismatch = ""
        if ff:
            pinned = await asyncio.to_thread(self._sync._pinned_firefox_playwright)
            mismatch = _firefox_mismatch(pinned, _installed_playwright())
        if mismatch:
            warnings.warn(f"browsa: {mismatch}", stacklevel=2)
        pw = await async_playwright().start()
        try:
            kw: dict = {"headers": {"X-API-Key": self._sync._t.api_key}}
            if timeout_ms:
                kw["timeout"] = timeout_ms
            browser = await (pw.firefox.connect(url, **kw) if ff else pw.chromium.connect_over_cdp(url, **kw))
        except Exception as e:
            await pw.stop()
            if mismatch:
                raise RuntimeError(f"{e} ({mismatch})") from e
            raise
        browser._browsa_pw = pw
        close = browser.close

        async def close_and_stop(*args: Any, **kw: Any) -> Any:  # the driver stops with the browser
            try:
                return await close(*args, **kw)
            finally:
                try:
                    await pw.stop()
                except Exception:
                    pass

        browser.close = close_and_stop
        return browser

    async def with_reconnect(self, agent_id: str, fn: Any, *, max_reconnects: int = 3, attempts: int = 5,
                             sleep: Any = None, connector: Any = None) -> Any:
        """Async ``Client.with_reconnect``: ``fn`` is a coroutine function taking the
        async Playwright browser; ``connector`` (a coroutine function) replaces the
        connect step. ``fn`` restarts from its beginning on every reconnect; open pages
        are still there, so pick up the existing page."""
        n = 0
        while True:
            k = 0
            while True:  # after a drop the host may be unreachable for a few seconds (a restart): retry the connect itself
                try:
                    if connector is not None:
                        kw = {} if sleep is None else {"sleep": sleep}
                        browser = await connector(await self.cdp_url(agent_id, attempts=attempts, **kw), {"X-API-Key": self._sync._t.api_key})
                    else:
                        browser = await self.connect_playwright(agent_id, attempts=attempts)
                    break
                except Exception as e:
                    k += 1
                    if n == 0:
                        raise
                    gone = isinstance(e, errors.BrowsaError) and (e.status == 404 or e.code == "AGENT_NOT_RUNNING")
                    if gone or k >= attempts:
                        raise _connect_failed(agent_id, k, e) from e
                    if isinstance(e, errors.BrowsaError) and e.status and e.status < 500:
                        raise
                    await asyncio.sleep(0 if sleep is not None else backoff_s(k - 1))
            dropped: asyncio.Future = asyncio.get_running_loop().create_future()
            browser.on("disconnected", lambda *_: dropped.done() or dropped.set_result(True))
            task = asyncio.ensure_future(fn(browser))
            await asyncio.wait({task, dropped}, return_when=asyncio.FIRST_COMPLETED)
            if task.done():
                try:
                    result = task.result()
                except Exception:
                    if browser.is_connected():
                        await _aclose_browser(browser)
                        raise
                else:
                    await _aclose_browser(browser)
                    return result
            else:
                task.cancel()
            await _aclose_browser(browser)
            try:
                agent = await self.get_agent(agent_id)
            except errors.NotFoundError:
                agent = {"status": "closed", "stop_reason": "stopped"}
            if agent.get("status") and agent.get("status") != "running":
                raise _not_running(agent_id, agent)
            if n >= max_reconnects:
                raise _reconnect_limit(agent_id, n, max_reconnects)
            n += 1

    async def auto(self, task: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.auto, task, **kw)

    # Keys
    async def mint_key(self, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.mint_key, **kw)

    async def revoke_key(self, key_id: str) -> None:
        await asyncio.to_thread(self._sync.revoke_key, key_id)

    async def list_team(self) -> dict:
        return await asyncio.to_thread(self._sync.list_team)

    # Saved profiles
    async def create_profile(self, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.create_profile, **kw)

    async def list_profiles(self, **kw: Any) -> list[dict]:
        return await asyncio.to_thread(self._sync.list_profiles, **kw)

    async def update_profile(self, profile_id: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.update_profile, profile_id, **kw)

    async def clone_profile(self, profile_id: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.clone_profile, profile_id, **kw)

    async def bulk_profiles(self, ids: list[str], action: str, **kw: Any) -> list[dict]:
        return await asyncio.to_thread(self._sync.bulk_profiles, ids, action, **kw)

    async def profile_tags(self) -> list[dict]:
        return await asyncio.to_thread(self._sync.profile_tags)

    async def set_profile_status(self, ids: list[str], status_label: Optional[str]) -> list[dict]:
        return await asyncio.to_thread(self._sync.set_profile_status, ids, status_label)

    async def bulk_update_profiles(self, ids: list[str], settings: dict) -> list[dict]:
        return await asyncio.to_thread(self._sync.bulk_update_profiles, ids, settings)

    async def bulk_open_profiles(self, ids: list[str], **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.bulk_open_profiles, ids, **kw)

    async def bulk_create_profiles(self, count: int, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.bulk_create_profiles, count, **kw)

    async def export_profile(self, profile_id: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.export_profile, profile_id, **kw)

    async def import_profile(self, document: dict, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.import_profile, document, **kw)

    async def workspace_settings(self) -> dict:
        return await asyncio.to_thread(self._sync.workspace_settings)

    async def set_workspace_settings(self, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.set_workspace_settings, **kw)

    async def create_proxy(self, **fields: Any) -> dict:
        return await asyncio.to_thread(self._sync.create_proxy, **fields)

    async def update_proxy(self, proxy_id: str, **fields: Any) -> dict:
        return await asyncio.to_thread(self._sync.update_proxy, proxy_id, **fields)

    async def rotate_proxy(self, proxy_id: str) -> dict:
        return await asyncio.to_thread(self._sync.rotate_proxy, proxy_id)

    async def open_profile(self, profile_id: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.open_profile, profile_id, **kw)

    async def profile_runs(self, profile_id: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.profile_runs, profile_id, **kw)

    async def profile_live(self, profile_id: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.profile_live, profile_id, **kw)

    async def get_profile(self, profile_id: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.get_profile, profile_id, **kw)

    async def limits(self) -> dict:
        return await asyncio.to_thread(self._sync.limits)

    async def fingerprint_checks(self) -> FingerprintChecks:
        return await asyncio.to_thread(self._sync.fingerprint_checks)

    async def generate_fingerprints(self, **kw: Any) -> list[dict]:
        return await asyncio.to_thread(self._sync.generate_fingerprints, **kw)

    async def verified_fingerprint(self, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.verified_fingerprint, **kw)

    async def upgrade_profile_identity(self, profile_id: str) -> IdentityUpgrade:
        return await asyncio.to_thread(self._sync.upgrade_profile_identity, profile_id)

    async def close_profile(self, profile_id: str) -> dict:
        return await asyncio.to_thread(self._sync.close_profile, profile_id)

    async def delete_profile(self, profile_id: str, **kw: Any) -> Optional[dict]:
        return await asyncio.to_thread(self._sync.delete_profile, profile_id, **kw)

    async def list_trashed_profiles(self, **kw: Any) -> list[dict]:
        return await asyncio.to_thread(self._sync.list_trashed_profiles, **kw)

    async def restore_profile(self, profile_id: str) -> dict:
        return await asyncio.to_thread(self._sync.restore_profile, profile_id)

    async def network_log(self, agent_id: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.network_log, agent_id, **kw)

    async def network_log_har(self, agent_id: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.network_log_har, agent_id, **kw)

    async def computer(self, agent_id: str, action: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.computer, agent_id, action, **kw)

    async def profile_cookies(self, profile_id: str, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.profile_cookies, profile_id, **kw)

    async def import_profile_cookies(self, profile_id: str, cookies: Any, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.import_profile_cookies, profile_id, cookies, **kw)

    async def list_extensions(self) -> list[dict]:
        return await asyncio.to_thread(self._sync.list_extensions)

    async def add_extension(self, **kw: Any) -> dict:
        return await asyncio.to_thread(self._sync.add_extension, **kw)

    async def delete_extension(self, extension_id: str) -> None:
        await asyncio.to_thread(self._sync.delete_extension, extension_id)

    async def list_identities(self) -> list[dict]:
        return await asyncio.to_thread(self._sync.list_identities)
