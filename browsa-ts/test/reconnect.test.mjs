// cdpUrl retries and withReconnect. Mocked HTTP and fake browsers, no production, no real browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";

import { Client, AuthError, NotFoundError, BrowsaError } from "../dist/index.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const err = (status, code, error = "x") => json({ code, error }, status);
const CDP = "https://cdp.test/api/v1/cdp/p1";

// replies: one per call, in order; the last one repeats. A function reply gets the path.
function client(replies) {
  const seen = [];
  let i = 0;
  const c = new Client({
    apiKey: "agt_live_test",
    fetch: async (url, init) => {
      const path = new URL(url).pathname;
      seen.push(`${init.method} ${path}`);
      const r = replies[Math.min(i++, replies.length - 1)];
      const x = typeof r === "function" ? r(path) : r;
      return x.clone();
    },
  });
  return { c, seen };
}
const sleeps = [];
const sleep = async (ms) => { sleeps.push(ms); };

test("cdpUrl returns cdp_http", async () => {
  const { c, seen } = client([json({ cdp_http: CDP })]);
  assert.equal(await c.cdpUrl("agt_1", { sleep }), CDP);
  assert.deepEqual(seen, ["GET /v1/agents/agt_1/cdp"]);
});

test("cdpUrl retries 502 then succeeds", async () => {
  sleeps.length = 0;
  const { c, seen } = client([err(502, "BAD_GATEWAY"), err(503, "X"), json({ cdp_http: CDP })]);
  assert.equal(await c.cdpUrl("agt_1", { sleep }), CDP);
  assert.equal(seen.length, 3);
  assert.equal(sleeps.length, 2);
});

test("cdpUrl retries 409 AGENT_NOT_RUNNING while starting", async () => {
  const { c, seen } = client([err(409, "AGENT_NOT_RUNNING"), json({ cdp_http: CDP })]);
  assert.equal(await c.cdpUrl("agt_1", { sleep }), CDP);
  assert.equal(seen.length, 2);
});

test("cdpUrl retries a network error", async () => {
  let n = 0;
  const c = new Client({ apiKey: "agt_live_test", fetch: async () => { if (n++ === 0) throw new Error("socket hang up"); return json({ cdp_http: CDP }); } });
  assert.equal(await c.cdpUrl("agt_1", { sleep }), CDP);
  assert.equal(n, 2);
});

test("cdpUrl does not retry 401, 402, 404 or other 4xx", async () => {
  for (const [status, code, cls] of [[401, "UNAUTHORIZED", AuthError], [402, "INSUFFICIENT_CREDITS", BrowsaError], [404, "NOT_FOUND", NotFoundError], [409, "ENGINE_UNSUPPORTED", BrowsaError], [400, "BAD_REQUEST", BrowsaError]]) {
    const { c, seen } = client([err(status, code, "nope")]);
    await assert.rejects(c.cdpUrl("agt_1", { sleep }), (e) => e instanceof cls && e.status === status && e.code === code && /nope/.test(e.message));
    assert.equal(seen.length, 1, String(status));
  }
});

test("cdpUrl gives up after 5 tries; waits double and stay under the 8 s cap", async () => {
  sleeps.length = 0;
  const { c, seen } = client([err(503, "UNAVAILABLE")]);
  await assert.rejects(c.cdpUrl("agt_1", { sleep }), (e) => e.status === 503);
  assert.equal(seen.length, 5);
  assert.equal(sleeps.length, 4);
  [500, 1000, 2000, 4000].forEach((base, i) => assert.ok(sleeps[i] <= base && sleeps[i] >= base * 0.75, `${sleeps[i]} vs ${base}`));
  sleeps.length = 0;
  const b = client([err(503, "UNAVAILABLE")]);
  await assert.rejects(b.c.cdpUrl("agt_1", { sleep, attempts: 8 }));
  assert.equal(sleeps.length, 7);
  assert.ok(sleeps.every((ms) => ms <= 8000));
  assert.ok(sleeps[6] >= 6000);
});

class FakeBrowser extends EventEmitter {
  connected = true;
  isConnected() { return this.connected; }
  drop(code = 1001) { this.connected = false; this.emit("disconnected", code); }
  async close() { this.connected = false; }
}

function harness(agentReplies) {
  // GET .../cdp always works; GET /v1/agents/agt_1 follows agentReplies.
  let a = 0;
  const { c, seen } = client([(path) => (path.endsWith("/cdp") ? json({ cdp_http: CDP }) : agentReplies[Math.min(a++, agentReplies.length - 1)])]);
  const browsers = [];
  const connector = async (url, headers) => {
    assert.equal(url, CDP);
    assert.equal(headers["X-API-Key"], "agt_live_test");
    const b = new FakeBrowser();
    browsers.push(b);
    return b;
  };
  return { c, seen, browsers, connector };
}

test("withReconnect returns what fn returns when nothing drops", async () => {
  const h = harness([json({ status: "running" })]);
  const r = await h.c.withReconnect("agt_1", async () => 42, { connector: h.connector, sleep });
  assert.equal(r, 42);
  assert.equal(h.browsers.length, 1);
});

test("withReconnect reconnects after a 1001 close and runs fn again", async () => {
  const h = harness([json({ status: "running" })]);
  let calls = 0;
  const r = await h.c.withReconnect("agt_1", async (b) => {
    calls++;
    if (calls === 1) { setTimeout(() => b.drop(1001), 5); return new Promise(() => {}); } // hangs until the drop
    return "done";
  }, { connector: h.connector, sleep });
  assert.equal(r, "done");
  assert.equal(calls, 2);
  assert.equal(h.browsers.length, 2);
  assert.ok(h.seen.includes("GET /v1/agents/agt_1"));
});

test("withReconnect treats an fn error on a dropped connection as a drop, but passes on other errors", async () => {
  const h = harness([json({ status: "running" })]);
  let calls = 0;
  const r = await h.c.withReconnect("agt_1", async (b) => {
    if (++calls === 1) { b.drop(); throw new Error("Target closed"); }
    return "ok";
  }, { connector: h.connector, sleep });
  assert.equal(r, "ok");
  const h2 = harness([json({ status: "running" })]);
  await assert.rejects(h2.c.withReconnect("agt_1", async () => { throw new Error("my bug"); }, { connector: h2.connector, sleep }), /my bug/);
  assert.equal(h2.browsers.length, 1);
});

test("withReconnect stops with the typed error when the browser was stopped", async () => {
  for (const reason of ["stopped", "ttl_reached", "out_of_credits"]) {
    const h = harness([json({ status: "closed", stop_reason: reason })]);
    await assert.rejects(
      h.c.withReconnect("agt_1", async (b) => { b.drop(); return new Promise(() => {}); }, { connector: h.connector, sleep }),
      (e) => e instanceof BrowsaError && e.code === "AGENT_NOT_RUNNING" && e.body.stop_reason === reason && !/hromium/.test(e.message),
    );
    assert.equal(h.browsers.length, 1, "no second connection");
  }
});

test("withReconnect respects maxReconnects", async () => {
  const h = harness([json({ status: "running" })]);
  let calls = 0;
  await assert.rejects(
    h.c.withReconnect("agt_1", async (b) => { calls++; b.drop(); return new Promise(() => {}); }, { connector: h.connector, sleep, maxReconnects: 2 }),
    (e) => e.code === "RECONNECT_LIMIT",
  );
  assert.equal(calls, 3);
  assert.equal(h.browsers.length, 3);
});

const has = (n) => import(n).then(() => true, () => false);

test("connectPlaywright and connectPuppeteer say plainly when the package is missing", async (t) => {
  const { c } = client([json({ cdp_http: CDP })]);
  if (!(await has("playwright")) && !(await has("playwright-core"))) await assert.rejects(c.connectPlaywright("agt_1", { sleep }), /playwright is not installed.*npm install playwright/);
  if (!(await has("puppeteer")) && !(await has("puppeteer-core"))) await assert.rejects(c.connectPuppeteer("agt_1", { sleep }), /puppeteer is not installed.*npm install puppeteer/);
  else t.diagnostic("puppeteer found on this machine; missing-package check skipped");
});

test("withReconnect retries the connect itself after a drop (host unreachable for a moment), not the first connect", async () => {
  const h = harness([json({ status: "running" })]);
  let tries = 0;
  const connector = async (url, headers) => {
    tries++;
    if (tries === 2 || tries === 3) throw new Error("connect ECONNREFUSED");
    return h.connector(url, headers);
  };
  let calls = 0;
  const r = await h.c.withReconnect("agt_1", async (b) => { if (++calls === 1) { b.drop(); throw new Error("closed"); } return "ok"; }, { connector, sleep });
  assert.equal(r, "ok");
  assert.equal(tries, 4);
  const h2 = harness([json({ status: "running" })]);
  await assert.rejects(h2.c.withReconnect("agt_1", async () => 1, { connector: async () => { throw new Error("first connect fails"); }, sleep }), /first connect fails/);
});

test("withReconnect: a browser that is gone (404) counts as stopped", async () => {
  const h = harness([err(404, "NOT_FOUND", "no such browser")]);
  await assert.rejects(
    h.c.withReconnect("agt_1", async (b) => { b.drop(); return new Promise(() => {}); }, { connector: h.connector, sleep }),
    (e) => e.code === "AGENT_NOT_RUNNING" && e.body.stop_reason === "stopped",
  );
  assert.equal(h.browsers.length, 1);
});

test("withReconnect: after a drop, a browser that answers 409 AGENT_NOT_RUNNING is reported as gone, in plain words", async () => {
  const h = harness([json({ status: "running" })]);
  let n = 0;
  const connector = async (url, headers) => { if (++n === 2) throw new BrowsaError("x", { status: 409, code: "AGENT_NOT_RUNNING" }); return h.connector(url, headers); };
  await assert.rejects(
    h.c.withReconnect("agt_1", async (b) => { b.drop(); return new Promise(() => {}); }, { connector, sleep }),
    (e) => e.code === "AGENT_NOT_RUNNING" && /is gone \(closed or expired\)/.test(e.message),
  );
});

test("withReconnect: a host that stays unreachable after a drop gives BROWSER_UNREACHABLE, not the gone error", async () => {
  const h = harness([json({ status: "running" })]);
  let n = 0;
  const connector = async (url, headers) => { if (++n > 1) throw new Error("connect ECONNREFUSED"); return h.connector(url, headers); };
  await assert.rejects(
    h.c.withReconnect("agt_1", async (b) => { b.drop(); return new Promise(() => {}); }, { connector, sleep, attempts: 3 }),
    (e) => e.code === "BROWSER_UNREACHABLE" && /still running but could not be reached after 3 tries/.test(e.message),
  );
  assert.equal(n, 4);
});
