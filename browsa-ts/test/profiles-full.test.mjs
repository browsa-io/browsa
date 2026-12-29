// Saved profiles, full coverage (0.11.0): tags, favorite, location, clone, bulk, restart,
// typed errors, and the two CLI fixes. Mocked HTTP only.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { Client, APIError, ProfileError, PROFILE_ERROR_CODES, VERSION } from "../dist/index.js";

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

test("version is 0.29.0", () => assert.equal(VERSION, "0.29.0"));

test("createProfile sends tags and favorite", async () => {
  const { c, seen } = recorder(() => json({ id: "agt_p1" }, 201));
  await c.createProfile({ name: "n", tags: ["shop", "us"], favorite: true });
  assert.deepEqual(seen[0].body, { name: "n", tags: ["shop", "us"], favorite: true });
});

test("updateProfile: tags, favorite and every location shape", async () => {
  const { c, seen } = recorder(() => json({ id: "agt_p1", exit_setting: { kind: "network", network: "residential", country: "de", changed_at: "t" } }));
  const p = await c.updateProfile("agt_p1", { tags: ["a"], favorite: false });
  assert.equal(p.exit_setting.kind, "network");
  await c.updateProfile("agt_p1", { tags: [] });
  await c.updateProfile("agt_p1", { proxy: { network: "residential", country: "de" } });
  await c.updateProfile("agt_p1", { proxyId: "px_1" });
  await c.updateProfile("agt_p1", { proxy: null });
  await c.updateProfile("agt_p1", { country: "fr" });
  assert.deepEqual(seen.map((s) => s.body), [
    { tags: ["a"], favorite: false }, { tags: [] },
    { proxy: { network: "residential", country: "de" } }, { proxy_id: "px_1" }, { proxy: null }, { country: "fr" },
  ]);
  assert.ok(seen.every((s) => s.method === "PATCH" && s.path === "/v1/profiles/agt_p1"));
});

test("listProfiles filters: tag, favorite, includeDeleted, limit", async () => {
  const { c, seen } = recorder(() => json({ agents: [] }));
  await c.listProfiles({ tag: "shop", favorite: true, includeDeleted: true, limit: 10 });
  await c.listProfiles({ favorite: false });
  assert.deepEqual(seen[0].query, { tag: "shop", favorite: "true", include_deleted: "true", limit: "10" });
  assert.deepEqual(seen[1].query, { favorite: "false" });
});

test("profileTags returns the tags array", async () => {
  const { c, seen } = recorder(() => json({ tags: [{ tag: "shop", count: 3 }] }));
  assert.deepEqual(await c.profileTags(), [{ tag: "shop", count: 3 }]);
  assert.deepEqual([seen[0].method, seen[0].path], ["GET", "/v1/profiles/tags"]);
});

test("bulkProfiles posts ids, action and tags and returns one result per id", async () => {
  const results = [{ id: "a", ok: true }, { id: "b", ok: false, error: { code: "NOT_FOUND", message: "x" } }];
  const { c, seen } = recorder(() => json({ results }));
  assert.deepEqual(await c.bulkProfiles(["a", "b"], "tag", { tags: ["x"] }), results);
  await c.bulkProfiles(["a"], "close");
  assert.deepEqual([seen[0].method, seen[0].path, seen[0].body], ["POST", "/v1/profiles/bulk", { ids: ["a", "b"], action: "tag", tags: ["x"] }]);
  assert.deepEqual(seen[1].body, { ids: ["a"], action: "close" });
});

test("cloneProfile: name, tags, proxy, proxyId, Idempotency-Key", async () => {
  const { c, seen } = recorder(() => json({ id: "agt_p9" }, 201));
  await c.cloneProfile("agt_p1");
  await c.cloneProfile("agt_p1", { name: "Copy", tags: ["t"], proxy: null, idempotencyKey: "k" });
  await c.cloneProfile("agt_p1", { proxyId: "px_2" });
  assert.deepEqual([seen[0].method, seen[0].path, seen[0].body], ["POST", "/v1/profiles/agt_p1/clone", {}]);
  assert.deepEqual(seen[1].body, { name: "Copy", tags: ["t"], proxy: null });
  assert.equal(seen[1].headers["Idempotency-Key"], "k");
  assert.deepEqual(seen[2].body, { proxy_id: "px_2" });
});

test("openProfile restart", async () => {
  const { c, seen } = recorder(() => json({ id: "agt_p1", cost_usd: "0.000" }));
  await c.openProfile("agt_p1");
  await c.openProfile("agt_p1", { restart: true });
  assert.deepEqual(seen[0].body, {});
  assert.deepEqual(seen[1].body, { restart: true });
});

test("profile conflicts are ProfileError (and APIError) with the code", async () => {
  assert.deepEqual([...PROFILE_ERROR_CODES], ["SESSION_OPEN", "EXIT_CHANGING", "PROXY_NOT_COPYABLE", "NOT_A_SAVED_PROFILE", "NO_OPEN_SESSION", "SETTING_FIXED", "EXTENSION_NOT_FOUND", "EXTENSION_LIMIT", "PROFILE_IN_USE", "PROFILE_TRASHED", "PROFILE_NOT_TRASHED", "TRASH_EXPIRED", "TOO_MANY_PROFILES", "PROXY_REQUIRED", "NOT_WINDOWS", "NOT_CHROME_FAMILY", "ALREADY_CURRENT", "INVALID_FINGERPRINT_SEED", "FINGERPRINT_SEED_UNSUPPORTED", "FINGERPRINT_SEED_CONFLICT", "ROBOT_NO_PROFILE"]);
  for (const code of PROFILE_ERROR_CODES) {
    const c = new Client({ apiKey: "agt_live_test", fetch: async () => json({ code, error: "m", request_id: "r" }, 409) });
    await assert.rejects(() => c.updateProfile("agt_p1", { proxy: null }), (e) => e instanceof ProfileError && e instanceof APIError && e.code === code && e.status === 409);
  }
  const nf = new Client({ apiKey: "agt_live_test", fetch: async () => json({ code: "NOT_A_SAVED_PROFILE", error: "m" }, 404) });
  await assert.rejects(() => nf.getProfile("agt_b"), ProfileError);
});

// ── CLI ──
function withRecordingMock(answer, fn) {
  const calls = [];
  const srv = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; });
    req.on("end", () => {
      const u = new URL(req.url, "http://x");
      calls.push({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body: raw ? JSON.parse(raw) : undefined });
      const body = answer(req.method, u.pathname);
      res.writeHead(body ? 200 : 404, { "content-type": "application/json" });
      res.end(JSON.stringify(body ?? { code: "NOT_FOUND", error: "no mock" }));
    });
  });
  return new Promise((r) => srv.listen(0, "127.0.0.1", r)).then(async () => {
    try { return await fn(`http://127.0.0.1:${srv.address().port}`, calls); } finally { srv.close(); }
  });
}
const cli = (base, ...args) => run("node", ["dist/cli.js", ...args, "--base", base], { env: { ...process.env, BROWSA_API_KEY: "agt_test_cli" } });

test("help works without BROWSA_API_KEY, for every --help", async () => {
  const env = { ...process.env }; delete env.BROWSA_API_KEY;
  for (const args of [["--help"], ["profiles", "--help"], ["profiles", "clone", "--help"], ["run", "-h"]]) {
    const { stdout } = await run("node", ["dist/cli.js", ...args], { env });
    assert.match(stdout, /browsa profiles bulk <action> <id\.\.\.>/);
  }
});

test("profiles open prints cdp_http as the connect address and keeps cdp_url in --json", async () => {
  await withRecordingMock((m, p) => (p === "/v1/profiles/agt_p1/sessions" ? { id: "agt_p1", cdp_http: "https://cdp/http", cdp_url: "wss://cdp/page", live_url: "https://l" } : undefined), async (base, calls) => {
    const { stdout } = await cli(base, "profiles", "open", "agt_p1", "--restart");
    assert.match(stdout, /connect: https:\/\/cdp\/http/);
    assert.doesNotMatch(stdout, /wss:/);
    const j = JSON.parse((await cli(base, "profiles", "open", "agt_p1", "--json")).stdout);
    assert.equal(j.cdp_url, "wss://cdp/page");
    assert.deepEqual(calls[0].body, { restart: true });
  });
});

test("browsa profiles: tags, tag, untag, favorite, unfavorite, clone, location, bulk, list filters", async () => {
  await withRecordingMock((m, p) => {
    if (p === "/v1/profiles/tags") return { tags: [{ tag: "shop", count: 2 }] };
    if (p === "/v1/profiles/bulk") return { results: [{ id: "agt_p1", ok: true }, { id: "agt_p2", ok: false, error: { code: "NOT_FOUND", message: "gone" } }] };
    if (p === "/v1/profiles/agt_p1/clone") return { id: "agt_p3", cdp_http: "https://h", cdp_url: "wss://u" };
    if (p === "/v1/profiles/agt_p1" && m === "PATCH") return { id: "agt_p1", name: "n", status: "running", exit_setting: { kind: "network", network: "residential", country: "de" } };
    if (p === "/v1/profiles") return { agents: [] };
  }, async (base, calls) => {
    assert.equal((await cli(base, "profiles", "tags")).stdout.trim(), "shop  2");
    assert.match((await cli(base, "profiles", "tag", "agt_p1", "a", "b")).stdout, /tagged agt_p1: a, b/);
    assert.match((await cli(base, "profiles", "untag", "agt_p1", "a")).stdout, /untagged agt_p1: a/);
    await cli(base, "profiles", "favorite", "agt_p1");
    await cli(base, "profiles", "unfavorite", "agt_p1");
    const cl = (await cli(base, "profiles", "clone", "agt_p1", "--name", "Two", "--tag", "x,y", "--none")).stdout;
    assert.match(cl, /^id: agt_p3\nconnect: https:\/\/h/);
    const loc = (await cli(base, "profiles", "location", "agt_p1", "--network", "residential", "--country", "de")).stdout;
    assert.match(loc, /location: network residential de/);
    await cli(base, "profiles", "location", "agt_p1", "--proxy-id", "px_1");
    await cli(base, "profiles", "location", "agt_p1", "--none");
    await assert.rejects(cli(base, "profiles", "location", "agt_p1", "--network", "residential"), (e) => e.code === 2);
    await assert.rejects(cli(base, "profiles", "location", "agt_p1"), (e) => e.code === 2);
    await assert.rejects(cli(base, "profiles", "bulk", "tag", "agt_p1", "agt_p2", "--tag", "k,l"), (e) => e.code === 1 && /agt_p1  ok/.test(e.stdout) && /agt_p2  NOT_FOUND: gone/.test(e.stdout));
    await cli(base, "profiles", "list", "--tag", "shop", "--favorite", "--limit", "5");
    await cli(base, "profiles", "list", "--favorite", "false");
    const bodies = (m, p) => calls.filter((c) => c.method === m && c.path === p).map((c) => c.body);
    assert.deepEqual(bodies("POST", "/v1/profiles/bulk"), [
      { ids: ["agt_p1"], action: "tag", tags: ["a", "b"] },
      { ids: ["agt_p1"], action: "untag", tags: ["a"] },
      { ids: ["agt_p1", "agt_p2"], action: "tag", tags: ["k", "l"] },
    ]);
    assert.deepEqual(bodies("PATCH", "/v1/profiles/agt_p1"), [
      { favorite: true }, { favorite: false },
      { proxy: { network: "residential", country: "de" } }, { proxy_id: "px_1" }, { proxy: null },
    ]);
    assert.deepEqual(bodies("POST", "/v1/profiles/agt_p1/clone"), [{ name: "Two", tags: ["x", "y"], proxy: null }]);
    const lists = calls.filter((c) => c.path === "/v1/profiles" && c.method === "GET").map((c) => c.query);
    assert.deepEqual(lists, [{ tag: "shop", favorite: "true", limit: "5" }, { favorite: "false" }]);
  });
});
