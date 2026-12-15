"""act "upload" with file bytes, and computer() space: mocked urlopen, sync and async."""
import asyncio
import email
import io
import json
import urllib.error
import urllib.request

import pytest

import browsa
from browsa import errors

OK = {"text": "ok", "status": "ok", "action": "upload", "tab": "t1", "session": "s1", "ids_reset": False}


class _Resp:
    def __init__(self, body, status=200):
        self._b = json.dumps(body).encode()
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
    calls, out = [], {"r": (200, OK)}

    def fake_urlopen(req, timeout=None):
        calls.append({"path": req.full_url, "ctype": req.get_header("Content-type"), "data": req.data})
        status, body = out["r"]
        if status >= 400:
            raise urllib.error.HTTPError(req.full_url, status, "err", {}, io.BytesIO(json.dumps(body).encode()))
        return _Resp(body, status)

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    return calls, out


def client():
    return browsa.Client("agt_live_test", base_url="https://api.test")


def parts(call):
    msg = email.message_from_bytes(b"Content-Type: " + call["ctype"].encode() + b"\r\n\r\n" + call["data"])
    return [(p.get_param("name", header="content-disposition"), p.get_filename(), p.get_payload(decode=True))
            for p in msg.get_payload()]


def test_upload_sends_action_then_file_parts(http, tmp_path):
    calls, _ = http
    (tmp_path / "cv.pdf").write_bytes(b"%PDF-x")
    fobj = io.BytesIO(b"fo")
    fobj.name = "/some/dir/f.bin"
    r = client().upload("agt_1", [str(tmp_path / "cv.pdf"), ("n.txt", b"hey"), fobj], id=14, tab="t0")
    assert r["status"] == "ok"
    assert calls[0]["path"] == "https://api.test/v1/agents/agt_1/act"
    assert calls[0]["ctype"].startswith("multipart/form-data; boundary=")
    ps = parts(calls[0])
    assert json.loads(ps[0][2]) == {"action": "upload", "id": 14, "tab": "t0"} and ps[0][1] is None
    assert [(p[0], p[1], p[2]) for p in ps[1:]] == [("file", "cv.pdf", b"%PDF-x"), ("file", "n.txt", b"hey"), ("file", "f.bin", b"fo")]


def test_upload_reuses_the_session_and_413_is_typed(http):
    calls, out = http
    c = client()
    c.upload("agt_1", [("a", b"1")], role="textbox", name="File")
    c.upload("agt_1", [("a", b"1")], id=1)
    assert "session" not in json.loads(parts(calls[0])[0][2])
    assert json.loads(parts(calls[1])[0][2])["session"] == "s1"
    out["r"] = (413, {"code": "PAYLOAD_TOO_LARGE", "error": "too big"})
    with pytest.raises(errors.BrowsaError) as e:
        c.upload("agt_1", [("a", b"1")], id=1)
    assert e.value.status == 413


def test_upload_async(http):
    calls, _ = http
    r = asyncio.run(browsa.AsyncClient("agt_live_test", base_url="https://api.test").upload("agt_1", [("a", b"1")], id=2))
    assert r["status"] == "ok" and len(calls) == 1


def test_computer_space_is_sent(http):
    calls, out = http
    out["r"] = (200, {"ok": True, "width": 2560, "height": 1440, "scale": 0.5, "screenshot_width": 1280, "screenshot_height": 720})
    r = client().computer("agt_1", "left_click", x=10, y=20, space="screenshot")
    assert json.loads(calls[0]["data"]) == {"action": "left_click", "x": 10, "y": 20, "space": "screenshot"}
    assert (r["scale"], r["screenshot_width"], r["screenshot_height"]) == (0.5, 1280, 720)
