"""Saved-profile settings (0.12.0): edit after creation, timezone and languages,
startup, cookies, extensions. Mocked urlopen, sync and async."""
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
        headers = {k.lower(): v for k, v in req.header_items()}
        raw = req.data
        body = None
        if raw and headers.get("content-type", "").startswith("application/json"):
            body = json.loads(raw)
        calls.append({"key": key, "query": dict(urllib.parse.parse_qsl(u.query)),
                      "body": body, "raw": raw, "headers": headers})
        status, out = handlers[key]
        if status >= 400:
            raise urllib.error.HTTPError(req.full_url, status, "err", {}, io.BytesIO(json.dumps(out).encode()))
        return _Resp(out, status)

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    return handlers, calls


def client():
    return browsa.Client("agt_live_test", base_url="https://api.test")


def test_version():
    assert browsa.__version__ == "0.12.0"


def test_create_profile_settings(http):
    handlers, calls = http
    handlers["POST /v1/profiles"] = (201, {"id": "agt_p1"})
    client().create_profile(name="x", timezone="America/Chicago", languages=["fr-FR", "fr", "en"],
                            startup="restore", extensions=["e1"])
    assert calls[0]["body"] == {"name": "x", "timezone": "America/Chicago",
                                "languages": ["fr-FR", "fr", "en"], "startup": "restore", "extensions": ["e1"]}


def test_update_profile_settings(http):
    handlers, calls = http
    handlers["PATCH /v1/profiles/agt_p1"] = (200, {"id": "agt_p1", "timezone": "Europe/Berlin"})
    c = client()
    p = c.update_profile(
        "agt_p1", initial_url="https://e.com", screen_resolution="1440x900", webrtc_mode="masked",
        geolocation_mode="allow", geolocation_data="52.52,13.40", media_devices_mode="real",
        port_scan_protection="masked", captcha="off", timezone="Europe/Berlin",
        languages=["de-DE", "de", "en"], startup="restore", extensions=[])
    assert p["timezone"] == "Europe/Berlin"
    assert calls[0]["body"] == {
        "initial_url": "https://e.com", "screen_resolution": "1440x900", "webrtc_mode": "masked",
        "geolocation_mode": "allow", "geolocation_data": "52.52,13.40", "media_devices_mode": "real",
        "port_scan_protection": "masked", "captcha": "off", "timezone": "Europe/Berlin",
        "languages": ["de-DE", "de", "en"], "startup": "restore", "extensions": []}
    c.update_profile("agt_p1", timezone="auto", languages="auto")
    assert calls[1]["body"] == {"timezone": "auto", "languages": "auto"}
    c.update_profile("agt_p1", languages=[])
    assert calls[2]["body"] == {"languages": []}
    with pytest.raises(ValueError):
        c.update_profile("agt_p1")


def test_new_error_codes(http):
    handlers, _ = http
    for code in ("SETTING_FIXED", "EXTENSION_NOT_FOUND", "EXTENSION_LIMIT"):
        assert code in browsa.PROFILE_ERROR_CODES
    handlers["PATCH /v1/profiles/agt_p1"] = (400, {"error": "os_type is fixed", "code": "SETTING_FIXED"})
    with pytest.raises(errors.ProfileError) as e:
        client().update_profile("agt_p1", name="x")
    assert e.value.code == "SETTING_FIXED" and e.value.status == 400


def test_profile_cookies(http):
    handlers, calls = http
    handlers["GET /v1/profiles/agt_p1/cookies"] = (200, {"cookies": [{"name": "sid", "value": "1", "domain": ".example.com"}], "count": 1})
    r = client().profile_cookies("agt_p1", domain="example.com")
    assert r["count"] == 1 and r["cookies"][0]["name"] == "sid"
    assert calls[0]["query"] == {"domain": "example.com"}
    client().profile_cookies("agt_p1")
    assert calls[1]["query"] == {}


def test_import_profile_cookies(http):
    handlers, calls = http
    handlers["POST /v1/profiles/agt_p1/cookies"] = (200, {"imported": 1, "skipped": [{"index": 1, "name": "old", "reason": "expired"}]})
    c = client()
    lst = [{"name": "sid", "value": "a", "domain": ".example.com", "same_site": "lax"}]
    r = c.import_profile_cookies("agt_p1", lst)
    assert r == {"imported": 1, "skipped": [{"index": 1, "name": "old", "reason": "expired"}]}
    assert calls[0]["body"] == {"cookies": lst}
    text = ".example.com\tTRUE\t/\tTRUE\t1798761600\tsid\tabc\n"
    c.import_profile_cookies("agt_p1", text)
    assert calls[1]["body"] == {"format": "netscape", "text": text}


def test_extensions(http, tmp_path):
    handlers, calls = http
    handlers["GET /v1/extensions"] = (200, {"extensions": [{"id": "e1", "name": "uBlock"}]})
    handlers["POST /v1/extensions"] = (201, {"id": "e2", "name": "Added"})
    handlers["DELETE /v1/extensions/e1"] = (204, None)
    c = client()
    assert [e["id"] for e in c.list_extensions()] == ["e1"]
    c.add_extension(store_url="https://chromewebstore.google.com/detail/x/abc")
    assert calls[1]["body"] == {"store_url": "https://chromewebstore.google.com/detail/x/abc"}
    z = tmp_path / "x.zip"
    z.write_bytes(b"PKzipbytes")
    c.add_extension(file=str(z))
    h = calls[2]["headers"]["content-type"]
    assert h.startswith("multipart/form-data; boundary=")
    assert b'name="file"; filename="x.zip"' in calls[2]["raw"] and b"PKzipbytes" in calls[2]["raw"]
    c.add_extension(file=b"abc", filename="y.zip")
    assert b'filename="y.zip"' in calls[3]["raw"]
    with pytest.raises(ValueError):
        c.add_extension()
    c.delete_extension("e1")
    assert calls[4]["key"] == "DELETE /v1/extensions/e1"


def test_async_new_methods(http):
    handlers, calls = http
    handlers["GET /v1/profiles/agt_p1/cookies"] = (200, {"cookies": [], "count": 0})
    handlers["POST /v1/profiles/agt_p1/cookies"] = (200, {"imported": 0, "skipped": []})
    handlers["GET /v1/extensions"] = (200, {"extensions": []})
    handlers["POST /v1/extensions"] = (201, {"id": "e2"})
    handlers["DELETE /v1/extensions/e2"] = (204, None)

    async def go():
        c = browsa.AsyncClient("agt_live_test", base_url="https://api.test")
        assert (await c.profile_cookies("agt_p1", domain="a.com"))["count"] == 0
        assert (await c.import_profile_cookies("agt_p1", []))["imported"] == 0
        assert await c.list_extensions() == []
        await c.add_extension(store_url="https://chromewebstore.google.com/detail/x/abc")
        await c.delete_extension("e2")

    asyncio.run(go())
    assert [x["key"] for x in calls] == [
        "GET /v1/profiles/agt_p1/cookies", "POST /v1/profiles/agt_p1/cookies", "GET /v1/extensions",
        "POST /v1/extensions", "DELETE /v1/extensions/e2"]
