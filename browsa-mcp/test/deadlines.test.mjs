// Timeouts, retries, CREATE_TIMEOUT and --doctor. A fake fetch and the local mock API; no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fetchRetry, backoffMs, RETRIES } from "./dist/retry.js";
import { runDoctor } from "./dist/doctor.js";
import { startMockApi, startMcp } from "./helpers.mjs";

const run = promisify(execFile);
const KEY = "agt_live_secretvalue1234";
const timeout = () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });

async function withFetch(steps, fn) {
  const real = globalThis.fetch;
  const calls = [];
  let i = 0;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, key: init?.headers?.["Idempotency-Key"] });
    const s = steps[Math.min(i++, steps.length - 1)];
    if (s === "timeout") throw timeout();
    if (s === "reset") throw new TypeError("fetch failed");
    return s.clone();
  };
  try { return await fn(calls); } finally { globalThis.fetch = real; }
}
const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

test("retries are capped at 2 and backoff is capped at 8 s", () => {
  assert.ok(RETRIES <= 2);
  assert.equal(backoffMs(20, 500, () => 1), 8000);
});

test("a GET is repeated after a timeout and a reset, then gives up after 2 repeats", async () => {
  await withFetch(["timeout", "reset", json({ ok: 1 })], async (calls) => {
    const r = await fetchRetry("http://x/a", () => ({}), { idempotent: true });
    assert.equal(r.status, 200);
    assert.equal(calls.length, 3);
  });
  await withFetch(["timeout"], async (calls) => {
    await assert.rejects(fetchRetry("http://x/a", () => ({}), { idempotent: true }), (e) => e.name === "TimeoutError");
    assert.equal(calls.length, 3);
  });
});

test("a plain POST is not repeated after a timeout; a keyed create is, with the same key", async () => {
  await withFetch(["timeout", json({})], async (calls) => {
    await assert.rejects(fetchRetry("http://x/p", () => ({}), { idempotent: false }));
    assert.equal(calls.length, 1);
  });
  await withFetch(["timeout", "reset", json({ id: "a" }, 201)], async (calls) => {
    const r = await fetchRetry("http://x/p", () => ({ headers: { "Idempotency-Key": "k1" } }), { idempotent: false, keyed: true });
    assert.equal(r.status, 201);
    assert.deepEqual(calls.map((c) => c.key), ["k1", "k1", "k1"]);
  });
});

test("open: a create with no answer says the browser may exist and how to find it; the same key is sent each time", async () => {
  const api = await startMockApi({ "POST /v1/agents": () => new Promise((r) => setTimeout(() => r({ id: "agt_late" }), 2500)) });
  const mcp = await startMcp(api.url, { BROWSA_MCP_CREATE_TIMEOUT_MS: "1000" });
  try {
    await mcp.init();
    const r = await mcp.call("open", {});
    assert.equal(r.isError, true);
    assert.match(r.text, /CREATE_TIMEOUT/);
    assert.match(r.text, /may have been created/);
    assert.match(r.text, /list your browsers/);
    const posts = api.calls.filter((c) => c.method === "POST");
    assert.equal(posts.length, 3);
    assert.equal(new Set(posts.map((c) => c.headers["idempotency-key"])).size, 1);
    assert.ok(posts[0].headers["idempotency-key"]);
  } finally { mcp.kill(); api.close(); }
});

test("open: a repeat after a timeout gets the first browser's answer", async () => {
  let n = 0;
  const api = await startMockApi({ "POST /v1/agents": async () => { if (++n === 1) await new Promise((r) => setTimeout(r, 1500)); return [201, { id: "agt_ok", expires_at: "soon" }]; } });
  const mcp = await startMcp(api.url, { BROWSA_MCP_CREATE_TIMEOUT_MS: "1000" });
  try {
    await mcp.init();
    const r = await mcp.call("open", {});
    assert.equal(r.isError, false, r.text);
    assert.match(r.text, /browser agt_ok is open/);
  } finally { mcp.kill(); api.close(); }
});

// ---- doctor ----
const fakeApi = ({ limits = { credits: { balance: 9 }, browser_slots: { limit: 4, used: 1, available: 3 } }, status = 200 } = {}) => {
  const seen = [];
  return {
    seen,
    fetch: async (url, init = {}) => {
      const p = new URL(url).pathname;
      seen.push(`${init.method ?? "GET"} ${p}`);
      if (p === "/v1/health") return json({ ok: true });
      if (p === "/v1/limits") return status === 200 ? json(limits) : json({ code: "INVALID_API_KEY", error: "bad" }, status);
      if (p === "/v1/agents" && init.method === "POST") return json({ id: "agt_d1", cdp_http: "https://cdp.test/c/d1" }, 201);
      if (p === "/c/d1/json/version") return json({ webSocketDebuggerUrl: "wss://x" });
      if (p === "/v1/agents/agt_d1") return json({});
      return json({ code: "NOT_FOUND", error: "?" }, 404);
    },
  };
};

test("doctor: OK lines, key masked, no browser unless asked; --browser closes it by id", async () => {
  const a = fakeApi();
  const r = await runDoctor({ apiKey: KEY, baseUrl: "https://browsa.test", fetch: a.fetch });
  assert.equal(r.failed, false);
  const text = r.lines.join("\n");
  assert.match(text, /OK    API key: present, ends \.\.\.1234/);
  assert.ok(!text.includes(KEY) && !text.includes("secretvalue"));
  assert.ok(!a.seen.some((s) => s.startsWith("POST")));
  const b = fakeApi();
  const r2 = await runDoctor({ apiKey: KEY, baseUrl: "https://browsa.test", fetch: b.fetch, browser: true });
  assert.equal(r2.failed, false, r2.lines.join("\n"));
  assert.ok(b.seen.includes("DELETE /v1/agents/agt_d1"));
});

test("doctor: missing key, refused key, no credits and no slots FAIL with a fix", async () => {
  const none = await runDoctor({ apiKey: undefined, baseUrl: "https://browsa.test", fetch: fakeApi().fetch });
  assert.equal(none.failed, true);
  assert.match(none.lines[0], /^FAIL  API key: BROWSA_API_KEY is not set/);
  const bad = await runDoctor({ apiKey: KEY, baseUrl: "https://browsa.test", fetch: fakeApi({ status: 401 }).fetch });
  assert.match(bad.lines.join("\n"), /FAIL  key valid/);
  const broke = await runDoctor({ apiKey: KEY, baseUrl: "https://browsa.test", fetch: fakeApi({ limits: { credits: { balance: 0 }, browser_slots: { limit: 2, available: 0 } } }).fetch });
  assert.match(broke.lines.join("\n"), /FAIL  credits/);
  assert.match(broke.lines.join("\n"), /FAIL  browser slots: all 2 are in use/);
});

test("--doctor prints the lines and exits 1 on a FAIL, 0 otherwise; the key is never printed", async () => {
  const ok = await startMockApi({ "GET /v1/health": () => ({ ok: true }), "GET /v1/limits": () => ({ credits: { balance: 3 }, browser_slots: { limit: 2, used: 0, available: 2 } }) });
  const env = { ...process.env, BROWSA_API_KEY: KEY, BROWSA_BASE_URL: ok.url };
  const server = new URL("../dist/server.js", import.meta.url).pathname;
  const good = await run("node", [server, "--doctor"], { env });
  assert.match(good.stdout, /OK    credits: 3 left/);
  assert.ok(!good.stdout.includes(KEY) && !good.stderr.includes(KEY));
  ok.close();
  const poor = await startMockApi({ "GET /v1/health": () => ({ ok: true }), "GET /v1/limits": () => ({ credits: { balance: 0 }, browser_slots: { limit: 2, used: 0, available: 2 } }) });
  await assert.rejects(run("node", [server, "--doctor"], { env: { ...env, BROWSA_BASE_URL: poor.url } }),
    (e) => e.code === 1 && /FAIL  credits/.test(e.stdout) && !e.stdout.includes(KEY));
  poor.close();
});
