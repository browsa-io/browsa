// The `profiles` group: tools list, annotations, paths, bodies and error mapping against a mock API.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startMockApi, startMcp } from "./helpers.mjs";

// Like mcp.call, with the answer's JSON as `body`.
const wrap = (m) => {
  const call = m.call.bind(m);
  m.call = async (n, a) => {
    const r = await call(n, a);
    let body; try { body = JSON.parse(r.text); } catch { body = undefined; }
    return { ...r, body };
  };
  return m;
};

const NEW = ["list_profiles", "create_profile", "open_profile", "close_profile", "update_profile", "delete_profile", "profile_runs", "clone_profile", "bulk_profiles"];

const routes = {
  "GET /v1/profiles": () => ({ agents: [{ id: "agt_p1", name: "shopper", notes: "n", status: "running", open_session: null, created_at: "t", mode: "persistent" }], count: 1 }),
  "POST /v1/profiles": () => [201, { id: "agt_p2", name: "w", status: "running", cdp_http: "https://cdp/x", cdp_url: "wss://cdp/x", live_url: "https://live/x", expires_at: "e", cost_credits: 10, cost_usd: "1.000",
    open_session: { id: "s1", started_at: "a", expires_at: "e" } }],
  "POST /v1/profiles/agt_p1/sessions": () => [201, { id: "agt_p1", name: "shopper", status: "running", cdp_http: "https://cdp/y", live_url: "https://live/y" }],
  "DELETE /v1/profiles/agt_p1/sessions": () => ({ id: "agt_p1", status: "closed", closed_sessions: ["s1"] }),
  "DELETE /v1/profiles/agt_empty/sessions": () => ({ id: "agt_empty", status: "closed", closed_sessions: [] }),
  "PATCH /v1/profiles/agt_p1": (b) => ({ id: "agt_p1", name: b.name ?? "shopper", notes: b.notes ?? "", status: "running" }),
  "DELETE /v1/profiles/agt_p1": () => [204, {}],
  "GET /v1/profiles/agt_p1/sessions": () => ({ sessions: [{ id: "s1", started_at: "t", closed_at: null, seconds: 5, cost_usd: "0.100", status: "running" }], total: 3 }),
  "GET /v1/agents": () => ({ agents: [{ id: "agt_b", mode: "burner" }, { id: "agt_i", mode: "persistent" }] }),
  "DELETE /v1/profiles/agt_t1": () => ({ id: "agt_t1", state: "trashed", trashed_at: "t0", purge_after: "t30" }),
  "POST /v1/profiles/agt_t1/restore": () => ({ restored: true, renewal_usd: "0.000", storage_usd: "0.000", profile: { id: "agt_t1", name: "old", state: "closed", status: "running" } }),
  "POST /v1/profiles/agt_p1/restore": () => [409, { code: "PROFILE_NOT_TRASHED", error: "not in the trash" }],
  "GET /v1/agents/agt_p1/network": () => ({ entries: [{ method: "GET", url: "https://example.com/?token=***", status: 200 }], next_cursor: "g.1", has_more: false, dropped: 0, cursor_reset: false, recording: true, capacity: 500 }),
  "POST /v1/profiles/bulk-create": (b) => [201, { requested: b.count, created: b.count, failed: 0, not_started: 0, complete: true, charged_usd: "2.000", results: [] }],
  "POST /v1/profiles/bulk": (b) => (b.action === "open"
    ? { opened: 1, already_open: 0, failed: 0, results: [{ id: "agt_p1", ok: true, opened: true, browser: { id: "agt_p1", name: "shopper", cdp_http: "https://cdp/y" } }] }
    : { results: b.ids.map((id) => ({ id, ok: true })) }),
  "GET /v1/profiles/agt_p1/export": () => ({ format: "browsa.profile", version: 1, name: "shopper", cookies: [{ name: "sid", value: "SECRETVALUE", domain: ".example.com" }] }),
  "POST /v1/profiles/import": (b) => [201, { id: "agt_p3", name: b.name ?? b.document.name, status: "running", cdp_http: "https://cdp/z", import: { dropped_extensions: [], cookies: { imported: 1, skipped: [] } } }],
  "POST /v1/proxies/px1/rotate": () => ({ id: "px1", rotated: true, status: 200, elapsed_ms: 4, check: null }),
  "POST /v1/proxies/px0/rotate": () => [409, { code: "NO_ROTATE_URL", error: "this proxy has no rotation link" }],
  "GET /v1/workspace/settings": () => ({ require_proxy: false }),
  "POST /v1/workspace/settings": (b) => ({ require_proxy: b.require_proxy }),
};

describe("profiles group", () => {
  let api, mcp;
  before(async () => {
    api = await startMockApi(routes);
    mcp = wrap(startMcp(api.url, { BROWSA_MCP_TOOLS: "profiles" }));
    await mcp.init();
  });
  after(() => { mcp?.kill(); api?.close(); });

  test("the group lists the seven tools, annotated; they are not in the default ten", async () => {
    const { result } = await mcp.rpc("tools/list", {});
    const names = result.tools.filter((t) => NEW.includes(t.name)).map((t) => t.name);
    assert.deepEqual(names, NEW);
    const by = Object.fromEntries(result.tools.map((t) => [t.name, t.annotations]));
    assert.equal(by.list_profiles.readOnlyHint, true);
    assert.equal(by.profile_runs.readOnlyHint, true);
    assert.equal(by.delete_profile.destructiveHint, true);
    assert.equal(by.close_profile.destructiveHint, true);
    assert.equal(by.create_profile.readOnlyHint, false);
    for (const t of result.tools) assert.ok(!/—/.test(JSON.stringify(t)), `em dash in ${t.name}`);
    const def = await wrap(startMcp(api.url)).init();
    try {
      const d = (await def.tools()).map((t) => t.name);
      assert.equal(d.length, 10);
      assert.ok(!NEW.some((n) => d.includes(n)));
      const r = await def.call("list_profiles");
      assert.equal(r.isError, true);
      assert.match(r.text, /BROWSA_MCP_TOOLS=profiles/);
    } finally { def.kill(); }
  });

  test("list_profiles: GET /v1/profiles with include_deleted and limit", async () => {
    const r = await mcp.call("list_profiles", { include_deleted: true, limit: 5 });
    assert.equal(r.isError, false);
    assert.deepEqual(r.body.profiles.map((p) => [p.profile_id, p.name, p.open_session]), [["agt_p1", "shopper", null]]);
    const c = api.calls.findLast((x) => x.path === "/v1/profiles" && x.method === "GET");
    assert.deepEqual(c.query, { limit: "5", include_deleted: "true" });
    assert.equal(c.headers["x-api-key"], "agt_test_x");
  });

  test("create_profile: POST /v1/profiles with only the given fields; answers with the connection", async () => {
    const r = await mcp.call("create_profile", { name: "w", notes: "t", country: "us", os_type: "linux" });
    assert.equal(r.isError, false);
    assert.equal(r.body.profile_id, "agt_p2");
    assert.equal(r.body.cdp_http, "https://cdp/x");
    assert.equal(r.body.cost_usd, "1.000");
    assert.deepEqual(api.last("/v1/profiles").body, { name: "w", notes: "t", country: "us", os_type: "linux" });
  });

  test("open_profile sends start_url as initial_url; close_profile says when nothing was open", async () => {
    const o = await mcp.call("open_profile", { profile_id: "agt_p1", start_url: "https://example.com/", ttl: "30m" });
    assert.equal(o.body.live_url, "https://live/y");
    assert.deepEqual(api.calls.findLast((x) => x.method === "POST" && x.path === "/v1/profiles/agt_p1/sessions").body, { initial_url: "https://example.com/", ttl: "30m" });
    const c = await mcp.call("close_profile", { profile_id: "agt_p1" });
    assert.deepEqual(c.body, { closed: "agt_p1", closed_sessions: ["s1"] });
    const e = await mcp.call("close_profile", { profile_id: "agt_empty" });
    assert.equal(e.isError, false);
    assert.equal(e.body.note, "nothing was open");
  });

  test("update_profile: PATCH with name and/or notes, empty string allowed; nothing to change is an error", async () => {
    await mcp.call("update_profile", { profile_id: "agt_p1", name: "x" });
    await mcp.call("update_profile", { profile_id: "agt_p1", notes: "" });
    const patches = api.calls.filter((x) => x.method === "PATCH").map((x) => x.body);
    assert.deepEqual(patches.slice(-2), [{ name: "x" }, { notes: "" }]);
    const none = await mcp.call("update_profile", { profile_id: "agt_p1" });
    assert.equal(none.isError, true);
    assert.match(none.body.error, /name, notes, tags, favorite or location/);
  });

  test("delete_profile and profile_runs", async () => {
    const runs = await mcp.call("profile_runs", { profile_id: "agt_p1", limit: 3 });
    assert.equal(runs.body.total, 3);
    assert.equal(runs.body.sessions[0].cost_usd, "0.100");
    assert.deepEqual(api.calls.findLast((x) => x.path === "/v1/profiles/agt_p1/sessions" && x.method === "GET").query, { limit: "3" });
    const d = await mcp.call("delete_profile", { profile_id: "agt_p1" });
    assert.deepEqual(d.body, { deleted: "agt_p1" });
    assert.ok(api.calls.some((x) => x.method === "DELETE" && x.path === "/v1/profiles/agt_p1"));
  });

  test("trash: delete_profile reports the trash, list_trashed_profiles and restore_profile; network_log", async () => {
    const d = await mcp.call("delete_profile", { profile_id: "agt_t1" });
    assert.equal(d.body.trashed, "agt_t1");
    assert.equal(d.body.purge_after, "t30");
    await mcp.call("delete_profile", { profile_id: "agt_p1", permanent: true });
    assert.deepEqual(api.calls.findLast((x) => x.method === "DELETE" && x.path === "/v1/profiles/agt_p1").query, { permanent: "true" });
    const l = await mcp.call("list_trashed_profiles", { limit: 5 });
    assert.equal(l.body.profiles[0].profile_id, "agt_p1");
    assert.deepEqual(api.calls.findLast((x) => x.method === "GET" && x.path === "/v1/profiles").query, { state: "trashed", limit: "5" });
    const r = await mcp.call("restore_profile", { profile_id: "agt_t1" });
    assert.equal(r.body.restored, true);
    assert.equal(r.body.profile.profile_id, "agt_t1");
    const no = await mcp.call("restore_profile", { profile_id: "agt_p1" });
    assert.equal(no.isError, true);
    assert.equal(no.body.code, "PROFILE_NOT_TRASHED");
    const n = await mcp.call("network_log", { browser_id: "agt_p1", since: "g.0", limit: 2 });
    assert.equal(n.body.entries[0].url, "https://example.com/?token=***");
    assert.equal(n.body.next_cursor, "g.1");
    assert.deepEqual(api.calls.findLast((x) => x.path === "/v1/agents/agt_p1/network").query, { since: "g.0", limit: "2" });
    assert.equal((await mcp.call("network_log", {})).isError, true);
  });

  test("bulk create, bulk open, status label, export and import by file, rotate, workspace settings", async () => {
    const bc = await mcp.call("bulk_create_profiles", { count: 2, from_profile_id: "agt_p1", proxy_ids: ["a", "b"], name_pattern: "shop-{n}", idempotency_key: "k1" });
    assert.equal(bc.body.complete, true);
    const bcCall = api.last("/v1/profiles/bulk-create");
    assert.deepEqual(bcCall.body, { count: 2, from_profile_id: "agt_p1", proxy_ids: ["a", "b"], name_pattern: "shop-{n}" });
    assert.equal(bcCall.headers["idempotency-key"], "k1");

    const bo = await mcp.call("bulk_open_profiles", { ids: ["agt_p1"], max_browsers: 1 });
    assert.equal(bo.body.opened, 1);
    assert.equal(bo.body.results[0].browser.profile_id, "agt_p1");
    assert.deepEqual(api.last("/v1/profiles/bulk").body, { ids: ["agt_p1"], action: "open", max_browsers: 1 });
    assert.ok(api.last("/v1/profiles/bulk").headers["idempotency-key"], "a random key when none is passed");
    assert.equal((await mcp.call("bulk_open_profiles", { ids: ["agt_p1"] })).isError, true);

    const st = await mcp.call("set_profile_status", { ids: ["agt_p1"], status_label: null });
    assert.deepEqual(st.body.results, [{ id: "agt_p1", ok: true }]);
    assert.deepEqual(api.last("/v1/profiles/bulk").body, { ids: ["agt_p1"], action: "set_status", status_label: null });

    const dir = await mkdtemp(join(tmpdir(), "browsa-mcp-"));
    const path = join(dir, "p.json");
    const ex = await mcp.call("export_profile", { profile_id: "agt_p1", path });
    assert.equal(ex.body.saved_to, path);
    assert.equal(ex.body.cookies, 1);
    assert.ok(!ex.text.includes("SECRETVALUE"), "cookie values stay out of the answer");
    assert.equal(JSON.parse(await readFile(path, "utf8")).cookies[0].value, "SECRETVALUE");
    assert.equal((await stat(path)).mode & 0o077, 0, "the file is owner-only");
    assert.match((await mcp.call("export_profile", { profile_id: "agt_p1", path })).body.error, /already exists/);
    await mcp.call("export_profile", { profile_id: "agt_p1", path: join(dir, "q.json"), cookies: false });
    assert.deepEqual(api.last("/v1/profiles/agt_p1/export").query, { cookies: "skip" });

    const im = await mcp.call("import_profile", { path, name: "copy", proxy: null });
    assert.equal(im.body.profile_id, "agt_p3");
    assert.equal(im.body.import.cookies.imported, 1);
    const imBody = api.last("/v1/profiles/import").body;
    assert.equal(imBody.name, "copy");
    assert.equal(imBody.proxy, null);
    assert.equal(imBody.document.format, "browsa.profile");
    assert.equal((await mcp.call("import_profile", { path: join(dir, "nope.json") })).isError, true);
    await rm(dir, { recursive: true });

    assert.equal((await mcp.call("rotate_proxy", { proxy_id: "px1" })).body.rotated, true);
    const no = await mcp.call("rotate_proxy", { proxy_id: "px0" });
    assert.equal(no.isError, true);
    assert.equal(no.body.code, "NO_ROTATE_URL");

    assert.deepEqual((await mcp.call("workspace_settings", {})).body, { require_proxy: false });
    assert.deepEqual((await mcp.call("workspace_settings", { require_proxy: true })).body, { require_proxy: true });
    assert.deepEqual(api.last("/v1/workspace/settings").body, { require_proxy: true });
  });

  test("an API error keeps its code, status and message; a missing profile_id is refused", async () => {
    const nf = await mcp.call("open_profile", { profile_id: "agt_nope" });
    assert.equal(nf.isError, true);
    assert.equal(nf.body.status, 404);
    assert.equal(nf.body.code, "NOT_FOUND");
    const miss = await mcp.call("close_profile", {});
    assert.equal(miss.isError, true);
    assert.match(miss.body.error, /profile_id is required/);
  });

  test("list_identities stays: persistent browsers only", async () => {
    const both = await wrap(startMcp(api.url, { BROWSA_MCP_TOOLS: "profiles,admin" })).init();
    try {
      const r = await both.call("list_identities");
      assert.deepEqual(r.body.map((a) => a.id), ["agt_i"]);
      const t = (await both.tools()).find((x) => x.name === "list_identities");
      assert.match(t.description, /Older name of list_profiles/);
    } finally { both.kill(); }
  });
});
