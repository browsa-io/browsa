// The fingerprints group: checks, generate, verified. Mocked HTTP.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { startMockApi, startMcp } from "./helpers.mjs";

const routes = {
  "GET /v1/fingerprints/checks": () => ({ engine: "159-v34", checks: [{ os: "android", detector: "fingerprint", exit: "home", runs: 3, passed: 3 }] }),
  "POST /v1/fingerprints/generate": (b) => ({ fingerprints: Array.from({ length: b.count ?? 1 }, (_, i) => ({ seed: (b.seed ?? 0) + i, fingerprint: {} })) }),
  "POST /v1/fingerprints/verified": () => [404, { code: "NO_VERIFIED_FINGERPRINT", error: "none yet" }],
};

describe("fingerprints group", () => {
  let api, mcp;
  before(async () => {
    api = await startMockApi(routes);
    mcp = startMcp(api.url, { BROWSA_MCP_TOOLS: "fingerprints,-core" });
    await mcp.init();
  });
  after(() => { mcp?.kill(); api?.close(); });

  test("lists three read-only tools", async () => {
    const tools = await mcp.tools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ["fingerprint_checks", "generate_fingerprints", "verified_fingerprint"]);
    for (const t of tools) assert.equal(t.annotations.readOnlyHint, true, t.name);
  });

  test("fingerprint_checks reads the checks, android included", async () => {
    const r = JSON.parse((await mcp.call("fingerprint_checks", {})).text);
    assert.equal(r.checks[0].os, "android");
  });

  test("generate_fingerprints sends count and seed only", async () => {
    const r = JSON.parse((await mcp.call("generate_fingerprints", { count: 2, seed: 7 })).text);
    assert.deepEqual(api.last("/v1/fingerprints/generate").body, { count: 2, seed: 7 });
    assert.deepEqual(r.fingerprints.map((f) => f.seed), [7, 8]);
  });

  test("verified_fingerprint passes the typed 404 through", async () => {
    const r = await mcp.call("verified_fingerprint", {});
    assert.match(r.text, /NO_VERIFIED_FINGERPRINT/);
  });
});

describe("fingerprint_seed on start_browser and create_profile", () => {
  let api, mcp;
  before(async () => {
    api = await startMockApi({
      "POST /v1/agents": () => [201, { id: "agt_c", status: "running", cdp_http: "https://cdp/c" }],
      "POST /v1/profiles": () => [201, { id: "agt_p", status: "running", cdp_http: "https://cdp/p" }],
    });
    mcp = await startMcp(api.url, { BROWSA_MCP_TOOLS: "all" }).init();
  });
  after(() => { mcp.kill(); api.close(); });

  test("both pass fingerprint_seed on, and send none when it is not given", async () => {
    await mcp.call("start_browser", { fingerprint_seed: 42 });
    assert.equal(api.last("/v1/agents").body.fingerprint_seed, 42);
    await mcp.call("create_profile", { name: "x", fingerprint_seed: 43 });
    assert.equal(api.last("/v1/profiles").body.fingerprint_seed, 43);
    await mcp.call("start_browser", {});
    assert.ok(!("fingerprint_seed" in api.last("/v1/agents").body));
  });
});
