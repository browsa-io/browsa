"""Saved profiles, full coverage (0.11.0): tags, favorite, location, clone, bulk, restart,
typed errors. Mocked urlopen, sync and async."""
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


def test_version():
    assert browsa.__version__ == "0.29.0"


def test_create_profile_tags_favorite(http):
    handlers, calls = http
    handlers["POST /v1/profiles"] = (201, {"id": "agt_p1"})
    client().create_profile(name="n", tags=["shop", "us"], favorite=True)
    assert calls[0]["body"] == {"name": "n", "tags": ["shop", "us"], "favorite": True}


def test_update_profile_every_shape(http):
    handlers, calls = http
    handlers["PATCH /v1/profiles/agt_p1"] = (200, {"id": "agt_p1", "exit_setting": {"kind": "network", "network": "residential", "country": "de"}})
    c = client()
    p = c.update_profile("agt_p1", tags=["a"], favorite=False)
    assert p["exit_setting"]["kind"] == "network"
    c.update_profile("agt_p1", tags=[])
    c.update_profile("agt_p1", proxy={"network": "residential", "country": "de"})
    c.update_profile("agt_p1", proxy_id="px_1")
    c.update_profile("agt_p1", proxy=None)
    c.update_profile("agt_p1", country="fr")
    assert [x["body"] for x in calls] == [
        {"tags": ["a"], "favorite": False}, {"tags": []},
        {"proxy": {"network": "residential", "country": "de"}}, {"proxy_id": "px_1"}, {"proxy": None}, {"country": "fr"},
    ]
    with pytest.raises(ValueError):
        c.update_profile("agt_p1")


def test_list_profiles_filters(http):
    handlers, calls = http
    handlers["GET /v1/profiles"] = (200, {"agents": []})
    c = client()
    c.list_profiles(tag="shop", favorite=True, include_deleted=True, limit=10)
    c.list_profiles(favorite=False)
    assert calls[0]["query"] == {"tag": "shop", "favorite": "true", "include_deleted": "true", "limit": "10"}
    assert calls[1]["query"] == {"favorite": "false"}


def test_profile_tags(http):
    handlers, calls = http
    handlers["GET /v1/profiles/tags"] = (200, {"tags": [{"tag": "shop", "count": 3}]})
    assert client().profile_tags() == [{"tag": "shop", "count": 3}]


def test_bulk_profiles(http):
    handlers, calls = http
    results = [{"id": "a", "ok": True}, {"id": "b", "ok": False, "error": {"code": "NOT_FOUND", "message": "x"}}]
    handlers["POST /v1/profiles/bulk"] = (200, {"results": results})
    c = client()
    assert c.bulk_profiles(["a", "b"], "tag", tags=["x"]) == results
    c.bulk_profiles(["a"], "close")
    assert calls[0]["body"] == {"ids": ["a", "b"], "action": "tag", "tags": ["x"]}
    assert calls[1]["body"] == {"ids": ["a"], "action": "close"}


def test_clone_profile(http):
    handlers, calls = http
    handlers["POST /v1/profiles/agt_p1/clone"] = (201, {"id": "agt_p9"})
    c = client()
    c.clone_profile("agt_p1")
    c.clone_profile("agt_p1", name="Copy", tags=["t"], proxy=None, idempotency_key="k")
    c.clone_profile("agt_p1", proxy_id="px_2")
    assert calls[0]["body"] == {}
    assert calls[1]["body"] == {"name": "Copy", "tags": ["t"], "proxy": None}
    assert calls[1]["headers"]["idempotency-key"] == "k"
    assert calls[2]["body"] == {"proxy_id": "px_2"}


def test_open_profile_restart(http):
    handlers, calls = http
    handlers["POST /v1/profiles/agt_p1/sessions"] = (200, {"id": "agt_p1", "cost_usd": "0.000"})
    c = client()
    c.open_profile("agt_p1")
    c.open_profile("agt_p1", restart=True)
    assert calls[0]["body"] == {}
    assert calls[1]["body"] == {"restart": True}


@pytest.mark.parametrize("code", list(errors.PROFILE_ERROR_CODES))
def test_profile_error_codes(http, code):
    handlers, calls = http
    handlers["PATCH /v1/profiles/agt_p1"] = (409, {"code": code, "error": "m", "request_id": "r"})
    with pytest.raises(browsa.ProfileError) as ei:
        client().update_profile("agt_p1", proxy=None)
    assert isinstance(ei.value, browsa.APIError) and ei.value.code == code and ei.value.status == 409


def test_profile_error_code_list():
    assert browsa.PROFILE_ERROR_CODES == ("SESSION_OPEN", "EXIT_CHANGING", "PROXY_NOT_COPYABLE", "NOT_A_SAVED_PROFILE", "NO_OPEN_SESSION", "SETTING_FIXED", "EXTENSION_NOT_FOUND", "EXTENSION_LIMIT", "PROFILE_IN_USE", "PROFILE_TRASHED", "PROFILE_NOT_TRASHED", "TRASH_EXPIRED", "TOO_MANY_PROFILES", "PROXY_REQUIRED", "NOT_WINDOWS", "NOT_CHROME_FAMILY", "ALREADY_CURRENT", "INVALID_FINGERPRINT_SEED", "FINGERPRINT_SEED_UNSUPPORTED", "FINGERPRINT_SEED_CONFLICT", "ROBOT_NO_PROFILE")


def test_async_new_methods(http):
    handlers, calls = http
    handlers["POST /v1/profiles/agt_p1/clone"] = (201, {"id": "agt_p9"})
    handlers["POST /v1/profiles/bulk"] = (200, {"results": [{"id": "a", "ok": True}]})
    handlers["GET /v1/profiles/tags"] = (200, {"tags": [{"tag": "t", "count": 1}]})
    handlers["PATCH /v1/profiles/agt_p1"] = (200, {"id": "agt_p1"})
    handlers["POST /v1/profiles/agt_p1/sessions"] = (200, {"id": "agt_p1"})
    handlers["GET /v1/profiles"] = (200, {"agents": []})

    async def go():
        c = browsa.AsyncClient("agt_live_test", base_url="https://api.test")
        assert (await c.clone_profile("agt_p1", name="x"))["id"] == "agt_p9"
        assert (await c.bulk_profiles(["a"], "favorite"))[0]["ok"] is True
        assert await c.profile_tags() == [{"tag": "t", "count": 1}]
        await c.update_profile("agt_p1", proxy=None, tags=["z"])
        await c.open_profile("agt_p1", restart=True)
        await c.list_profiles(tag="t", favorite=True)

    asyncio.run(go())
    assert calls[0]["body"] == {"name": "x"}
    assert calls[1]["body"] == {"ids": ["a"], "action": "favorite"}
    assert calls[3]["body"] == {"proxy": None, "tags": ["z"]}
    assert calls[4]["body"] == {"restart": True}
    assert calls[5]["query"] == {"tag": "t", "favorite": "true"}
