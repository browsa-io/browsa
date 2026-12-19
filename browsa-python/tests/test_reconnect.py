"""cdp_url retries and with_reconnect, sync and async. A fake local HTTP server and fake
browsers: no production, no real browser."""
import asyncio
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

import browsa
from browsa import errors

CDP = "https://cdp.test/api/v1/cdp/p1"


class Fake:
    """HTTP server: GET /v1/agents/agt_1/cdp pops from cdp_replies (last repeats);
    GET /v1/agents/agt_1 pops from agent_replies. A reply is (status, body)."""

    def __init__(self, cdp_replies, agent_replies=((200, {"status": "running"}),)):
        self.cdp, self.agent, self.seen = list(cdp_replies), list(agent_replies), []
        fake = self

        class H(BaseHTTPRequestHandler):
            def do_GET(self):
                fake.seen.append(self.path)
                q = fake.cdp if self.path.endswith("/cdp") else fake.agent
                status, body = q.pop(0) if len(q) > 1 else q[0]
                data = json.dumps(body).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *a):
                pass

        self.srv = HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.srv.server_port}"

    def client(self):
        return browsa.Client("agt_live_test", base_url=self.url)

    def aclient(self):
        return browsa.AsyncClient("agt_live_test", base_url=self.url)

    def close(self):
        self.srv.shutdown()


@pytest.fixture
def fake():
    made = []

    def make(*a, **k):
        f = Fake(*a, **k)
        made.append(f)
        return f

    yield make
    for f in made:
        f.close()


OK = (200, {"cdp_http": CDP})


def err(status, code, msg="x"):
    return (status, {"code": code, "error": msg})


def test_cdp_url_ok(fake):
    f = fake([OK])
    assert f.client().cdp_url("agt_1", sleep=lambda s: None) == CDP
    assert f.seen == ["/v1/agents/agt_1/cdp"]


def test_retry_502_then_success(fake):
    f = fake([err(502, "BAD_GATEWAY"), err(503, "X"), OK])
    sleeps = []
    assert f.client().cdp_url("agt_1", sleep=sleeps.append) == CDP
    assert len(f.seen) == 3 and len(sleeps) == 2


def test_retry_409_while_starting(fake):
    f = fake([err(409, "AGENT_NOT_RUNNING"), OK])
    assert f.client().cdp_url("agt_1", sleep=lambda s: None) == CDP
    assert len(f.seen) == 2


def test_retry_network_error():
    c = browsa.Client("agt_live_test", base_url="http://127.0.0.1:1")  # nothing listens
    sleeps = []
    with pytest.raises(errors.BrowsaError) as ei:
        c.cdp_url("agt_1", attempts=3, sleep=sleeps.append)
    assert ei.value.status is None and len(sleeps) == 2


@pytest.mark.parametrize("status,code,cls", [
    (401, "UNAUTHORIZED", errors.AuthError), (402, "INSUFFICIENT_CREDITS", errors.APIError),
    (404, "NOT_FOUND", errors.NotFoundError), (409, "ENGINE_UNSUPPORTED", errors.APIError),
    (400, "BAD_REQUEST", errors.APIError)])
def test_no_retry_on_4xx(fake, status, code, cls):
    f = fake([err(status, code, "nope")])
    with pytest.raises(cls) as ei:
        f.client().cdp_url("agt_1", sleep=lambda s: pytest.fail("slept"))
    assert ei.value.status == status and ei.value.code == code and "nope" in str(ei.value)
    assert len(f.seen) == 1


def test_gives_up_after_5_and_backoff_is_capped(fake):
    f = fake([err(503, "UNAVAILABLE")])
    sleeps = []
    with pytest.raises(errors.APIError):
        f.client().cdp_url("agt_1", sleep=sleeps.append)
    assert len(f.seen) == 5 and len(sleeps) == 4
    for got, base in zip(sleeps, [0.5, 1, 2, 4]):
        assert base * 0.75 <= got <= base
    sleeps.clear()
    with pytest.raises(errors.APIError):
        f.client().cdp_url("agt_1", attempts=8, sleep=sleeps.append)
    assert len(sleeps) == 7 and max(sleeps) <= 8 and sleeps[-1] >= 6


class FakeBrowser:
    def __init__(self):
        self.connected = True
        self.handlers = []
        self.closed = False

    def is_connected(self):
        return self.connected

    def on(self, event, cb):
        self.handlers.append(cb)

    def drop(self):
        self.connected = False
        for h in self.handlers:
            h(self)

    def close(self):
        self.closed = True


class Gone(Exception):
    pass


def connector_factory(browsers, awaitable=False):
    def conn(url, headers):
        assert url == CDP and headers["X-API-Key"] == "agt_live_test"
        b = FakeBrowser()
        browsers.append(b)
        return b

    if not awaitable:
        return conn

    async def aconn(url, headers):
        return conn(url, headers)

    return aconn


def test_returns_fn_result_when_nothing_drops(fake):
    f, bs = fake([OK]), []
    assert f.client().with_reconnect("agt_1", lambda b: 42, connector=connector_factory(bs), sleep=lambda s: None) == 42
    assert len(bs) == 1 and bs[0].closed


def test_reconnects_after_drop_and_reruns_fn(fake):
    f, bs, calls = fake([OK]), [], []

    def fn(b):
        calls.append(b)
        if len(calls) == 1:
            b.drop()
            raise Gone("Target closed")
        return "done"

    assert f.client().with_reconnect("agt_1", fn, connector=connector_factory(bs), sleep=lambda s: None) == "done"
    assert len(bs) == 2 and calls == bs
    assert "/v1/agents/agt_1" in f.seen


def test_other_fn_errors_pass_through(fake):
    f, bs = fake([OK]), []

    def fn(b):
        raise ValueError("my bug")

    with pytest.raises(ValueError):
        f.client().with_reconnect("agt_1", fn, connector=connector_factory(bs), sleep=lambda s: None)
    assert len(bs) == 1


@pytest.mark.parametrize("reason", ["stopped", "ttl_reached", "out_of_credits"])
def test_stopped_browser_is_not_reconnected(fake, reason):
    f, bs = fake([OK], [(200, {"status": "closed", "stop_reason": reason})]), []

    def fn(b):
        b.drop()
        raise Gone("closed")

    with pytest.raises(errors.APIError) as ei:
        f.client().with_reconnect("agt_1", fn, connector=connector_factory(bs), sleep=lambda s: None)
    e = ei.value
    assert e.code == "AGENT_NOT_RUNNING" and e.body["stop_reason"] == reason and "hromium" not in str(e)
    assert len(bs) == 1


def test_gone_browser_404_counts_as_stopped(fake):
    f, bs = fake([OK], [err(404, "NOT_FOUND", "no such browser")]), []

    def fn(b):
        b.drop()
        raise Gone("closed")

    with pytest.raises(errors.APIError) as ei:
        f.client().with_reconnect("agt_1", fn, connector=connector_factory(bs), sleep=lambda s: None)
    assert ei.value.code == "AGENT_NOT_RUNNING" and ei.value.body["stop_reason"] == "stopped" and len(bs) == 1


def test_connect_itself_is_retried_after_a_drop_not_the_first_time(fake):
    f, bs, tries, calls = fake([OK]), [], [], []
    base = connector_factory(bs)

    def conn(url, headers):
        tries.append(1)
        if len(tries) in (2, 3):
            raise OSError("connection refused")
        return base(url, headers)

    def fn(b):
        calls.append(1)
        if len(calls) == 1:
            b.drop()
            raise Gone("closed")
        return "ok"

    assert f.client().with_reconnect("agt_1", fn, connector=conn, sleep=lambda s: None) == "ok"
    assert len(tries) == 4

    def bad(url, headers):
        raise OSError("first connect fails")

    with pytest.raises(OSError):
        f.client().with_reconnect("agt_1", lambda b: 1, connector=bad, sleep=lambda s: None)


def test_max_reconnects(fake):
    f, bs, calls = fake([OK]), [], []

    def fn(b):
        calls.append(1)
        b.drop()
        raise Gone("closed")

    with pytest.raises(errors.BrowsaError) as ei:
        f.client().with_reconnect("agt_1", fn, max_reconnects=2, connector=connector_factory(bs), sleep=lambda s: None)
    assert ei.value.code == "RECONNECT_LIMIT" and len(calls) == 3 and len(bs) == 3


def test_async_reconnects_and_stops(fake):
    async def run():
        f, bs, calls = fake([OK]), [], []

        async def fn(b):
            calls.append(1)
            if len(calls) == 1:
                asyncio.get_running_loop().call_later(0.01, b.drop)
                await asyncio.sleep(30)  # hangs until the drop cancels it
            return "done"

        c = f.aclient()
        assert await c.with_reconnect("agt_1", fn, connector=connector_factory(bs, True), sleep=lambda s: None) == "done"
        assert len(bs) == 2

        g, bs2 = fake([OK], [(200, {"status": "closed", "stop_reason": "out_of_credits"})]), []

        async def fn2(b):
            b.drop()
            raise Gone("closed")

        with pytest.raises(errors.APIError) as ei:
            await g.aclient().with_reconnect("agt_1", fn2, connector=connector_factory(bs2, True), sleep=lambda s: None)
        assert ei.value.body["stop_reason"] == "out_of_credits" and len(bs2) == 1

    asyncio.run(run())


def test_missing_playwright_is_plain(fake, monkeypatch):
    try:
        import playwright  # noqa: F401
        pytest.skip("playwright is installed here")
    except ImportError:
        pass
    with pytest.raises(ImportError, match="pip install playwright"):
        fake([OK]).client().connect_playwright("agt_1")


def test_with_reconnect_gone_and_unreachable_are_told_apart(fake):
    f = fake([(200, {"cdp_http": CDP})])
    c = f.client()
    n = {"v": 0}

    class B:
        def __init__(self): self.dropped = False
        def is_connected(self): return False
        def close(self): pass

    def connector_gone(url, headers):
        n["v"] += 1
        if n["v"] == 2:
            raise errors.APIError("x", code="AGENT_NOT_RUNNING", status=409)
        return B()

    with pytest.raises(errors.BrowsaError) as ei:
        c.with_reconnect("agt_1", lambda b: (_ for _ in ()).throw(RuntimeError("closed")), connector=connector_gone, sleep=lambda s: None)
    assert ei.value.code == "AGENT_NOT_RUNNING" and "is gone (closed or expired)" in str(ei.value)

    n["v"] = 0

    def connector_down(url, headers):
        n["v"] += 1
        if n["v"] > 1:
            raise OSError("connect ECONNREFUSED")
        return B()

    with pytest.raises(errors.BrowsaError) as ei:
        c.with_reconnect("agt_1", lambda b: (_ for _ in ()).throw(RuntimeError("closed")), connector=connector_down, sleep=lambda s: None, attempts=3)
    assert ei.value.code == "BROWSER_UNREACHABLE" and "could not be reached after 3 tries" in str(ei.value)
