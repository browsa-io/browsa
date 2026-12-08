"""Saved profiles (/v1/profiles): paths, bodies and error mapping against a mocked urlopen, sync and async."""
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


def test_create_profile_body_and_idempotency(http):
    handlers, calls = http
    handlers["POST /v1/profiles"] = (201, {"id": "agt_p1", "kind": "profile", "name": "shopper",
                                           "open_session": {"id": "s1", "started_at": "a", "expires_at": "b"}})
    p = client().create_profile(name="shopper", notes="n", country="us", os_type="OS_TYPE_LINUX",
                                proxy_id="px1", idempotency_key="k1")
    assert p["kind"] == "profile" and p["open_session"]["id"] == "s1"
    assert calls[0]["body"] == {"name": "shopper", "notes": "n", "country": "us",
                                "os_type": "OS_TYPE_LINUX", "proxy_id": "px1"}
    assert calls[0]["headers"]["idempotency-key"] == "k1"
    client().create_profile()
    assert calls[1]["body"] == {}


def test_list_profiles(http):
    handlers, calls = http
    handlers["GET /v1/profiles"] = (200, {"agents": [{"id": "a", "kind": "profile"}], "count": 1})
    c = client()
    assert c.list_profiles() == [{"id": "a", "kind": "profile"}]
    c.list_profiles(include_deleted=True, limit=5)
    assert calls[0]["query"] == {}
    assert calls[1]["query"] == {"include_deleted": "true", "limit": "5"}


def test_get_update_delete(http):
    handlers, calls = http
    handlers["GET /v1/profiles/agt_p1"] = (200, {"id": "agt_p1"})
    handlers["PATCH /v1/profiles/agt_p1"] = (200, {"id": "agt_p1", "name": "x"})
    handlers["DELETE /v1/profiles/agt_p1"] = (204, None)
    c = client()
    c.get_profile("agt_p1")
    c.update_profile("agt_p1", name="x")
    c.update_profile("agt_p1", notes="")
    c.update_profile("agt_p1", name="a", notes="b")
    assert c.delete_profile("agt_p1") is None
    assert [(x["key"], x["body"]) for x in calls] == [
        ("GET /v1/profiles/agt_p1", None),
        ("PATCH /v1/profiles/agt_p1", {"name": "x"}),
        ("PATCH /v1/profiles/agt_p1", {"notes": ""}),
        ("PATCH /v1/profiles/agt_p1", {"name": "a", "notes": "b"}),
        ("DELETE /v1/profiles/agt_p1", None),
    ]
    with pytest.raises(ValueError):
        c.update_profile("agt_p1")


def test_open_close_runs_live(http):
    handlers, calls = http
    handlers["POST /v1/profiles/agt_p1/sessions"] = (201, {"id": "agt_p1", "kind": "profile"})
    handlers["DELETE /v1/profiles/agt_p1/sessions"] = (200, {"id": "agt_p1", "status": "closed", "closed_sessions": []})
    handlers["GET /v1/profiles/agt_p1/sessions"] = (200, {"sessions": [
        {"id": "s1", "started_at": "t", "closed_at": None, "seconds": 4, "cost_usd": "0.100", "status": "running"}], "total": 7})
    handlers["POST /v1/profiles/agt_p1/live"] = (200, {"live_url": "https://browsa.io/live#c=x", "scope": "control", "agent_id": "agt_p1"})
    c = client()
    c.open_profile("agt_p1", start_url="https://example.com/", ttl="30m", country="de", idempotency_key="k2")
    c.open_profile("agt_p1")
    assert c.close_profile("agt_p1")["closed_sessions"] == []
    runs = c.profile_runs("agt_p1", limit=3)
    assert runs["total"] == 7 and runs["sessions"][0]["cost_usd"] == "0.100"
    link = c.profile_live("agt_p1", scope="control", ttl_seconds=900)
    assert link["live_url"].startswith("https://browsa.io/live")
    assert calls[0]["body"] == {"initial_url": "https://example.com/", "country": "de", "ttl": "30m"}
    assert calls[0]["headers"]["idempotency-key"] == "k2"
    assert calls[1]["body"] == {}
    assert calls[2]["key"] == "DELETE /v1/profiles/agt_p1/sessions"
    assert calls[3]["key"] == "GET /v1/profiles/agt_p1/sessions" and calls[3]["query"] == {"limit": "3"}
    assert calls[4]["body"] == {"scope": "control", "ttl_seconds": 900}


def test_errors_map_to_classes(http):
    handlers, _ = http
    handlers["GET /v1/profiles/agt_x"] = (404, {"error": "no such profile", "code": "NOT_FOUND", "request_id": "r2"})
    handlers["POST /v1/profiles/agt_p1/live"] = (409, {"error": "no open session", "code": "NO_OPEN_SESSION"})
    handlers["PATCH /v1/profiles/agt_p1"] = (400, {"error": "name too long", "code": "INVALID_REQUEST"})
    handlers["GET /v1/profiles"] = (401, {"error": "bad key", "code": "UNAUTHORIZED"})
    c = client()
    with pytest.raises(errors.NotFoundError) as e:
        c.get_profile("agt_x")
    assert e.value.request_id == "r2"
    with pytest.raises(errors.APIError) as e2:
        c.profile_live("agt_p1")
    assert e2.value.code == "NO_OPEN_SESSION" and e2.value.status == 409
    with pytest.raises(errors.APIError) as e3:
        c.update_profile("agt_p1", name="x" * 81)
    assert e3.value.status == 400
    with pytest.raises(errors.AuthError):
        c.list_profiles()


def test_trash_restore_network_log_and_hold(http):
    handlers, calls = http
    trashed = {"id": "agt_t1", "state": "trashed", "trashed_at": "t0", "purge_after": "t30"}
    handlers["DELETE /v1/profiles/agt_t1"] = (200, trashed)
    handlers["GET /v1/profiles"] = (200, {"agents": [trashed]})
    handlers["POST /v1/profiles/agt_t1/restore"] = (200, {"restored": True, "renewal_usd": "0.000", "storage_usd": "0.000", "profile": {"id": "agt_t1", "state": "closed"}})
    handlers["GET /v1/agents/agt_t1/network"] = (200, {"entries": [{"method": "GET", "url": "https://e.com/?token=***"}], "next_cursor": "g.1", "has_more": False})
    handlers["POST /v1/agents/agt_t1/act"] = (409, {"error": "A person is controlling this browser", "code": "HELD_BY_HUMAN", "retry_after_s": 12, "control": "human"})
    c = client()
    assert c.delete_profile("agt_t1")["purge_after"] == "t30"
    c.delete_profile("agt_t1", permanent=True)
    assert c.list_trashed_profiles(limit=5) == [trashed]
    assert c.restore_profile("agt_t1")["profile"]["state"] == "closed"
    assert c.network_log("agt_t1", since="g.0", limit=2)["next_cursor"] == "g.1"
    assert [(x["key"], x["query"]) for x in calls] == [
        ("DELETE /v1/profiles/agt_t1", {}),
        ("DELETE /v1/profiles/agt_t1", {"permanent": "true"}),
        ("GET /v1/profiles", {"state": "trashed", "limit": "5"}),
        ("POST /v1/profiles/agt_t1/restore", {}),
        ("GET /v1/agents/agt_t1/network", {"since": "g.0", "limit": "2"}),
    ]
    with pytest.raises(errors.HeldByHumanError) as e:
        c.act("agt_t1", "click", id=1)
    assert e.value.retry_after_s == 12 and e.value.status == 409 and isinstance(e.value, errors.APIError)

    async def go():
        a = browsa.AsyncClient("agt_live_test", base_url="https://api.test")
        assert await a.list_trashed_profiles() == [trashed]
        assert (await a.restore_profile("agt_t1"))["restored"] is True
        assert (await a.network_log("agt_t1"))["next_cursor"] == "g.1"
        assert (await a.delete_profile("agt_t1"))["state"] == "trashed"

    asyncio.run(go())


def test_async_client_mirrors_every_method(http):
    handlers, calls = http
    handlers["POST /v1/profiles"] = (201, {"id": "agt_p1"})
    handlers["GET /v1/profiles"] = (200, {"agents": []})
    handlers["GET /v1/profiles/agt_p1"] = (200, {"id": "agt_p1"})
    handlers["PATCH /v1/profiles/agt_p1"] = (200, {"id": "agt_p1"})
    handlers["DELETE /v1/profiles/agt_p1"] = (204, None)
    handlers["POST /v1/profiles/agt_p1/sessions"] = (201, {"id": "agt_p1"})
    handlers["DELETE /v1/profiles/agt_p1/sessions"] = (200, {"closed_sessions": []})
    handlers["GET /v1/profiles/agt_p1/sessions"] = (200, {"sessions": [], "total": 0})
    handlers["POST /v1/profiles/agt_p1/live"] = (200, {"live_url": "u"})

    async def go():
        c = browsa.AsyncClient("agt_live_test", base_url="https://api.test")
        await c.create_profile(name="n")
        await c.list_profiles(include_deleted=True)
        await c.get_profile("agt_p1")
        await c.update_profile("agt_p1", notes="t")
        await c.open_profile("agt_p1", start_url="https://e.com")
        await c.profile_runs("agt_p1")
        await c.profile_live("agt_p1")
        await c.close_profile("agt_p1")
        await c.delete_profile("agt_p1")

    asyncio.run(go())
    assert [x["key"] for x in calls] == [
        "POST /v1/profiles", "GET /v1/profiles", "GET /v1/profiles/agt_p1", "PATCH /v1/profiles/agt_p1",
        "POST /v1/profiles/agt_p1/sessions", "GET /v1/profiles/agt_p1/sessions", "POST /v1/profiles/agt_p1/live",
        "DELETE /v1/profiles/agt_p1/sessions", "DELETE /v1/profiles/agt_p1",
    ]
    assert calls[4]["body"] == {"initial_url": "https://e.com"}


def test_status_label_storage_mode_search_and_bulk(http):
    handlers, calls = http
    handlers["POST /v1/profiles"] = (201, {"id": "agt_p1", "status_label": "active", "storage_mode": "clear_on_close"})
    handlers["PATCH /v1/profiles/agt_p1"] = (200, {"id": "agt_p1", "status_label": None})
    handlers["GET /v1/profiles"] = (200, {"agents": [{"id": "agt_p1", "data_used": {"metered": False}}]})
    handlers["POST /v1/profiles/bulk"] = (200, {"results": [{"id": "agt_p1", "ok": True}], "opened": 1, "already_open": 0, "failed": 0})
    handlers["POST /v1/profiles/bulk-create"] = (201, {"requested": 2, "created": 2, "complete": True, "results": []})
    c = client()
    c.create_profile(name="n", status_label="active", storage_mode="clear_on_close")
    c.update_profile("agt_p1", status_label=None, storage_mode="keep")
    assert c.list_profiles(status_label="banned", q="shop tag:eu", include_data_used=True)[0]["data_used"] == {"metered": False}
    assert c.set_profile_status(["agt_p1"], "banned") == [{"id": "agt_p1", "ok": True}]
    assert c.bulk_update_profiles(["agt_p1"], {"tags": ["eu"]}) == [{"id": "agt_p1", "ok": True}]
    assert c.bulk_open_profiles(["agt_p1"], max_browsers=1, idempotency_key="k1")["opened"] == 1
    assert c.bulk_open_profiles(["agt_p1"], max_browsers=1)["failed"] == 0
    assert c.bulk_create_profiles(2, from_profile_id="agt_p1", proxy_ids=["a", "b"], name_pattern="shop-{n}", idempotency_key="k2")["complete"] is True
    assert [x["body"] for x in calls if x["body"]] == [
        {"name": "n", "status_label": "active", "storage_mode": "clear_on_close"},
        {"status_label": None, "storage_mode": "keep"},
        {"ids": ["agt_p1"], "action": "set_status", "status_label": "banned"},
        {"ids": ["agt_p1"], "action": "update", "settings": {"tags": ["eu"]}},
        {"ids": ["agt_p1"], "action": "open", "max_browsers": 1},
        {"ids": ["agt_p1"], "action": "open", "max_browsers": 1},
        {"count": 2, "from_profile_id": "agt_p1", "proxy_ids": ["a", "b"], "name_pattern": "shop-{n}"},
    ]
    assert calls[2]["query"] == {"status_label": "banned", "q": "shop tag:eu", "include": "data_used"}
    assert calls[5]["headers"]["idempotency-key"] == "k1"
    assert len(calls[6]["headers"]["idempotency-key"]) == 36  # a random key when none is passed
    assert calls[7]["headers"]["idempotency-key"] == "k2"


def test_export_import_cookie_formats_settings_and_rotate(http):
    handlers, calls = http
    doc = {"format": "browsa.profile", "version": 1, "name": "shop", "cookies": None}
    handlers["GET /v1/profiles/agt_p1/export"] = (200, doc)
    handlers["POST /v1/profiles/import"] = (201, {"id": "agt_p2", "import": {"dropped_extensions": [], "cookies": None}})
    handlers["POST /v1/profiles/agt_p1/cookies"] = (200, {"imported": 1, "skipped": [], "adjusted": [], "repaired": [], "format": "header"})
    handlers["GET /v1/workspace/settings"] = (200, {"require_proxy": False})
    handlers["PUT /v1/workspace/settings"] = (200, {"require_proxy": True})
    handlers["POST /v1/proxies"] = (201, {"id": "px1", "has_rotate_url": True})
    handlers["PATCH /v1/proxies/px1"] = (200, {"id": "px1", "has_rotate_url": False})
    handlers["POST /v1/proxies/px1/rotate"] = (200, {"id": "px1", "rotated": True, "status": 200, "elapsed_ms": 4, "check": None})
    c = client()
    assert c.export_profile("agt_p1") == doc
    c.export_profile("agt_p1", cookies=False)
    assert c.import_profile(doc, name="copy", proxy=None, idempotency_key="k")["import"]["cookies"] is None
    assert c.import_profile_cookies("agt_p1", "a=b", format="header", domain="e.com", persist_session=True)["format"] == "header"
    c.import_profile_cookies("agt_p1", {"cookies": [], "origins": []})
    assert c.workspace_settings() == {"require_proxy": False}
    assert c.set_workspace_settings(require_proxy=True) == {"require_proxy": True}
    assert c.create_proxy(host="h", port=1, rotate_url="https://r.test/x")["has_rotate_url"] is True
    c.update_proxy("px1", rotate_url="")
    assert c.rotate_proxy("px1")["rotated"] is True
    assert [(x["key"], x["query"], x["body"]) for x in calls] == [
        ("GET /v1/profiles/agt_p1/export", {}, None),
        ("GET /v1/profiles/agt_p1/export", {"cookies": "skip"}, None),
        ("POST /v1/profiles/import", {}, {"document": doc, "name": "copy", "proxy": None}),
        ("POST /v1/profiles/agt_p1/cookies", {}, {"format": "header", "text": "a=b", "domain": "e.com", "persist_session": True}),
        ("POST /v1/profiles/agt_p1/cookies", {}, {"cookies": [], "origins": []}),
        ("GET /v1/workspace/settings", {}, None),
        ("PUT /v1/workspace/settings", {}, {"require_proxy": True}),
        ("POST /v1/proxies", {}, {"host": "h", "port": 1, "rotate_url": "https://r.test/x"}),
        ("PATCH /v1/proxies/px1", {}, {"rotate_url": ""}),
        ("POST /v1/proxies/px1/rotate", {}, None),
    ]
    assert calls[2]["headers"]["idempotency-key"] == "k"

    async def go():
        a = browsa.AsyncClient("agt_live_test", base_url="https://api.test")
        assert (await a.export_profile("agt_p1"))["name"] == "shop"
        assert (await a.import_profile(doc))["id"] == "agt_p2"
        assert (await a.rotate_proxy("px1"))["status"] == 200
        assert (await a.set_workspace_settings(require_proxy=True))["require_proxy"] is True
        assert (await a.workspace_settings()) == {"require_proxy": False}
        await a.create_proxy(host="h")
        await a.update_proxy("px1", name="n")

    asyncio.run(go())


def test_older_names_still_work(http):
    handlers, calls = http
    handlers["GET /v1/agents"] = (200, {"agents": [{"id": "b"}]})
    assert client().list_identities() == [{"id": "b"}]
