"""Scrape pdf, network log as HAR and computer(): mocked urlopen, sync and async."""
import asyncio
import base64
import io
import json
import urllib.error
import urllib.parse
import urllib.request

import pytest

import browsa
from browsa import errors


class _Resp:
    def __init__(self, body, status=200, ctype="application/json"):
        self._b = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.status = status
        self.headers = {"Content-Type": ctype}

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
        status, out = handlers[key][:2]
        if status >= 400:
            raise urllib.error.HTTPError(req.full_url, status, "err", {}, io.BytesIO(json.dumps(out).encode()))
        return _Resp(out, status, *handlers[key][2:])

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    return handlers, calls


def client():
    return browsa.Client("agt_live_test", base_url="https://api.test")


def test_scrape_pdf_adds_decoded_bytes(http):
    handlers, calls = http
    pdf = base64.b64encode(b"%PDF-1.7 test").decode()
    handlers["POST /v1/quick/scrape"] = (200, {"url": "https://e.x/", "pdf": pdf})
    r = client().scrape("https://e.x/", formats=["pdf"])
    assert r["pdf"] == pdf and isinstance(r["pdf_bytes"], bytes) and r["pdf_bytes"].startswith(b"%PDF")
    assert calls[0]["body"] == {"url": "https://e.x/", "formats": ["pdf"]}


def test_scrape_without_pdf_has_no_bytes(http):
    handlers, _ = http
    handlers["POST /v1/quick/scrape"] = (200, {"html": "<p>hi</p>"})
    assert "pdf_bytes" not in client().scrape("https://e.x/")


def test_network_log_har_parses_json_or_download(http):
    handlers, calls = http
    har = {"log": {"version": "1.2", "creator": {"name": "browsa", "version": "1"}, "entries": [{"request": {"method": "GET"}}]}}
    handlers["GET /v1/agents/agt_1/network"] = (200, har)
    assert client().network_log_har("agt_1", limit=50) == har
    handlers["GET /v1/agents/agt_1/network"] = (200, json.dumps(har).encode(), "application/octet-stream")
    assert client().network_log_har("agt_1") == har
    assert calls[0]["query"] == {"format": "har", "limit": "50"}
    assert calls[1]["query"] == {"format": "har"}
    handlers["GET /v1/agents/agt_1/network"] = (404, {"error": "nf", "code": "NOT_FOUND"})
    with pytest.raises(errors.NotFoundError):
        client().network_log_har("agt_1")


def test_computer_body_and_result(http):
    handlers, calls = http
    shot = {"mime": "image/png", "data": "AAAA", "width": 640, "height": 360, "scale": 0.5}
    handlers["POST /v1/agents/agt_1/computer"] = (200, {"ok": True, "width": 1280, "height": 720, "screenshot": shot})
    c = client()
    r = c.computer("agt_1", "screenshot")
    assert (r["width"], r["height"], r["screenshot"]["scale"]) == (1280, 720, 0.5)
    c.computer("agt_1", "left_click", x=10, y=20, screenshot_after=True)
    c.computer("agt_1", "drag", x=1, y=2, to_x=3, to_y=4)
    c.computer("agt_1", "scroll", x=5, y=6, delta_y=300, delta_x=None)
    c.computer("agt_1", "key", key="ctrl+a", tab="t1")
    c.computer("agt_1", "type", text="hi")
    c.computer("agt_1", "wait", ms=500)
    assert [x["key"] for x in calls] == ["POST /v1/agents/agt_1/computer"] * 7
    assert [x["body"] for x in calls] == [
        {"action": "screenshot"},
        {"action": "left_click", "x": 10, "y": 20, "screenshot_after": True},
        {"action": "drag", "x": 1, "y": 2, "to_x": 3, "to_y": 4},
        {"action": "scroll", "x": 5, "y": 6, "delta_y": 300},
        {"action": "key", "key": "ctrl+a", "tab": "t1"},
        {"action": "type", "text": "hi"},
        {"action": "wait", "ms": 500},
    ]


def test_to_viewport_point():
    assert browsa.to_viewport_point(320, 180, 0.5) == (640, 360)
    assert browsa.to_viewport_point(100, 50, 1) == (100, 50)
    assert browsa.to_viewport_point(100, 100, 0.3) == (333, 333)
    with pytest.raises(ValueError):
        browsa.to_viewport_point(1, 1, 0)


def test_async_client_mirrors_the_new_methods(http):
    handlers, calls = http
    handlers["POST /v1/agents/agt_1/computer"] = (200, {"ok": True, "width": 1, "height": 1})
    handlers["GET /v1/agents/agt_1/network"] = (200, {"log": {"entries": []}})

    async def go():
        a = browsa.AsyncClient("agt_live_test", base_url="https://api.test")
        assert (await a.computer("agt_1", "wait", ms=1))["ok"] is True
        assert (await a.network_log_har("agt_1"))["log"]["entries"] == []

    asyncio.run(go())
    assert calls[0]["body"] == {"action": "wait", "ms": 1}
