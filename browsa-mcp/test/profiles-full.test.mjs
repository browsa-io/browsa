// Profiles group, 0.12.0: clone_profile, bulk_profiles, and tags / favorite / location / restart / filters.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { startMockApi, startMcp } from "./helpers.mjs";

const wrap = (m) => {
  const call = m.call.bind(m);
  m.call = async (n, a) => {
    const r = await call(n, a);
    let body; try { body = JSON.parse(r.text); } catch { body = undefined; }
    return { ...r, body };
  };
  return m;
};

const routes = {
  "GET /v1/profiles": () => ({ agents: [{ id: "agt_p1", name: "s", status: "running", tags: ["shop"], favorite: true, exit_setting: { kind: "direct" } }], count: 1 }),
  "PATCH /v1/profiles/agt_p1": () => ({ id: "agt_p1", name: "s", status: "running", tags: ["a"], favorite: true, exit_setting: { kind: "network", network: "residential", country: "de", changed_at: "t" } }),
  "PATCH /v1/profiles/agt_busy": () => [409, { code: "SESSION_OPEN", error: "a browser is open" }],
  "POST /v1/profiles/agt_p1/clone": () => [201, { id: "agt_p3", name: "s (copy)", status: "running", tags: ["shop"], cdp_http: "https://cdp/c", cost_usd: "1.000" }],
  "POST /v1/profiles/agt_old/clone": () => [409, { code: "PROXY_NOT_COPYABLE", error: "send proxy or proxy_id" }],
  "POST /v1/profiles/bulk": (b) => ({ results: b.ids.map((id) => (id === "agt_x" ? { id, ok: false, error: { code: "NOT_FOUND", message: "no" } } : { id, ok: true })) }),
  "POST /v1/profiles/agt_p1/sessions": () => [200, { id: "agt_p1", status: "running", cdp_http: "https://cdp/y", cost_usd: "0.000" }],
};

describe("profiles group, full coverage", () => {
  let api, mcp;
  before(async () => {
    api = await startMockApi(routes);
    mcp = wrap(startMcp(api.url, { BROWSA_MCP_TOOLS: "profiles" }));
    await mcp.init();
  });
  after(() => { mcp?.kill(); api?.close(); });

  test("the group has these tools; clone and bulk are annotated and not in the default ten", async () => {
    const { result } = await mcp.rpc("tools/list", {});
    const names = result.tools.map((t) => t.name);
    assert.ok(names.includes("clone_profile") && names.includes("bulk_profiles"));
    const by = Object.fromEntries(result.tools.map((t) => [t.name, t.annotations]));
    assert.equal(by.bulk_profiles.destructiveHint, true);
    assert.equal(by.clone_profile.readOnlyHint, false);
    for (const t of result.tools) assert.ok(!/\d+[- ]credit/.test(JSON.stringify(t)), `fixed credit price in ${t.name}`);
    const open = result.tools.find((t) => t.name === "open_profile");
    assert.match(open.description, /Billed per minute/);
    assert.match(open.description, /already open/);
    assert.ok(!/started hour/.test(JSON.stringify(result.tools)));
  });

  test("list_profiles passes tag and favorite", async () => {
    const r = await mcp.call("list_profiles", { tag: "shop", favorite: false });
    assert.equal(r.body.profiles[0].favorite, true);
    assert.deepEqual(r.body.profiles[0].tags, ["shop"]);
    assert.deepEqual(api.calls.findLast((x) => x.path === "/v1/profiles").query, { tag: "shop", favorite: "false" });
  });

  test("update_profile: tags, favorite and the location shapes", async () => {
    const r = await mcp.call("update_profile", { profile_id: "agt_p1", tags: ["a"], favorite: true, location: { network: "residential", country: "de" } });
    assert.equal(r.body.exit_setting.country, "de");
    await mcp.call("update_profile", { profile_id: "agt_p1", location: { proxy_id: "px_1" } });
    await mcp.call("update_profile", { profile_id: "agt_p1", location: { none: true } });
    await mcp.call("update_profile", { profile_id: "agt_p1", location: { country: "fr" } });
    await mcp.call("update_profile", { profile_id: "agt_p1", tags: [] });
    const bodies = api.calls.filter((x) => x.method === "PATCH" && x.path === "/v1/profiles/agt_p1").map((x) => x.body);
    assert.deepEqual(bodies.slice(-5), [
      { tags: ["a"], favorite: true, proxy: { network: "residential", country: "de" } },
      { proxy_id: "px_1" }, { proxy: null }, { country: "fr" }, { tags: [] },
    ]);
    const bad = await mcp.call("update_profile", { profile_id: "agt_p1", location: {} });
    assert.equal(bad.isError, true);
  });

  test("a SESSION_OPEN conflict keeps its code", async () => {
    const r = await mcp.call("update_profile", { profile_id: "agt_busy", favorite: true });
    assert.equal(r.isError, true);
    assert.equal(r.body.code, "SESSION_OPEN");
    assert.equal(r.body.status, 409);
  });

  test("clone_profile: POST .../clone with the given fields; PROXY_NOT_COPYABLE keeps its code", async () => {
    const r = await mcp.call("clone_profile", { profile_id: "agt_p1", name: "two", tags: ["shop"] });
    assert.equal(r.isError, false);
    assert.equal(r.body.profile_id, "agt_p3");
    assert.equal(r.body.cdp_http, "https://cdp/c");
    assert.deepEqual(api.last("/v1/profiles/agt_p1/clone").body, { name: "two", tags: ["shop"] });
    await mcp.call("clone_profile", { profile_id: "agt_p1", proxy: null });
    assert.deepEqual(api.last("/v1/profiles/agt_p1/clone").body, { proxy: null });
    const e = await mcp.call("clone_profile", { profile_id: "agt_old" });
    assert.equal(e.body.code, "PROXY_NOT_COPYABLE");
    const miss = await mcp.call("clone_profile", {});
    assert.match(miss.body.error, /profile_id is required/);
  });

  test("bulk_profiles: one result per id; refuses a missing ids or action", async () => {
    const r = await mcp.call("bulk_profiles", { ids: ["agt_p1", "agt_x"], action: "tag", tags: ["k"] });
    assert.equal(r.isError, false);
    assert.deepEqual(r.body.results, [{ id: "agt_p1", ok: true }, { id: "agt_x", ok: false, error: { code: "NOT_FOUND", message: "no" } }]);
    assert.deepEqual(api.last("/v1/profiles/bulk").body, { ids: ["agt_p1", "agt_x"], action: "tag", tags: ["k"] });
    assert.equal((await mcp.call("bulk_profiles", { action: "close" })).isError, true);
    assert.equal((await mcp.call("bulk_profiles", { ids: ["a"] })).isError, true);
  });

  test("open_profile sends restart", async () => {
    await mcp.call("open_profile", { profile_id: "agt_p1", restart: true });
    assert.deepEqual(api.last("/v1/profiles/agt_p1/sessions").body, { restart: true });
  });
});
