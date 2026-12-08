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
