"""Fingerprint routes and the identity upgrade. Mocked urlopen."""
import asyncio

import pytest

import browsa
from browsa import errors

from test_profiles import http, client  # noqa: F401  (the mocked-urlopen fixture and client factory)

CHECKS = {"engine": "159-v27", "checks": [{"os": "windows", "detector": "fingerprint", "exit": "home", "runs": 4,
                                           "passed": 4, "virtual_machine_score_max": 0.43, "last_checked_at": "2026-12-25T21:55:00Z"}]}
UPGRADE = {"id": "agt_p1", "identity": "windows-laptop", "applies": "next_launch"}


def test_routes_and_bodies(http):
    handlers, calls = http
    handlers["GET /v1/fingerprints/checks"] = (200, CHECKS)
    handlers["POST /v1/fingerprints/generate"] = (200, {"fingerprints": [{"seed": 7, "fingerprint": {}}, {"seed": 8, "fingerprint": {}}]})
    handlers["POST /v1/fingerprints/verified"] = (200, {"seed": 42, "fingerprint": {}, "verified": {"engine": "159-v27", "generator_version": 3, "checks": []}})
    handlers["POST /v1/profiles/agt_p1/identity/upgrade"] = (200, UPGRADE)
    c = client()
    assert c.fingerprint_checks()["checks"][0]["passed"] == 4
    assert [g["seed"] for g in c.generate_fingerprints(seed=7, count=2, timezone="Europe/Berlin")] == [7, 8]
    assert c.verified_fingerprint()["seed"] == 42
    assert c.upgrade_profile_identity("agt_p1") == UPGRADE
    assert [(x["key"], x["body"]) for x in calls] == [
        ("GET /v1/fingerprints/checks", None),
        ("POST /v1/fingerprints/generate", {"timezone": "Europe/Berlin", "seed": 7, "count": 2}),
        ("POST /v1/fingerprints/verified", {}),
        ("POST /v1/profiles/agt_p1/identity/upgrade", None),
    ]


@pytest.mark.parametrize("code", ["NOT_WINDOWS", "NOT_CHROME_FAMILY", "ALREADY_CURRENT", "SESSION_OPEN"])
def test_upgrade_refusals_are_profile_errors(http, code):
    handlers, _ = http
    handlers["POST /v1/profiles/agt_p1/identity/upgrade"] = (409, {"error": "no", "code": code})
    with pytest.raises(errors.ProfileError) as e:
        client().upgrade_profile_identity("agt_p1")
    assert e.value.code == code and e.value.status == 409


def test_async(http):
    handlers, _ = http
    handlers["GET /v1/fingerprints/checks"] = (200, CHECKS)
    handlers["POST /v1/profiles/agt_p1/identity/upgrade"] = (200, UPGRADE)

    async def go():
        a = browsa.AsyncClient("agt_live_test", base_url="https://api.test")
        assert (await a.fingerprint_checks())["engine"] == "159-v27"
        assert (await a.upgrade_profile_identity("agt_p1"))["applies"] == "next_launch"

    asyncio.run(go())


def test_fingerprint_seed_is_sent_on_create_agent_and_create_profile(http):
    handlers, calls = http
    handlers["POST /v1/agents"] = (201, {"id": "agt_a1"})
    handlers["POST /v1/profiles"] = (201, {"id": "agt_p1"})
    c = client()
    c.create_agent(os_type="linux", fingerprint_seed=42)
    c.create_profile(name="p", fingerprint_seed=43)
    assert calls[0]["body"]["fingerprint_seed"] == 42
    assert calls[1]["body"]["fingerprint_seed"] == 43


@pytest.mark.parametrize("code", ["INVALID_FINGERPRINT_SEED", "FINGERPRINT_SEED_UNSUPPORTED", "FINGERPRINT_SEED_CONFLICT"])
def test_fingerprint_seed_refusals_are_profile_errors(http, code):
    handlers, _ = http
    handlers["POST /v1/agents"] = (400, {"error": "no", "code": code})
    with pytest.raises(errors.ProfileError) as e:
        client().create_agent(fingerprint_seed=1)
    assert e.value.code == code
