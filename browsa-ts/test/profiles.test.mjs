// Saved profiles (/v1/profiles): paths, bodies and error mapping against a mocked fetch,
// and the `browsa profiles` CLI against a local mock server.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { Client, NotFoundError, APIError, AuthError } from "../dist/index.js";

const run = promisify(execFile);
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function recorder(answer) {
  const seen = [];
  const c = new Client({
    apiKey: "agt_live_test",
    fetch: async (url, init) => {
      const u = new URL(url);
      seen.push({ method: init.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body: init.body ? JSON.parse(init.body) : null, headers: init.headers });
      return answer(init.method, u.pathname);
    },
  });
  return { c, seen };
}

test("createProfile posts name, notes and the create options, with an Idempotency-Key", async () => {
  const { c, seen } = recorder(() => json({ id: "agt_p1", kind: "profile", name: "shopper", notes: "n", open_session: { id: "s1", started_at: "a", expires_at: "b" } }, 201));
  const p = await c.createProfile({ name: "shopper", notes: "n", country: "us", osType: "OS_TYPE_LINUX", proxyId: "px1", idempotencyKey: "k1" });
  assert.equal(p.kind, "profile");
  assert.equal(p.open_session.id, "s1");
  assert.equal(seen[0].method, "POST");
  assert.equal(seen[0].path, "/v1/profiles");
  assert.deepEqual(seen[0].body, { name: "shopper", notes: "n", country: "us", os_type: "OS_TYPE_LINUX", proxy_id: "px1" });
  assert.equal(seen[0].headers["Idempotency-Key"], "k1");
  await c.createProfile();
  assert.deepEqual(seen[1].body, {});
});

test("listProfiles returns the agents array; includeDeleted sets include_deleted", async () => {
  const { c, seen } = recorder(() => json({ agents: [{ id: "a", kind: "profile" }], count: 1 }));
  assert.deepEqual(await c.listProfiles(), [{ id: "a", kind: "profile" }]);
  await c.listProfiles({ includeDeleted: true, limit: 5 });
  assert.deepEqual(seen[0].query, {});
  assert.deepEqual(seen[1].query, { include_deleted: "true", limit: "5" });
  assert.equal(seen[1].path, "/v1/profiles");
});

test("getProfile, updateProfile and deleteProfile hit /v1/profiles/{id}", async () => {
  const { c, seen } = recorder((m) => (m === "DELETE" ? new Response(null, { status: 204 }) : json({ id: "agt_p1", name: "x", notes: "" })));
  await c.getProfile("agt_p1");
  await c.updateProfile("agt_p1", { name: "x" });
  await c.updateProfile("agt_p1", { notes: "" });
  await c.updateProfile("agt_p1", { name: "a", notes: "b" });
  await c.deleteProfile("agt_p1");
  assert.deepEqual(seen.map((s) => [s.method, s.path, s.body]), [
    ["GET", "/v1/profiles/agt_p1", null],
    ["PATCH", "/v1/profiles/agt_p1", { name: "x" }],
    ["PATCH", "/v1/profiles/agt_p1", { notes: "" }],
    ["PATCH", "/v1/profiles/agt_p1", { name: "a", notes: "b" }],
    ["DELETE", "/v1/profiles/agt_p1", null],
  ]);
});

test("openProfile sends startUrl as initial_url; closeProfile and profileRuns use /sessions", async () => {
  const { c, seen } = recorder((m) => {
    if (m === "DELETE") return json({ id: "agt_p1", status: "closed", closed_sessions: [] });
    if (m === "GET") return json({ sessions: [{ id: "s1", started_at: "t", closed_at: null, seconds: 4, cost_usd: "0.100", status: "running" }], total: 7 });
    return json({ id: "agt_p1", kind: "profile" }, 201);
  });
  await c.openProfile("agt_p1", { startUrl: "https://example.com/", ttl: "30m", country: "de", idempotencyKey: "k2" });
  await c.openProfile("agt_p1");
  const closed = await c.closeProfile("agt_p1");
  assert.deepEqual(closed.closed_sessions, []);
  const runs = await c.profileRuns("agt_p1", { limit: 3 });
  assert.equal(runs.total, 7);
  assert.equal(runs.sessions[0].cost_usd, "0.100");
  assert.deepEqual(seen[0].body, { initial_url: "https://example.com/", country: "de", ttl: "30m" });
  assert.equal(seen[0].headers["Idempotency-Key"], "k2");
  assert.deepEqual(seen[1].body, {});
  assert.deepEqual(seen.slice(0, 4).map((s) => [s.method, s.path]), [
    ["POST", "/v1/profiles/agt_p1/sessions"], ["POST", "/v1/profiles/agt_p1/sessions"],
    ["DELETE", "/v1/profiles/agt_p1/sessions"], ["GET", "/v1/profiles/agt_p1/sessions"],
  ]);
  assert.deepEqual(seen[3].query, { limit: "3" });
});

test("profileLive posts scope and ttl_seconds; NO_OPEN_SESSION is an APIError", async () => {
  const { c, seen } = recorder(() => json({ live_url: "https://browsa.io/live#c=x", scope: "control", agent_id: "agt_p1" }));
  const l = await c.profileLive("agt_p1", { scope: "control", ttlSeconds: 900 });
  assert.equal(l.live_url, "https://browsa.io/live#c=x");
  assert.deepEqual([seen[0].method, seen[0].path, seen[0].body], ["POST", "/v1/profiles/agt_p1/live", { scope: "control", ttl_seconds: 900 }]);
  const none = new Client({ apiKey: "agt_live_test", fetch: async () => json({ error: "no open session", code: "NO_OPEN_SESSION", request_id: "r1" }, 409) });
  await assert.rejects(() => none.profileLive("agt_p1"), (e) => e instanceof APIError && e.code === "NO_OPEN_SESSION" && e.status === 409);
});

test("errors map to the usual classes", async () => {
  const nf = new Client({ apiKey: "agt_live_test", fetch: async () => json({ error: "no such profile", code: "NOT_FOUND", request_id: "r2" }, 404) });
  await assert.rejects(() => nf.getProfile("agt_x"), (e) => e instanceof NotFoundError && e.requestId === "r2");
  await assert.rejects(() => nf.deleteProfile("agt_x"), NotFoundError);
  const bad = new Client({ apiKey: "agt_live_test", fetch: async () => json({ error: "name too long", code: "INVALID_REQUEST" }, 400) });
  await assert.rejects(() => bad.updateProfile("agt_p1", { name: "x".repeat(81) }), (e) => e.status === 400 && e.code === "INVALID_REQUEST");
  const un = new Client({ apiKey: "agt_live_test", fetch: async () => json({ error: "bad key", code: "UNAUTHORIZED" }, 401) });
  await assert.rejects(() => un.listProfiles(), AuthError);
});

test("the older names still work", async () => {
  const { c, seen } = recorder(() => json({ agents: [{ id: "b" }] }));
  assert.deepEqual(await c.listIdentities(), [{ id: "b" }]);
  assert.equal(seen[0].path, "/v1/agents");
});

// ── CLI ──
function withRecordingMock(answer, fn) {
  const calls = [];
  const srv = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; });
    req.on("end", () => {
      const path = new URL(req.url, "http://x").pathname;
      calls.push({ method: req.method, path, query: new URL(req.url, "http://x").search, body: raw ? JSON.parse(raw) : undefined });
      const body = answer(req.method, path);
      res.writeHead(body ? 200 : 404, { "content-type": "application/json" });
      res.end(JSON.stringify(body ?? { code: "NOT_FOUND", error: "no mock" }));
    });
  });
  return new Promise((r) => srv.listen(0, "127.0.0.1", r)).then(async () => {
    try { return await fn(`http://127.0.0.1:${srv.address().port}`, calls); } finally { srv.close(); }
  });
}
const cli = (base, ...args) => run("node", ["dist/cli.js", ...args, "--base", base], { env: { ...process.env, BROWSA_API_KEY: "agt_test_cli" } });

test("browsa profiles: list, create, open, close, rename, notes, delete, runs, live", async () => {
  await withRecordingMock((m, p) => {
    if (p === "/v1/profiles" && m === "GET") return { agents: [{ id: "agt_p1", name: "shopper", status: "running", open_session: { expires_at: "x" } }] };
    if (p === "/v1/profiles" && m === "POST") return { id: "agt_p2", cdp_url: "wss://c", live_url: "https://l" };
    if (p === "/v1/profiles/agt_p1/sessions" && m === "POST") return { id: "agt_p1", cdp_url: "wss://c2" };
    if (p === "/v1/profiles/agt_p1/sessions" && m === "DELETE") return { id: "agt_p1", status: "closed", closed_sessions: ["s1"] };
    if (p === "/v1/profiles/agt_p1/sessions" && m === "GET") return { sessions: [{ id: "s1", status: "closed", started_at: "t", seconds: 9, cost_usd: "0.100" }], total: 1 };
    if (p === "/v1/profiles/agt_p1" && m === "PATCH") return { id: "agt_p1", name: "n", status: "running" };
    if (p === "/v1/profiles/agt_p1" && m === "DELETE") return {};
    if (p === "/v1/profiles/agt_p1/live") return { live_url: "https://live/x" };
  }, async (base, calls) => {
    assert.equal((await cli(base, "profiles")).stdout.trim(), "agt_p1  shopper  running  open");
    assert.match((await cli(base, "profiles", "create", "--name", "w", "--notes", "t")).stdout, /^id: agt_p2\nconnect: wss:\/\/c\nlive: https:\/\/l/);
    assert.match((await cli(base, "profiles", "open", "agt_p1", "--url", "https://e.com")).stdout, /connect: wss:\/\/c2/);
    assert.equal((await cli(base, "profiles", "close", "agt_p1")).stdout.trim(), "closed agt_p1");
    await cli(base, "profiles", "rename", "agt_p1", "n");
    await cli(base, "profiles", "notes", "agt_p1", "");
    assert.equal((await cli(base, "profiles", "delete", "agt_p1")).stdout.trim(), "deleted agt_p1");
    assert.match((await cli(base, "profiles", "runs", "agt_p1")).stdout, /^s1  closed  t  9s  \$0\.100$/m);
    assert.match((await cli(base, "profiles", "live", "agt_p1", "--control")).stdout, /live: https:\/\/live\/x/);
    const by = (m, p) => calls.filter((c) => c.method === m && c.path === p);
    assert.deepEqual(by("POST", "/v1/profiles")[0].body, { name: "w", notes: "t" });
    assert.deepEqual(by("POST", "/v1/profiles/agt_p1/sessions")[0].body, { initial_url: "https://e.com" });
    assert.deepEqual(by("PATCH", "/v1/profiles/agt_p1").map((c) => c.body), [{ name: "n" }, { notes: "" }]);
    assert.deepEqual(by("POST", "/v1/profiles/agt_p1/live")[0].body, { scope: "control" });
  });
});

test("browsa profiles with a missing id exits 2; identities still works", async () => {
  await withRecordingMock((m, p) => (p === "/v1/agents" ? { agents: [{ id: "agt_i", mode: "persistent", status: "running", persona: "p" }] } : undefined), async (base) => {
    await assert.rejects(cli(base, "profiles", "open"), (e) => e.code === 2 && /usage: browsa profiles open <id>/.test(e.stderr));
    assert.equal((await cli(base, "identities")).stdout.trim(), "agt_i  p  running  trust=-");
  });
});
