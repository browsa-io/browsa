// Profile tools added after 0.20: get, tags, bulk update, live, limits; and the fields create, update, list, open and bulk delete pass on.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { startMockApi, startMcp } from "./helpers.mjs";

const routes = {
  "GET /v1/profiles/agt_p": () => ({ id: "agt_p", name: "n", status: "queued", state: "closed", used_by: [] }),
  "GET /v1/profiles/tags": () => ({ tags: [{ tag: "a", count: 2 }] }),
  "POST /v1/profiles/bulk": (b) => ({ results: b.ids.map((id) => ({ id, ok: true })) }),
  "POST /v1/profiles/agt_p/live": () => ({ live_url: "https://browsa.io/live#x", scope: "view" }),
  "GET /v1/limits": () => ({ engine_features: { firefox: { os_types: ["linux"] } } }),
  "POST /v1/profiles": () => [201, { id: "agt_n", status: "running" }],
  "PATCH /v1/profiles/agt_p": () => ({ id: "agt_p", status: "queued" }),
  "GET /v1/profiles": () => ({ agents: [] }),
  "POST /v1/profiles/agt_p/sessions": () => [201, { id: "agt_p", status: "running" }],
};

describe("profiles group, later additions", () => {
  let api, mcp;
  before(async () => {
    api = await startMockApi(routes);
    mcp = startMcp(api.url, { BROWSA_MCP_TOOLS: "profiles,-core" });
    await mcp.init();
  });
  after(() => { mcp?.kill(); api?.close(); });
  const body = (r) => JSON.parse(r.text);

  test("get_profile (with include_deleted), profile_tags, limits", async () => {
    assert.equal(body(await mcp.call("get_profile", { profile_id: "agt_p", include_deleted: true })).state, "closed");
    assert.deepEqual(api.last("/v1/profiles/agt_p").query, { include_deleted: "true" });
    assert.equal(body(await mcp.call("profile_tags", {})).tags[0].count, 2);
    assert.equal(body(await mcp.call("limits", {})).engine_features.firefox.os_types[0], "linux");
  });

  test("bulk_update_profiles sends action update with settings; profile_live sends job_id; bulk delete sends permanent", async () => {
    await mcp.call("bulk_update_profiles", { ids: ["agt_p"], settings: { timezone: "auto" } });
    assert.deepEqual(api.last("/v1/profiles/bulk").body, { ids: ["agt_p"], action: "update", settings: { timezone: "auto" } });
    await mcp.call("bulk_profiles", { ids: ["agt_p"], action: "delete", permanent: true });
    assert.deepEqual(api.last("/v1/profiles/bulk").body, { ids: ["agt_p"], action: "delete", permanent: true });
    await mcp.call("profile_live", { profile_id: "agt_p", scope: "control", job_id: "job_1" });
    assert.deepEqual(api.last("/v1/profiles/agt_p/live").body, { scope: "control", job_id: "job_1" });
  });

  test("create, update, list and open pass the extra fields", async () => {
    await mcp.call("create_profile", { name: "x", initial_url: "https://a.example", cores: 4, device_memory: 8, webrtc_mode: "masked", status_label: "active", ttl: "30m", record: true });
    assert.deepEqual(api.last("/v1/profiles").body, { name: "x", initial_url: "https://a.example", cores: 4, device_memory: 8, webrtc_mode: "masked", status_label: "active", ttl: "30m", record: true });
    await mcp.call("update_profile", { profile_id: "agt_p", cores: 0, device_memory: 16, status_label: null, storage_mode: "full" });
    assert.deepEqual(api.last("/v1/profiles/agt_p").body, { storage_mode: "full", cores: 0, device_memory: 16, status_label: null });
    await mcp.call("list_profiles", { q: "shop", status_label: "banned", include_data_used: true });
    const l = api.calls.filter((c) => c.method === "GET" && c.path === "/v1/profiles").pop();
    assert.deepEqual(l.query, { q: "shop", status_label: "banned", include: "data_used" });
    await mcp.call("open_profile", { profile_id: "agt_p", until_stopped: true, record: true });
    assert.deepEqual(api.last("/v1/profiles/agt_p/sessions").body, { until_stopped: true, record: true });
  });
});
