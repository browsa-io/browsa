// Memory (remember) and the recipe tools. Mock API only; dummy values.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";

import { startMockApi, startMcp } from "./helpers.mjs";

const JOB_ID = "44444444-4444-4444-8444-444444444444";
const DONE = {
  id: JOB_ID, status: "completed", kind: "task", step_count: 3, progress_total: 25,
  outcome: "completed", signals: [], recipe_draft_id: "rd1",
  result: { final_result: "ok", memory: { state: "replayed", steps_replayed: 4, reason: "same page" } },
};
const RECIPE = { id: "r1", name: "shop-search", status: "active", current_version: 1, price_credits: 8,
  params: { type: "object", properties: { query: { type: "string" } } }, health: { state: "stable", reason: "no repairs" } };
const RUN = { id: "run1", recipe_id: "r1", status: "ok", output: { items: [1] }, credits: 8, duration_ms: 2100, finished_at: "2026-12-29T00:00:03Z" };

describe("remember and recipe tools", () => {
  let api, mcp;
  before(async () => {
    api = await startMockApi({
      "POST /v1/tasks": () => [202, { ...DONE, status: "queued", result: null }],
      [`GET /v1/jobs/${JOB_ID}`]: () => DONE,
      "POST /v1/schedules": () => [201, { id: "s1", interval_seconds: 3600, enabled: true }],
      "GET /v1/recipes": () => ({ recipes: [RECIPE] }),
      "POST /v1/recipes": () => [201, RECIPE],
      "POST /v1/recipes/r1/run": () => [202, { ...RUN, status: "running", output: null, credits: 0 }],
      "POST /v1/recipes/bad/run": () => [400, { code: "PARAMS_INVALID", error: "query is required" }],
      "GET /v1/recipe-runs/run1": () => RUN,
    });
    mcp = await startMcp(api.url, { BROWSA_MCP_TOOLS: "all" }).init();
  });
  after(() => { mcp?.kill(); api?.close(); });

  test("tool descriptions: plain and no engine name", async () => {
    const by = Object.fromEntries((await mcp.tools()).map((t) => [t.name, t]));
    for (const n of ["list_recipes", "run_recipe", "get_recipe_run", "activate_recipe"]) {
      assert.ok(by[n], n);
      assert.ok(!/chromium|cheaper/i.test(by[n].description));
    }
    assert.match(by.run_task.inputSchema.properties.remember.description, /costs the same as the task/);
    assert.equal(by.run_task.inputSchema.properties.record_recipe.type, "boolean");
    assert.match(by.run_task.description, /activate_recipe/);
    assert.equal(by.create_schedule.inputSchema.properties.remember.type, "boolean");
    assert.equal(by.list_recipes.annotations.readOnlyHint, true);
  });

  test("run_task sends remember and record_recipe; the answer has memory and the draft id", async () => {
    const r = await mcp.call("run_task", { task: "x", llm: "browsa", remember: true });
    const sent = api.last("/v1/tasks").body;
    assert.equal(sent.remember, true);
    assert.ok(!("record_recipe" in sent));
    const b = JSON.parse(r.text);
    assert.deepEqual(b.memory, { state: "replayed", steps_replayed: 4, reason: "same page" });
    assert.equal(b.recipe_draft_id, "rd1");
    await mcp.call("run_task", { task: "x", llm: "browsa", record_recipe: true });
    assert.equal(api.last("/v1/tasks").body.record_recipe, true);
    assert.ok(!("remember" in api.last("/v1/tasks").body));
    assert.equal(JSON.parse((await mcp.call("get_job", { job_id: JOB_ID })).text).memory.state, "replayed");
  });

  test("create_schedule sends remember", async () => {
    await mcp.call("create_schedule", { task: "x", llm: "browsa", interval_seconds: 3600, remember: true });
    assert.equal(api.last("/v1/schedules").body.remember, true);
  });

  test("list_recipes, run_recipe (still running, then read), activate_recipe", async () => {
    const l = JSON.parse((await mcp.call("list_recipes", {})).text);
    assert.deepEqual(l.recipes[0].params_schema.properties, { query: { type: "string" } });
    assert.equal(l.recipes[0].health.state, "stable");
    assert.equal(l.recipes[0].price_credits, 8);
    const r = JSON.parse((await mcp.call("run_recipe", { recipe_id: "r1", params: { query: "tv" }, wait_seconds: 5 })).text);
    assert.deepEqual(api.last("/v1/recipes/r1/run").body, { params: { query: "tv" }, wait: 5 });
    assert.equal(r.status, "running");
    assert.match(r.next, /get_recipe_run run_id run1/);
    const g = JSON.parse((await mcp.call("get_recipe_run", { run_id: "run1" })).text);
    assert.deepEqual([g.status, g.output, g.credits], ["ok", { items: [1] }, 8]);
    const a = JSON.parse((await mcp.call("activate_recipe", { from_job_id: JOB_ID, name: "shop-search" })).text);
    assert.deepEqual(api.last("/v1/recipes").body, { from_job_id: JOB_ID, name: "shop-search" });
    assert.equal(a.status, "active");
  });

  test("an API error is shaped as a tool error", async () => {
    const r = await mcp.call("run_recipe", { recipe_id: "bad" });
    assert.equal(r.isError, true);
    assert.match(r.text, /PARAMS_INVALID|query is required/);
  });
});
