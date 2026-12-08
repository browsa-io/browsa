// The engine parameter (the Firefox family) on start_browser, create_profile and run_task.
// The MCP server runs over stdio against a mocked API.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { startMockApi, startMcp } from "./helpers.mjs";

const WS = "wss://cdp.test/api/v1/cdp/p1/playwright";
const FX = { id: "agt_fx", status: "running", engine: "firefox", playwright_ws: WS, expires_at: "e" };

const routes = {
  "POST /v1/agents": (b) => [201, b.engine === "firefox" ? FX : { id: "agt_c", status: "running", cdp_http: "https://cdp/c" }],
  "POST /v1/profiles": () => [201, FX],
  "POST /v1/tasks": () => [400, { code: "ENGINE_UNSUPPORTED", error: "keep_open is not available for tasks on the Firefox family engine yet", option: "keep_open" }],
};

describe("engine parameter", () => {
  let api, mcp;
  before(async () => {
    api = await startMockApi(routes);
    mcp = await startMcp(api.url, { BROWSA_MCP_TOOLS: "all", BROWSA_LLM: "browsa" }).init();
  });
  after(() => { mcp.kill(); api.close(); });

  test("the three tools list engine with both families", async () => {
    const { result } = await mcp.rpc("tools/list", {});
    const by = Object.fromEntries(result.tools.map((t) => [t.name, t]));
    for (const n of ["start_browser", "create_profile", "run_task"]) {
      assert.deepEqual(by[n].inputSchema.properties.engine.enum, ["chrome", "firefox"], n);
    }
  });

  test("start_browser sends engine and returns playwright_ws", async () => {
    const r = await mcp.call("start_browser", { engine: "firefox" });
    assert.ok(!r.isError, r.text);
    assert.equal(api.last("/v1/agents").body.engine, "firefox");
    assert.equal(JSON.parse(r.text).playwright_ws, WS);
  });

  test("start_browser without engine sends none and shows no playwright_ws", async () => {
    const r = await mcp.call("start_browser", {});
    assert.ok(!("engine" in api.last("/v1/agents").body));
    assert.ok(!("playwright_ws" in JSON.parse(r.text)));
  });

  test("create_profile sends engine and returns playwright_ws", async () => {
    const r = await mcp.call("create_profile", { name: "x", engine: "firefox" });
    assert.ok(!r.isError, r.text);
    assert.deepEqual(api.last("/v1/profiles").body, { name: "x", engine: "firefox" });
    assert.equal(JSON.parse(r.text).playwright_ws, WS);
  });

  test("run_task sends engine; a refusal is a tool error naming the code", async () => {
    const r = await mcp.call("run_task", { task: "x", engine: "firefox", keep_open: "15m" });
    assert.equal(api.last("/v1/tasks").body.engine, "firefox");
    assert.equal(r.isError, true);
    assert.match(r.text, /ENGINE_UNSUPPORTED/);
  });
});
