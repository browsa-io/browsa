"""Saved profiles (/v1/profiles): paths, bodies and error mapping against a mocked urlopen, sync and async."""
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
                      "body": json.loads(req.data) if req.data else None,
                      "headers": {k.lower(): v for k, v in req.header_items()}})
        status, out = handlers[key]
        if status >= 400:
            raise urllib.error.HTTPError(req.full_url, status, "err", {}, io.BytesIO(json.dumps(out).encode()))
        return _Resp(out, status)

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    return handlers, calls


def client():
    return browsa.Client("agt_live_test", base_url="https://api.test")


def test_create_profile_body_and_idempotency(http):
    handlers, calls = http
    handlers["POST /v1/profiles"] = (201, {"id": "agt_p1", "kind": "profile", "name": "shopper",
                                           "open_session": {"id": "s1", "started_at": "a", "expires_at": "b"}})
    p = client().create_profile(name="shopper", notes="n", country="us", os_type="OS_TYPE_LINUX",
                                proxy_id="px1", idempotency_key="k1")
    assert p["kind"] == "profile" and p["open_session"]["id"] == "s1"
    assert calls[0]["body"] == {"name": "shopper", "notes": "n", "country": "us",
                                "os_type": "OS_TYPE_LINUX", "proxy_id": "px1"}
    assert calls[0]["headers"]["idempotency-key"] == "k1"
    client().create_profile()
    assert calls[1]["body"] == {}


def test_list_profiles(http):
    handlers, calls = http
    handlers["GET /v1/profiles"] = (200, {"agents": [{"id": "a", "kind": "profile"}], "count": 1})
    c = client()
    assert c.list_profiles() == [{"id": "a", "kind": "profile"}]
    c.list_profiles(include_deleted=True, limit=5)
    assert calls[0]["query"] == {}
    assert calls[1]["query"] == {"include_deleted": "true", "limit": "5"}


def test_get_update_delete(http):
    handlers, calls = http
    handlers["GET /v1/profiles/agt_p1"] = (200, {"id": "agt_p1"})
    handlers["PATCH /v1/profiles/agt_p1"] = (200, {"id": "agt_p1", "name": "x"})
    handlers["DELETE /v1/profiles/agt_p1"] = (204, None)
    c = client()
    c.get_profile("agt_p1")
    c.update_profile("agt_p1", name="x")
    c.update_profile("agt_p1", notes="")
    c.update_profile("agt_p1", name="a", notes="b")
    assert c.delete_profile("agt_p1") is None
    assert [(x["key"], x["body"]) for x in calls] == [
        ("GET /v1/profiles/agt_p1", None),
        ("PATCH /v1/profiles/agt_p1", {"name": "x"}),
        ("PATCH /v1/profiles/agt_p1", {"notes": ""}),
        ("PATCH /v1/profiles/agt_p1", {"name": "a", "notes": "b"}),
        ("DELETE /v1/profiles/agt_p1", None),
    ]
    with pytest.raises(ValueError):
        c.update_profile("agt_p1")


def test_open_close_runs_live(http):
    handlers, calls = http
    handlers["POST /v1/profiles/agt_p1/sessions"] = (201, {"id": "agt_p1", "kind": "profile"})
    handlers["DELETE /v1/profiles/agt_p1/sessions"] = (200, {"id": "agt_p1", "status": "closed", "closed_sessions": []})
    handlers["GET /v1/profiles/agt_p1/sessions"] = (200, {"sessions": [
        {"id": "s1", "started_at": "t", "closed_at": None, "seconds": 4, "cost_usd": "0.100", "status": "running"}], "total": 7})
    handlers["POST /v1/profiles/agt_p1/live"] = (200, {"live_url": "https://browsa.io/live#c=x", "scope": "control", "agent_id": "agt_p1"})
    c = client()
    c.open_profile("agt_p1", start_url="https://example.com/", ttl="30m", country="de", idempotency_key="k2")
    c.open_profile("agt_p1")
    assert c.close_profile("agt_p1")["closed_sessions"] == []
    runs = c.profile_runs("agt_p1", limit=3)
    assert runs["total"] == 7 and runs["sessions"][0]["cost_usd"] == "0.100"
    link = c.profile_live("agt_p1", scope="control", ttl_seconds=900)
    assert link["live_url"].startswith("https://browsa.io/live")
    assert calls[0]["body"] == {"initial_url": "https://example.com/", "country": "de", "ttl": "30m"}
    assert calls[0]["headers"]["idempotency-key"] == "k2"
    assert calls[1]["body"] == {}
    assert calls[2]["key"] == "DELETE /v1/profiles/agt_p1/sessions"
    assert calls[3]["key"] == "GET /v1/profiles/agt_p1/sessions" and calls[3]["query"] == {"limit": "3"}
    assert calls[4]["body"] == {"scope": "control", "ttl_seconds": 900}


def test_errors_map_to_classes(http):
    handlers, _ = http
    handlers["GET /v1/profiles/agt_x"] = (404, {"error": "no such profile", "code": "NOT_FOUND", "request_id": "r2"})
    handlers["POST /v1/profiles/agt_p1/live"] = (409, {"error": "no open session", "code": "NO_OPEN_SESSION"})
    handlers["PATCH /v1/profiles/agt_p1"] = (400, {"error": "name too long", "code": "INVALID_REQUEST"})
    handlers["GET /v1/profiles"] = (401, {"error": "bad key", "code": "UNAUTHORIZED"})
    c = client()
    with pytest.raises(errors.NotFoundError) as e:
        c.get_profile("agt_x")
    assert e.value.request_id == "r2"
    with pytest.raises(errors.APIError) as e2:
        c.profile_live("agt_p1")
    assert e2.value.code == "NO_OPEN_SESSION" and e2.value.status == 409
    with pytest.raises(errors.APIError) as e3:
        c.update_profile("agt_p1", name="x" * 81)
    assert e3.value.status == 400
    with pytest.raises(errors.AuthError):
        c.list_profiles()


def test_async_client_mirrors_every_method(http):
    handlers, calls = http
    handlers["POST /v1/profiles"] = (201, {"id": "agt_p1"})
    handlers["GET /v1/profiles"] = (200, {"agents": []})
    handlers["GET /v1/profiles/agt_p1"] = (200, {"id": "agt_p1"})
    handlers["PATCH /v1/profiles/agt_p1"] = (200, {"id": "agt_p1"})
    handlers["DELETE /v1/profiles/agt_p1"] = (204, None)
    handlers["POST /v1/profiles/agt_p1/sessions"] = (201, {"id": "agt_p1"})
    handlers["DELETE /v1/profiles/agt_p1/sessions"] = (200, {"closed_sessions": []})
    handlers["GET /v1/profiles/agt_p1/sessions"] = (200, {"sessions": [], "total": 0})
    handlers["POST /v1/profiles/agt_p1/live"] = (200, {"live_url": "u"})

    async def go():
        c = browsa.AsyncClient("agt_live_test", base_url="https://api.test")
        await c.create_profile(name="n")
        await c.list_profiles(include_deleted=True)
        await c.get_profile("agt_p1")
        await c.update_profile("agt_p1", notes="t")
        await c.open_profile("agt_p1", start_url="https://e.com")
        await c.profile_runs("agt_p1")
        await c.profile_live("agt_p1")
        await c.close_profile("agt_p1")
        await c.delete_profile("agt_p1")

    asyncio.run(go())
    assert [x["key"] for x in calls] == [
        "POST /v1/profiles", "GET /v1/profiles", "GET /v1/profiles/agt_p1", "PATCH /v1/profiles/agt_p1",
        "POST /v1/profiles/agt_p1/sessions", "GET /v1/profiles/agt_p1/sessions", "POST /v1/profiles/agt_p1/live",
        "DELETE /v1/profiles/agt_p1/sessions", "DELETE /v1/profiles/agt_p1",
    ]
    assert calls[4]["body"] == {"initial_url": "https://e.com"}


def test_older_names_still_work(http):
    handlers, calls = http
    handlers["GET /v1/agents"] = (200, {"agents": [{"id": "b"}]})
    assert client().list_identities() == [{"id": "b"}]
