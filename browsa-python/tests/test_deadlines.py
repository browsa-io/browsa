"""Deadlines, retries and CREATE_TIMEOUT. A fake local HTTP server: no production."""
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer as HTTPServer

import pytest

import browsa
from browsa import errors
from browsa.client import backoff_s


class Fake:
    """Replies pop in order (the last repeats). A reply is (status, body, headers) or "hang" (sleeps past the deadline)."""

    def __init__(self, replies):
        self.replies, self.seen = list(replies), []
        fake = self

        class H(BaseHTTPRequestHandler):
            def _do(self):
                n = int(self.headers.get("Content-Length") or 0)
                if n:
                    self.rfile.read(n)
                fake.seen.append((self.command, self.path, self.headers.get("Idempotency-Key")))
                r = fake.replies.pop(0) if len(fake.replies) > 1 else fake.replies[0]
                if r == "hang":
                    time.sleep(0.6)
                    return
                status, body, *h = r
                data = json.dumps(body).encode() if not isinstance(body, bytes) else body
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                for k, v in (h[0] if h else {}).items():
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(data)

            do_GET = do_POST = do_DELETE = _do

            def log_message(self, *a):
                pass

        self.srv = HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.srv.server_port}"
        self.waits = []

    def client(self, **kw):
        return browsa.Client("agt_live_test", base_url=self.url, sleep=self.waits.append, **kw)

    def close(self):
        self.srv.shutdown()


@pytest.fixture
def fake():
    made = []

    def make(*a):
        f = Fake(*a)
        made.append(f)
        return f

    yield make
    for f in made:
        f.close()


OK = (200, {"balance": 5})


def test_get_retried_after_timeout_and_gateway_error(fake):
    f = fake(["hang", (502, b"bad gateway"), OK])
    assert f.client(timeout=0.2).credits()["balance"] == 5
    assert len(f.seen) == 3


def test_get_gives_up_after_two_retries(fake):
    f = fake(["hang"])
    with pytest.raises(errors.TimeoutError):
        f.client(timeout=0.2).credits()
    assert len(f.seen) == 3


def test_api_error_is_not_retried_and_retries_zero_turns_it_off(fake):
    f = fake([(404, {"code": "NOT_FOUND", "error": "no"})])
    with pytest.raises(errors.NotFoundError):
        f.client().get_agent("agt_1")
    assert len(f.seen) == 1
    g = fake(["hang"])
    with pytest.raises(errors.TimeoutError):
        g.client(timeout=0.2, retries=0).credits()
    assert len(g.seen) == 1


def test_429_waits_retry_after(fake):
    f = fake([(429, {"code": "RATE_LIMITED", "error": "slow"}, {"Retry-After": "3"}), OK])
    f.client().credits()
    assert f.waits == [3.0]


def test_post_without_key_is_sent_once(fake):
    f = fake(["hang"])
    with pytest.raises(errors.TimeoutError):
        f.client(timeout=0.2)._t.request("POST", "/v1/anything", body={})
    assert len(f.seen) == 1


def test_create_agent_repeats_with_the_same_key(fake):
    f = fake(["hang", (201, {"id": "agt_9"})])
    r = f.client(create_timeout=0.2).create_agent()
    assert r["id"] == "agt_9"
    assert len(f.seen) == 2 and f.seen[0][2] and f.seen[0][2] == f.seen[1][2]
    g = fake([(409, {"code": "IDEMPOTENCY_CONFLICT", "error": "in progress"}), (201, {"id": "agt_2"})])
    g.client().create_agent(idempotency_key="mine")
    assert [s[2] for s in g.seen] == ["mine", "mine"] and g.waits[0] >= 2.0


def test_create_timeout_error_shape(fake):
    f = fake(["hang"])
    with pytest.raises(errors.CreateTimeoutError) as ei:
        f.client().create_agent(persona="shopper", timeout=0.2)
    e = ei.value
    assert isinstance(e, errors.TimeoutError) and e.code == "CREATE_TIMEOUT"
    msg = str(e)
    assert "may have been created" in msg and "list your browsers" in msg and 'persona "shopper"' in msg
    assert len({s[2] for s in f.seen}) == 1 and len(f.seen) == 3


def test_create_connection_error_is_not_a_timeout():
    # nothing listens on port 1: refused before any request is sent
    c = browsa.Client("agt_live_test", base_url="http://127.0.0.1:1", sleep=lambda s: None)
    with pytest.raises(errors.BrowsaError) as ei:
        c.create_agent()
    e = ei.value
    assert not isinstance(e, errors.CreateTimeoutError) and "network error" in str(e) and "may have been created" not in str(e)


def test_create_api_error_raised_at_once(fake):
    f = fake([(402, {"code": "INSUFFICIENT_CREDITS", "error": "no credits"})])
    with pytest.raises(errors.BrowsaError) as ei:
        f.client().create_agent()
    assert ei.value.status == 402 and len(f.seen) == 1


def test_backoff_is_jittered_and_capped():
    assert backoff_s(0, rnd=lambda: 1) == 0.5
    assert backoff_s(10, rnd=lambda: 1) == 8.0
    assert backoff_s(3, rnd=lambda: 0) == 0.0
