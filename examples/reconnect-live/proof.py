"""Python half of the live proof (started by run.mjs, which owns the key and the browser).
Needs `pip install playwright` in the venv (no browser download: it only connects over CDP)."""
import os
import subprocess
import sys
import threading
import time

sys.path.insert(0, os.environ["REPO_SDK"])
import browsa  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
agent_id = os.environ["BROWSA_AGENT_ID"]
ok = True


def step(name, passed, ms=None, extra=""):
    global ok
    ok = ok and passed
    print(f"{'PASS' if passed else 'FAIL'}  [py] {name}" + (f"  ({ms} ms)" if ms is not None else "") + (f"  {extra}" if extra else ""))


node = subprocess.Popen(["node", os.path.join(HERE, "passthrough.mjs"), os.environ["BROWSA_CDP_ORIGIN"]],
                        stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
port = node.stdout.readline().split()[1]
local = f"http://127.0.0.1:{port}"


def send(cmd):
    node.stdin.write(cmd + "\n")
    node.stdin.flush()
    node.stdout.readline()


client = browsa.Client(os.environ["BROWSA_API_KEY"])
real_request = client._t.request


def request(method, path, **kw):
    r = real_request(method, path, **kw)
    if path.endswith("/cdp") and isinstance(r, dict) and r.get("cdp_http"):
        r["cdp_http"] = local + "/" + r["cdp_http"].split("/", 3)[3]
    return r


client._t.request = request

try:
    t = time.time()
    b = client.connect_playwright(agent_id)
    attach = int((time.time() - t) * 1000)
    page = next(p for p in b.contexts[0].pages if "example.com" in p.url)
    step("connect_playwright", True, attach, f"window.name was {page.evaluate('window.name')!r}")
    b.close()

    calls, marks = [], {}

    def work(browser):
        calls.append(1)
        pages = browser.contexts[0].pages
        p = next((x for x in pages if "example.com" in x.url), pages[0])
        if len(calls) == 1:
            def cut():
                marks["cut"] = time.time()
                send("cut")
                time.sleep(1.5)
                send("restart")
            threading.Timer(1.0, cut).start()
            p.wait_for_timeout(30000)  # raises when the socket is cut
            return "not cut"
        marks["second"] = time.time()
        marks["name"] = p.evaluate("window.name")
        return "finished"

    out = client.with_reconnect(agent_id, work)
    step("cut connection, with_reconnect reconnects and finishes", out == "finished" and len(calls) == 2,
         int((marks["second"] - marks["cut"]) * 1000), f"fn calls {len(calls)}")
    step("same page still open, window.name == 'kept'", marks.get("name") == "kept", None, f"saw {marks.get('name')!r}")
except Exception as e:  # noqa: BLE001
    step("python proof", False, None, f"{type(e).__name__}: {e}")
finally:
    node.stdin.write("quit\n")
    node.stdin.flush()
sys.exit(0 if ok else 1)
