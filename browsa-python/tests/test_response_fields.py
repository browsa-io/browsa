"""control_by, proxy_id, trashed_at/purge_after and NAME_TAKEN names (0.15.0). Mocked urlopen."""
import io
import json
import urllib.error
import urllib.request

import pytest

import browsa


class _Resp:
    status = 200
    headers = {"Content-Type": "application/json"}

    def __init__(self, body):
        self._b = json.dumps(body).encode()

    def read(self):
        return self._b

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def _client(monkeypatch, body, status=200):
    def fake(req, timeout=None):
        if status >= 400:
            raise urllib.error.HTTPError(req.full_url, status, "x", {}, io.BytesIO(json.dumps(body).encode()))
        return _Resp(body)
    monkeypatch.setattr(urllib.request, "urlopen", fake)
    return browsa.Client(api_key="agt_live_test")


def test_browser_and_profile_fields(monkeypatch):
    a = _client(monkeypatch, {"id": "agt_1", "control": "human", "control_by": {"kind": "key", "you": True}, "proxy_id": "p-1"}).create_agent(ttl="10m")
    assert a["control_by"] == {"kind": "key", "you": True}
    assert a["proxy_id"] == "p-1"
    p = _client(monkeypatch, {"id": "p1", "state": "trashed", "trashed_at": "t", "purge_after": "u"}).get_profile("p1")
    assert (p["trashed_at"], p["purge_after"]) == ("t", "u")


def test_name_taken_names(monkeypatch):
    c = _client(monkeypatch, {"code": "NAME_TAKEN", "error": "taken", "names": ["a", "b"]}, 409)
    with pytest.raises(browsa.BrowsaError) as e:
        c.create_profile(name="a")
    assert e.value.names == ["a", "b"]
