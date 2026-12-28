// Jobs on a saved profile (0.14.0): fetch_page profile, PROFILE_IN_USE text, robots, schedules,
// profile fields. The MCP server runs over stdio against a mocked API.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { startMockApi, startMcp } from "./helpers.mjs";

const IN_USE = [409, { code: "PROFILE_IN_USE", error: "This profile is being used by another run.", request_id: "r1" }];

const PROFILE = {
  id: "agt_p1", name: "shop", status: "running", state: "closed", storage_bytes: 48000000, storage_measured_at: "2026-12-03T10:00:00Z",
  storage_included_bytes: 500000000, storage_extra_usd_per_30d: "0.000", storage_over_limit: false,
  used_by: { robots: [{ id: "rb1", name: "R" }], schedules: [], running_job: null },
};

const routes = {
  "POST /v1/quick/scrape": (b) => (b.agent_id === "agt_busy" ? IN_USE : { url: b.url, http_status: 200, markdown: "# Inside", agent_id: b.agent_id }),
  "POST /v1/tasks": (b) => (b.agent_id === "agt_busy" || b.profile_id === "agt_busy" ? IN_USE : [202, { id: "j1", status: "queued" }]),
  "POST /v1/schedules": () => [201, { id: "sc1", name: "n", interval_seconds: 3600, enabled: true, agent_id: "agt_p1" }],
  "PATCH /v1/schedules/sc1": (b) => ({ id: "sc1", name: b.name ?? "n", interval_seconds: b.interval_seconds ?? 3600, enabled: b.enabled ?? true }),
  "GET /v1/robots": () => ({ robots: [{ id: "rb1", name: "R", status: "active", profile_id: "agt_p1", inputs: [], health: {} }] }),
  "POST /v1/robots/rb1/run": () => [202, { id: "rr1", robot_id: "rb1", status: "queued", rows_total: 1 }],
  "GET /v1/profiles": () => ({ agents: [PROFILE] }),
  "GET /v1/profiles/agt_p1": () => (PROFILE),
};

describe("jobs on a saved profile", () => {
  let api, mcp;
  before(async () => {
    api = await startMockApi(routes);
    mcp = await startMcp(api.url, { BROWSA_MCP_TOOLS: "all", BROWSA_COUNTRY: "us", BROWSA_LLM: "browsa" }).init();
  });
  after(() => { mcp.kill(); api.close(); });

  test("fetch_page with a profile sends agent_id and no country", async () => {
    const r = await mcp.call("fetch_page", { url: "https://e.com/", profile: "agt_p1" });
    assert.ok(!r.isError, r.text);
    assert.deepEqual(api.last("/v1/quick/scrape").body, { url: "https://e.com/", formats: ["markdown"], agent_id: "agt_p1" });
    await mcp.call("fetch_page", { url: "https://e.com/" });
    assert.equal(api.last("/v1/quick/scrape").body.country, "us");
    assert.ok(!("agent_id" in api.last("/v1/quick/scrape").body));
  });

  test("PROFILE_IN_USE reads as a clear tool error on fetch_page", async () => {
    const r = await mcp.call("fetch_page", { url: "https://e.com/", profile: "agt_busy" });
    assert.equal(r.isError, true);
    assert.match(r.text, /PROFILE_IN_USE/);
    assert.match(r.text, /another automated job/);
    assert.match(r.text, /next: .*try again/);
  });

  test("PROFILE_IN_USE reads as a clear tool error on run_task", async () => {
    const r = await mcp.call("run_task", { task: "x", profile_id: "agt_busy", llm: "browsa" });
    assert.equal(r.isError, true);
    assert.match(r.text, /PROFILE_IN_USE/);
    assert.match(r.text, /nothing was charged/);
  });

  test("create_schedule takes profile_id", async () => {
    const r = await mcp.call("create_schedule", { task: "t", interval_seconds: 3600, llm: "browsa", profile_id: "agt_p1" });
    assert.ok(!r.isError, r.text);
    assert.equal(api.last("/v1/schedules").body.profile_id, "agt_p1");
  });

  test("update_schedule sends only the fields given", async () => {
    const r = await mcp.call("update_schedule", { schedule_id: "sc1", name: "daily", interval_seconds: 86400 });
    assert.ok(!r.isError, r.text);
    assert.deepEqual(api.last("/v1/schedules/sc1").body, { name: "daily", interval_seconds: 86400 });
    assert.equal(JSON.parse(r.text).interval_seconds, 86400);
    await mcp.call("update_schedule", { schedule_id: "sc1", enabled: false });
    assert.deepEqual(api.last("/v1/schedules/sc1").body, { enabled: false });
  });

  test("list_robots shows the robot's profile", async () => {
    const r = await mcp.call("list_robots", {});
    assert.equal(JSON.parse(r.text).robots[0].profile_id, "agt_p1");
  });

  test("tool descriptions state the one-job rule in a few words", async () => {
    const by = Object.fromEntries((await mcp.tools()).map((t) => [t.name, t]));
    assert.match(by.fetch_page.inputSchema.properties.profile.description, /One job per profile/);
    assert.match(by.run_task.inputSchema.properties.profile_id.description, /One job per profile/);
    assert.match(by.create_schedule.inputSchema.properties.profile_id.description, /One job per profile/);
    assert.match(by.run_robot.description, /profile_in_use/);
    assert.match(by.list_robots.description, /closed/);
  });

  test("list_profiles shows storage, state and used_by when the API sends them", async () => {
    const r = await mcp.call("list_profiles", {});
    assert.ok(!r.isError, r.text);
    const p = JSON.parse(r.text).profiles[0];
    assert.equal(p.state, "closed");
    assert.equal(p.storage_bytes, 48000000);
    assert.equal(p.storage_included_bytes, 500000000);
    assert.equal(p.storage_extra_usd_per_30d, "0.000");
    assert.equal(p.storage_over_limit, false);
    assert.equal(p.used_by.robots[0].name, "R");
  });
});
