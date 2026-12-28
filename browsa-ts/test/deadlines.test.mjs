// Deadlines, retries, CREATE_TIMEOUT, doctor. Fake fetch, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client, BrowsaError, TimeoutError, backoffMs, retryAfterMs } from "../dist/index.js";

const json = (body, status = 200, h = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...h } });
const abort = () => Object.assign(new Error("aborted"), { name: "AbortError" });
const KEY = "agt_live_secretvalue1234";

// steps: Response | "timeout" | "reset" | function(init)
function make(steps, extra = {}) {
  const seen = [];
  const waits = [];
  let i = 0;
  const c = new Client({
    apiKey: KEY, sleep: async (ms) => { waits.push(ms); },
    fetch: async (url, init) => {
      seen.push({ method: init.method, path: new URL(url).pathname, key: init.headers["Idempotency-Key"] });
      const s = steps[Math.min(i++, steps.length - 1)];
      if (s === "timeout") throw abort();
      if (s === "reset") throw new Error("read ECONNRESET");
      return (typeof s === "function" ? s(init) : s).clone();
    },
    ...extra,
  });
  return { c, seen, waits };
}

test("GET is retried after a timeout and a connection reset, at most 2 times", async () => {
  const a = make(["timeout", "reset", json({ balance: 5 })]);
  assert.equal((await a.c.credits()).balance, 5);
  assert.equal(a.seen.length, 3);
  const b = make(["timeout"]);
  await assert.rejects(b.c.credits(), (e) => e instanceof TimeoutError && e.code === "TIMEOUT");
  assert.equal(b.seen.length, 3, "first try plus 2 retries, no more");
});

test("GET retries a gateway 502 but not the API's own error, and DELETE retries too", async () => {
  const a = make([new Response("bad gateway", { status: 502 }), json({ balance: 1 })]);
  await a.c.credits();
  assert.equal(a.seen.length, 2);
  const b = make([json({ code: "NOT_FOUND", error: "no" }, 404)]);
  await assert.rejects(b.c.getAgent("agt_1"), BrowsaError);
  assert.equal(b.seen.length, 1);
  const d = make(["reset", json({})]);
  await d.c.destroyAgent("agt_1");
  assert.equal(d.seen.length, 2);
});

test("retries: 0 turns retries off", async () => {
  const a = make(["timeout"], { retries: 0 });
  await assert.rejects(a.c.credits(), TimeoutError);
  assert.equal(a.seen.length, 1);
});

test("a POST without an Idempotency-Key is never repeated", async () => {
  const a = make(["timeout", json({})]);
  await assert.rejects(a.c.stopSession("s1"));
  assert.equal(a.seen.length, 1);
});

test("createAgent sends one key and repeats a timed-out create with the same key", async () => {
  const a = make(["timeout", json({ id: "agt_9" }, 201)]);
  const r = await a.c.createAgent({});
  assert.equal(r.id, "agt_9");
  assert.equal(a.seen.length, 2);
  assert.ok(a.seen[0].key);
  assert.equal(a.seen[0].key, a.seen[1].key);
  assert.equal(a.seen[0].path, "/v1/agents");
});

test("createAgent honours the caller's key, and waits out an IDEMPOTENCY_CONFLICT", async () => {
  const a = make([json({ code: "IDEMPOTENCY_CONFLICT", error: "in progress" }, 409), json({ id: "agt_2" }, 201)]);
  await a.c.createAgent({ idempotencyKey: "mine" });
  assert.deepEqual(a.seen.map((s) => s.key), ["mine", "mine"]);
  assert.ok(a.waits[0] >= 2000);
});

test("CREATE_TIMEOUT: still no answer after the retries says the browser may exist and how to find it", async () => {
  const a = make(["timeout"]);
  await assert.rejects(a.c.createAgent({ persona: "shopper", timeoutMs: 1234 }), (e) => {
    assert.ok(e instanceof TimeoutError && e instanceof BrowsaError);
    assert.equal(e.code, "CREATE_TIMEOUT");
    assert.match(e.message, /may have been created/);
    assert.match(e.message, /list your browsers/);
    assert.match(e.message, /persona "shopper"/);
    assert.match(e.message, /1234ms/);
    return true;
  });
  assert.equal(a.seen.length, 3);
  assert.equal(new Set(a.seen.map((s) => s.key)).size, 1);
});

test("createTimeoutMs on the client sets the create deadline", async () => {
  const a = make(["timeout"], { createTimeoutMs: 777, retries: 0 });
  await assert.rejects(a.c.createAgent({}), /777ms/);
});

test("a create that never reached the server is a network error, not CREATE_TIMEOUT", async () => {
  const a = make([() => { throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("unable to verify the first certificate"), { code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" }) }); }]);
  await assert.rejects(a.c.createAgent({}), (e) => {
    assert.ok(!(e instanceof TimeoutError));
    assert.equal(e.code, "NETWORK_ERROR");
    assert.match(e.message, /unable to verify/);
    assert.doesNotMatch(e.message, /may have been created/);
    return true;
  });
  assert.equal(a.seen.length, 1);
});

test("an API error on create is raised at once, not retried", async () => {
  const a = make([json({ code: "INSUFFICIENT_CREDITS", error: "no credits" }, 402)]);
  await assert.rejects(a.c.createAgent({}), (e) => e.status === 402);
  assert.equal(a.seen.length, 1);
});

test("backoff is jittered and capped at 8 s; Retry-After is read", () => {
  assert.equal(backoffMs(0, 500, () => 1), 500);
  assert.equal(backoffMs(10, 500, () => 1), 8000);
  assert.equal(backoffMs(3, 500, () => 0), 0);
  assert.equal(retryAfterMs("2"), 2000);
  assert.equal(retryAfterMs(null), null);
});

test("429 with Retry-After is waited out for a GET", async () => {
  const a = make([json({ code: "RATE_LIMITED", error: "slow" }, 429, { "retry-after": "3" }), json({ balance: 2 })]);
  await a.c.credits();
  assert.deepEqual(a.waits, [3000]);
});

