"""Jobs on a saved profile (0.13.0): PROFILE_IN_USE, profile_id on scrape / extract / auto,
new profile fields, robots and schedules on a profile. Mocked urlopen, sync and async."""
import asyncio
import io
import json
import urllib.error
import urllib.parse
import urllib.request

import pytest

import browsa
from browsa import errors


class _Resp:
    def __init__(self, body, status=200):
        self._b = json.dumps(body).encode() if body is not None else b""
        self.status = status
        self.headers = {"Content-Type": "application/json"}

    def read(self):
        return self._b

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


@pytest.fixture
def http(monkeypatch):
    calls = []
    handlers = {}

    def fake_urlopen(req, timeout=None):
        u = urllib.parse.urlsplit(req.full_url)
        key = f"{req.get_method()} {u.path}"
        calls.append({"key": key, "query": dict(urllib.parse.parse_qsl(u.query)),
                      "body": json.loads(req.data) if req.data else None})
        status, out = handlers[key]
        if status >= 400:
            raise urllib.error.HTTPError(req.full_url, status, "err", {}, io.BytesIO(json.dumps(out).encode()))
        return _Resp(out, status)

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    return handlers, calls


def client():
    return browsa.Client("agt_live_test", base_url="https://api.test")


IN_USE = {"code": "PROFILE_IN_USE", "error": "This profile is being used by another run.", "request_id": "r1"}


def test_profile_in_use_is_a_profile_error(http):
    handlers, _ = http
    assert "PROFILE_IN_USE" in browsa.PROFILE_ERROR_CODES
    for key in ("POST /v1/tasks", "POST /v1/quick/scrape", "POST /v1/quick/extract", "POST /v1/auto"):
        handlers[key] = (409, IN_USE)
    c = client()
    calls = [
        lambda: c.create_task(task="x", llm="browsa", profile_id="agt_p1"),
        lambda: c.scrape("https://e.com", profile_id="agt_p1"),
        lambda: c.extract("https://e.com", prompt="p", profile_id="agt_p1"),
        lambda: c.auto("read it", profile_id="agt_p1"),
    ]
    for call in calls:
        with pytest.raises(browsa.ProfileError) as ei:
            call()
        assert isinstance(ei.value, browsa.APIError)
        assert ei.value.code == "PROFILE_IN_USE" and ei.value.status == 409


def test_scrape_extract_auto_send_agent_id(http):
    handlers, calls = http
    handlers["POST /v1/quick/scrape"] = (200, {"agent_id": "agt_p1", "markdown": "hi"})
    handlers["POST /v1/quick/extract"] = (200, {"data": {}})
    handlers["POST /v1/auto"] = (200, {"routed_via": "scrape"})
    c = client()
    r = c.scrape("https://e.com", profile_id="agt_p1", formats=["markdown"])
    assert r["agent_id"] == "agt_p1"
    assert calls[0]["body"] == {"url": "https://e.com", "agent_id": "agt_p1", "formats": ["markdown"]}
    c.extract("https://e.com", prompt="the title", profile_id="agt_p1")
    assert calls[1]["body"] == {"url": "https://e.com", "prompt": "the title", "agent_id": "agt_p1"}
    c.auto("go to e.com and return the h1", llm="browsa", profile_id="agt_p1")
    assert calls[2]["body"]["agent_id"] == "agt_p1" and "profile_id" not in calls[2]["body"]
    c.scrape("https://e.com")
    assert "agent_id" not in calls[3]["body"]


def test_async_with_a_profile_is_the_apis_400(http):
    handlers, calls = http
    handlers["POST /v1/quick/scrape"] = (400, {"code": "BAD_REQUEST", "error": "agent_id cannot be used with async"})
    with pytest.raises(browsa.APIError) as ei:
        client().scrape("https://e.com", profile_id="agt_p1", async_=True)
    assert ei.value.status == 400
    assert calls[0]["query"] == {"async": "true"} and calls[0]["body"]["agent_id"] == "agt_p1"


def test_profile_fields_pass_through(http):
    handlers, _ = http
    body = {
        "id": "agt_p1", "kind": "profile", "state": "closed", "last_tabs": ["https://a.example/"],
        "storage_bytes": 48000000, "storage_measured_at": "2026-12-03T10:00:00Z",
        "storage_included_bytes": 500000000, "storage_extra_usd_per_30d": "0.000", "storage_over_limit": False,
        "open_session": {"id": "s1", "started_at": "a", "expires_at": "b",
                         "started_by": {"kind": "robot", "job_id": "j1", "robot_id": "rb1", "title": "Prices"}},
        "used_by": {"robots": [{"id": "rb1", "name": "Prices"}], "schedules": [{"id": "sc1", "title": "Daily"}],
                    "running_job": None},
    }
    handlers["GET /v1/profiles/agt_p1"] = (200, body)
    p = client().get_profile("agt_p1")
    assert p["storage_bytes"] == 48000000 and p["storage_included_bytes"] == 500000000
    assert p["storage_extra_usd_per_30d"] == "0.000" and p["storage_over_limit"] is False
    assert p["state"] == "closed" and p["last_tabs"] == ["https://a.example/"]
    assert p["open_session"]["started_by"]["kind"] == "robot"
    assert p["used_by"]["robots"][0]["name"] == "Prices"
    assert browsa.ProfileUsedBy and browsa.SessionStartedBy  # exported types


def test_cookie_import_adjusted_is_optional(http):
    handlers, _ = http
    handlers["POST /v1/profiles/agt_p1/cookies"] = (200, {"imported": 2, "skipped": [], "adjusted": [{"index": 0}]})
    r = client().import_profile_cookies("agt_p1", [{"name": "a", "value": "1", "domain": "e.com"}])
    assert r["adjusted"] == [{"index": 0}]
    handlers["POST /v1/profiles/agt_p1/cookies"] = (200, {"imported": 1, "skipped": []})
    assert "adjusted" not in client().import_profile_cookies("agt_p1", [])


def test_robots_take_a_saved_profile(http):
    handlers, calls = http
    robot = {"id": "rb1", "name": "R", "profile_id": "agt_p1", "settings": {}}
    handlers["POST /v1/robots"] = (201, robot)
    handlers["PATCH /v1/robots/rb1"] = (200, robot)
    c = client()
    rb = c.robots.create(name="R", recipe_id="r1", profile_id="agt_p1")
    assert rb.profile_id == "agt_p1" and calls[0]["body"]["profile_id"] == "agt_p1"
    c.robots.update("rb1", profile_id="agt_p2")
    assert calls[1]["body"] == {"profile_id": "agt_p2"}


def test_schedule_on_a_profile(http):
    handlers, calls = http
    handlers["POST /v1/schedules"] = (201, {"id": "sc1", "interval_seconds": 3600, "enabled": True,
                                            "task": "t", "agent_id": "agt_p1"})
    s = client().create_schedule(interval_seconds=3600, task="t", llm="browsa", profile_id="agt_p1")
    assert calls[0]["body"]["profile_id"] == "agt_p1"
    assert s.agent_id == "agt_p1"


def test_async_client_forwards_profile_id(http):
    handlers, calls = http
    handlers["POST /v1/quick/scrape"] = (200, {"agent_id": "agt_p1"})

    async def go():
        async with browsa.AsyncClient("agt_live_test", base_url="https://api.test") as c:
            return await c.scrape("https://e.com", profile_id="agt_p1")

    assert asyncio.run(go())["agent_id"] == "agt_p1"
    assert calls[0]["body"]["agent_id"] == "agt_p1"
