"""In-browser captcha solve: solve_captcha / solve_profile_captcha. Mocked urlopen."""
import asyncio

import pytest

import browsa
from browsa import errors

from test_profiles import http, client  # noqa: F401  (the mocked-urlopen fixture and client factory)

SOLVED = {"ok": True, "kind": "turnstile", "rounds": 1, "seconds": 4.2, "puzzle": False, "charged_usd": "0.008"}


def test_solve_routes_and_bodies(http):
    handlers, calls = http
    handlers["POST /v1/agents/agt_1/captcha/solve"] = (200, SOLVED)
    handlers["POST /v1/profiles/agt_p1/captcha/solve"] = (200, SOLVED)
    c = client()
    assert c.solve_captcha("agt_1", type="turnstile")["charged_usd"] == "0.008"
    c.solve_captcha("agt_1")
    c.solve_profile_captcha("agt_p1", type="hcaptcha")
    c.solve_profile_captcha("agt_p1")
    assert [(x["key"], x["body"]) for x in calls] == [
        ("POST /v1/agents/agt_1/captcha/solve", {"type": "turnstile"}),
        ("POST /v1/agents/agt_1/captcha/solve", {}),
        ("POST /v1/profiles/agt_p1/captcha/solve", {"type": "hcaptcha"}),
        ("POST /v1/profiles/agt_p1/captcha/solve", {}),
    ]


def test_miss_is_not_an_exception_and_errors_map(http):
    handlers, _ = http
    handlers["POST /v1/agents/agt_1/captcha/solve"] = (200, {"ok": False, "kind": "", "reason": "no_widget", "rounds": 0, "seconds": 0.4, "puzzle": False, "charged_usd": "0.000"})
    c = client()
    r = c.solve_captcha("agt_1")
    assert (r["ok"], r["reason"], r["charged_usd"]) == (False, "no_widget", "0.000")
    handlers["POST /v1/agents/agt_1/captcha/solve"] = (409, {"error": "held", "code": "HELD_BY_HUMAN", "retry_after_s": 7})
    with pytest.raises(errors.HeldByHumanError) as e:
        c.solve_captcha("agt_1")
    assert e.value.retry_after_s == 7
    handlers["POST /v1/profiles/agt_p1/captcha/solve"] = (409, {"error": "busy", "code": "CAPTCHA_BUSY"})
    with pytest.raises(errors.APIError) as e2:
        c.solve_profile_captcha("agt_p1")
    assert e2.value.code == "CAPTCHA_BUSY" and e2.value.status == 409
    handlers["POST /v1/agents/agt_1/captcha/solve"] = (400, {"error": "bad type", "code": "INVALID_CAPTCHA_TYPE", "allowed_types": ["turnstile"]})
    with pytest.raises(errors.APIError) as e3:
        c.solve_captcha("agt_1", type="x")
    assert e3.value.code == "INVALID_CAPTCHA_TYPE"


def test_async_solve(http):
    handlers, calls = http
    handlers["POST /v1/agents/agt_1/captcha/solve"] = (200, SOLVED)
    handlers["POST /v1/profiles/agt_p1/captcha/solve"] = (200, SOLVED)

    async def go():
        a = browsa.AsyncClient("agt_live_test", base_url="https://api.test")
        assert (await a.solve_captcha("agt_1", type="turnstile"))["ok"] is True
        assert (await a.solve_profile_captcha("agt_p1"))["ok"] is True

    asyncio.run(go())
    assert [x["key"] for x in calls] == ["POST /v1/agents/agt_1/captcha/solve", "POST /v1/profiles/agt_p1/captcha/solve"]
