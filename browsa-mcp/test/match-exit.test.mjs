// match_exit on start_browser, create_profile and update_profile, reset_location on update_profile.
// The MCP server runs over stdio against a mocked API.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { startMockApi, startMcp } from "./helpers.mjs";

const B = { id: "agt_1", status: "running", cdp_http: "https://cdp/c" };
const routes = {
  "POST /v1/agents": () => [201, B],
  "POST /v1/profiles": () => [201, B],
  "PATCH /v1/profiles/p1": () => [200, { id: "p1", kind: "profile", timezone: "auto" }],
};

describe("match_exit and reset_location", () => {
  let api, mcp;
  before(async () => {
    api = await startMockApi(routes);
    mcp = await startMcp(api.url, { BROWSA_MCP_TOOLS: "all" }).init();
  });
  after(() => { mcp.kill(); api.close(); });

  test("the tools list them as booleans; open does not", async () => {
    const { result } = await mcp.rpc("tools/list", {});
    const props = Object.fromEntries(result.tools.map((t) => [t.name, t.inputSchema.properties ?? {}]));
    for (const n of ["start_browser", "create_profile", "update_profile"]) assert.equal(props[n].match_exit.type, "boolean", n);
    assert.equal(props.update_profile.reset_location.type, "boolean");
    for (const n of ["start_browser", "create_profile", "open"]) assert.ok(!("reset_location" in props[n]), n);
    assert.ok(!("match_exit" in props.open));
  });

  test("start_browser sends match_exit only when given", async () => {
    await mcp.call("start_browser", { match_exit: true });
    assert.equal(api.last("/v1/agents").body.match_exit, true);
    await mcp.call("start_browser", {});
    assert.ok(!("match_exit" in api.last("/v1/agents").body));
  });

  test("create_profile sends match_exit", async () => {
    const r = await mcp.call("create_profile", { name: "x", match_exit: true });
    assert.ok(!r.isError, r.text);
    assert.deepEqual(api.last("/v1/profiles").body, { name: "x", match_exit: true });
  });

  test("update_profile sends either one alone", async () => {
    let r = await mcp.call("update_profile", { profile_id: "p1", match_exit: true });
    assert.ok(!r.isError, r.text);
    assert.deepEqual(api.last("/v1/profiles/p1").body, { match_exit: true });
    r = await mcp.call("update_profile", { profile_id: "p1", reset_location: true });
    assert.ok(!r.isError, r.text);
    assert.deepEqual(api.last("/v1/profiles/p1").body, { reset_location: true });
  });
});
