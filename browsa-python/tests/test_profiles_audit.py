"""Saved-profile audit fixes (2026-12): create/update fields, limits(), permanent bulk delete,
get_profile include_deleted, profile_live job_id, trash error codes. Mocked urlopen."""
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
        self._b = json.dumps(body).encode()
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
        body = json.loads(req.data) if req.data else None
        calls.append({"key": key, "query": dict(urllib.parse.parse_qsl(u.query)), "body": body})
        status, out = handlers.get(key, (200, {"results": [], "agents": [], "id": "agt_p1"}))
        if status >= 400:
            raise urllib.error.HTTPError(req.full_url, status, "err", {}, io.BytesIO(json.dumps(out).encode()))
        return _Resp(out, status)

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    return handlers, calls


def client():
    return browsa.Client("agt_live_test", base_url="https://api.test")


def test_create_profile_named_fields(http):
    _, calls = http
    client().create_profile(name="x", initial_url="https://a.example", ttl="30m", until_stopped=True, record=True)
    assert calls[0]["body"] == {"name": "x", "initial_url": "https://a.example", "ttl": "30m", "until_stopped": True, "record": True}


def test_update_profile_cores_and_device_memory(http):
    _, calls = http
    client().update_profile("agt_p1", cores=8, device_memory=0)
    assert calls[0]["body"] == {"cores": 8, "device_memory": 0}


def test_limits_sync_and_async(http):
    handlers, calls = http
    handlers["GET /v1/limits"] = (200, {"engine_features": {"firefox": {"os_types": ["linux"]}}})
    assert client().limits()["engine_features"]["firefox"]["os_types"] == ["linux"]
    a = browsa.AsyncClient("agt_live_test", base_url="https://api.test")
    assert asyncio.run(a.limits())["engine_features"]
    assert [c["key"] for c in calls] == ["GET /v1/limits", "GET /v1/limits"]


def test_bulk_permanent_get_include_deleted_live_job_and_list_state(http):
    _, calls = http
    c = client()
    c.bulk_profiles(["agt_p1"], "delete", permanent=True)
    assert calls[0]["body"] == {"ids": ["agt_p1"], "action": "delete", "permanent": True}
    c.bulk_profiles(["agt_p1"], "delete")
    assert calls[1]["body"] == {"ids": ["agt_p1"], "action": "delete"}
    c.get_profile("agt_p1", include_deleted=True)
    assert calls[2]["query"] == {"include_deleted": "true"}
    c.profile_live("agt_p1", job_id="job_1")
    assert calls[3]["body"] == {"job_id": "job_1"}
    c.list_profiles(state="trashed")
    assert calls[4]["query"] == {"state": "trashed"}


@pytest.mark.parametrize("code", ["PROFILE_TRASHED", "PROFILE_NOT_TRASHED", "TRASH_EXPIRED", "TOO_MANY_PROFILES", "PROXY_REQUIRED"])
def test_trash_codes_raise_profile_error(http, code):
    handlers, _ = http
    handlers["POST /v1/profiles/agt_p1/restore"] = (409, {"code": code, "error": "no"})
    assert code in errors.PROFILE_ERROR_CODES
    with pytest.raises(errors.ProfileError) as e:
        client().restore_profile("agt_p1")
    assert e.value.code == code
