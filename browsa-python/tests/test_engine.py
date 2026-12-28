"""The engine option (the Firefox family) on create_agent, create_profile and
create_task, and playwright_ws on the answers. Mocked urlopen, sync and async."""
import asyncio
import json
import urllib.parse
import urllib.request

import pytest

import browsa
from browsa import types

WS = "wss://cdp.test/api/v1/cdp/p1/playwright"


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


@pytest.fixture
def calls(monkeypatch):
    seen = []

    def fake_urlopen(req, timeout=None):
        path = urllib.parse.urlsplit(req.full_url).path
        seen.append({"key": f"{req.get_method()} {path}", "body": json.loads(req.data) if req.data else None})
        if path == "/v1/tasks":
            return _Resp({"job_id": "job_1", "status": "queued"})
        return _Resp({"id": "agt_fx", "engine": "firefox", "playwright_ws": WS})

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    return seen


def client():
    return browsa.Client("agt_live_test", base_url="https://api.test")


def test_create_agent_sends_engine_and_returns_playwright_ws(calls):
    a = client().create_agent(ttl="10m", engine="firefox")
    assert calls[0] == {"key": "POST /v1/agents", "body": {"ttl": "10m", "engine": "firefox"}}
    assert a["engine"] == "firefox" and a["playwright_ws"] == WS


def test_create_profile_sends_engine(calls):
    p = client().create_profile(name="x", engine="firefox")
    assert calls[0] == {"key": "POST /v1/profiles", "body": {"name": "x", "engine": "firefox"}}
    assert p["playwright_ws"] == WS


def test_create_task_sends_engine(calls):
    client().create_task(task="open example.com", llm="browsa", engine="firefox")
    assert calls[0]["key"] == "POST /v1/tasks"
    assert calls[0]["body"]["engine"] == "firefox"


def test_engine_is_left_out_by_default(calls):
    c = client()
    c.create_agent(ttl="10m")
    c.create_profile(name="x")
    c.create_task(task="t", llm="browsa")
    assert all("engine" not in call["body"] for call in calls)


def test_async_client_passes_engine(calls):
    async def go():
        async with browsa.AsyncClient("agt_live_test", base_url="https://api.test") as c:
            return await c.create_agent(engine="firefox")

    assert asyncio.run(go())["playwright_ws"] == WS
    assert calls[0]["body"] == {"engine": "firefox"}


def test_types_carry_engine_and_playwright_ws():
    for t in (types.BrowserUsageFields, types.ProfileFields):
        assert {"engine", "playwright_ws"} <= set(t.__annotations__)


# connect_playwright: Firefox family -> firefox.connect(playwright_ws), Chrome family -> CDP. Fake playwright modules.
class _FakePW:
    def __init__(self, log, fail=False):
        self.log, self.fail = log, fail
        self.firefox = self.chromium = self

    def _rec(self, kind, url, kw):
        if self.fail:
            raise ValueError("protocol mismatch")
        self.log.append((kind, url, kw["headers"]))
        return type("B", (), {"close": lambda *a, **k: None})()

    def connect(self, url, **kw):
        return self._rec("firefox", url, kw)

    def connect_over_cdp(self, url, **kw):
        return self._rec("cdp", url, kw)

    def stop(self):
        pass


class _AsyncFakePW(_FakePW):
    async def connect(self, url, **kw):
        return self._rec("firefox", url, kw)

    async def connect_over_cdp(self, url, **kw):
        return self._rec("cdp", url, kw)

    async def stop(self):
        pass


@pytest.fixture
def pw(monkeypatch):
    import sys
    import types as t
    log = {"calls": [], "fail": False}

    class _Start:
        def start(self):
            return _FakePW(log["calls"], log["fail"])

    class _AStart:
        async def start(self):
            return _AsyncFakePW(log["calls"], log["fail"])

    sync_m, async_m = t.ModuleType("playwright.sync_api"), t.ModuleType("playwright.async_api")
    sync_m.sync_playwright = lambda: _Start()
    async_m.async_playwright = lambda: _AStart()
    root = t.ModuleType("playwright")
    root.sync_api, root.async_api = sync_m, async_m
    monkeypatch.setitem(sys.modules, "playwright", root)
    monkeypatch.setitem(sys.modules, "playwright.sync_api", sync_m)
    monkeypatch.setitem(sys.modules, "playwright.async_api", async_m)
    monkeypatch.setattr("browsa.client._installed_playwright", lambda: "1.62.1")
    return log


def _serve(monkeypatch, agent, limits=None):
    limits = limits or {"engine_features": {"firefox": {"playwright_version": "1.62"}}}

    def fake_urlopen(req, timeout=None):
        path = urllib.parse.urlsplit(req.full_url).path
        if path == "/v1/limits":
            return _Resp(limits)
        if path.endswith("/cdp"):
            return _Resp({"cdp_http": "https://cdp.test/api/v1/cdp/p1"})
        return _Resp(agent)

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    return browsa.Client("agt_live_test", base_url="https://api.test")


def test_connect_playwright_firefox_family(pw, monkeypatch):
    c = _serve(monkeypatch, {"id": "a", "engine": "firefox", "playwright_ws": WS})
    c.connect_playwright("a")
    assert pw["calls"] == [("firefox", WS, {"X-API-Key": "agt_live_test"})]


def test_connect_playwright_chrome_family_stays_cdp(pw, monkeypatch):
    _serve(monkeypatch, {"id": "a", "engine": "chrome"}).connect_playwright("a")
    assert pw["calls"][0][0] == "cdp"


def test_connect_playwright_async_firefox_family(pw, monkeypatch):
    _serve(monkeypatch, {"id": "a", "playwright_ws": WS})
    c = browsa.AsyncClient("agt_live_test", base_url="https://api.test")
    asyncio.run(c.connect_playwright("a"))
    assert pw["calls"][0][:2] == ("firefox", WS)


def test_connect_playwright_version_mismatch_warns_and_names_itself_on_failure(pw, monkeypatch):
    monkeypatch.setattr("browsa.client._installed_playwright", lambda: "1.50.0")
    c = _serve(monkeypatch, {"id": "a", "playwright_ws": WS})
    with pytest.warns(UserWarning, match=r"1\.50\.0 is installed.*needs 1\.62\.x"):
        c.connect_playwright("a")
    pw["fail"] = True
    with pytest.warns(UserWarning), pytest.raises(RuntimeError, match=r"protocol mismatch.*needs 1\.62"):
        c.connect_playwright("a")
