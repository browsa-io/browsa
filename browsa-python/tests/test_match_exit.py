"""match_exit on create_agent, create_profile and update_profile, and
reset_location on update_profile. Mocked urlopen, sync and async."""
import asyncio
import json
import urllib.parse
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


@pytest.fixture
def calls(monkeypatch):
    seen = []

    def fake_urlopen(req, timeout=None):
        path = urllib.parse.urlsplit(req.full_url).path
        seen.append({"key": f"{req.get_method()} {path}", "body": json.loads(req.data) if req.data else None})
        return _Resp({"id": "p1"})

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    return seen


def client():
    return browsa.Client("agt_live_test", base_url="https://api.test")


def test_create_agent_sends_match_exit(calls):
    client().create_agent(ttl="10m", match_exit=True)
    assert calls[0] == {"key": "POST /v1/agents", "body": {"ttl": "10m", "match_exit": True}}


def test_create_profile_sends_match_exit(calls):
    client().create_profile(name="x", match_exit=True)
    assert calls[0] == {"key": "POST /v1/profiles", "body": {"name": "x", "match_exit": True}}


def test_update_profile_sends_match_exit_and_reset_location(calls):
    c = client()
    c.update_profile("p1", match_exit=True)
    c.update_profile("p1", reset_location=True)
    assert calls[0] == {"key": "PATCH /v1/profiles/p1", "body": {"match_exit": True}}
    assert calls[1]["body"] == {"reset_location": True}


def test_both_are_left_out_when_not_set(calls):
    c = client()
    c.create_agent(ttl="10m")
    c.create_profile(name="x")
    c.update_profile("p1", name="y")
    assert [call["body"] for call in calls] == [{"ttl": "10m"}, {"name": "x"}, {"name": "y"}]


def test_async_client_passes_both(calls):
    async def go():
        async with browsa.AsyncClient("agt_live_test", base_url="https://api.test") as c:
            await c.create_agent(match_exit=True)
            await c.create_profile(match_exit=True)
            await c.update_profile("p1", match_exit=True, reset_location=True)

    asyncio.run(go())
    assert [call["body"] for call in calls] == [
        {"match_exit": True}, {"match_exit": True}, {"match_exit": True, "reset_location": True}]
