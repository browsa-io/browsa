// The optional `computer` group: one tool, off by default, over stdio against a mocked API.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { startMockApi, startMcp } from "./helpers.mjs";

const SHOT = { mime: "image/png", data: "QUJD", width: 640, height: 360, scale: 0.5 };
const routes = {
  "POST /v1/agents/agt_1/computer": (body) => body.action === "left_click" && body.x > 5000
    ? [400, { code: "BAD_REQUEST", error: "point outside the viewport" }]
    : { ok: true, width: 1280, height: 720, ...(body.action === "screenshot" || body.screenshot_after ? { screenshot: SHOT } : {}) },
};

describe("computer group", () => {
  let api;
  before(async () => { api = await startMockApi(routes); });
  after(() => api.close());

  test("not in the default ten; the group turns it on; the call says which group when off", async () => {
    let mcp = await startMcp(api.url).init();
    assert.ok(!(await mcp.tools()).some((t) => t.name === "computer"));
    const r = await mcp.call("computer", { browser_id: "agt_1", action: "screenshot" });
    assert.ok(r.isError && /optional group "computer"/.test(r.text) && /BROWSA_MCP_TOOLS=computer/.test(r.text));
    mcp.kill();
    mcp = await startMcp(api.url, { BROWSA_MCP_TOOLS: "computer" }).init();
    const tools = await mcp.tools();
    assert.equal(tools.length, 11);
    const t = tools.find((x) => x.name === "computer");
    assert.deepEqual(t.inputSchema.properties.action.enum, ["screenshot", "mouse_move", "left_click", "right_click", "double_click", "drag", "scroll", "key", "type", "wait"]);
    assert.match(t.description, /Phantom/);
    assert.doesNotMatch(t.description, /chromium/i);
    assert.ok(t.annotations.title);
    mcp.kill();
  });

  test("screenshot comes back as an image plus the sizes and scale as text", async () => {
    const mcp = await startMcp(api.url, { BROWSA_MCP_TOOLS: "computer" }).init();
    try {
      const r = await mcp.call("computer", { browser_id: "agt_1", action: "screenshot" });
      assert.ok(!r.isError, r.text);
      const img = r.content.find((c) => c.type === "image");
      assert.deepEqual([img.data, img.mimeType], ["QUJD", "image/png"]);
      const j = JSON.parse(r.text);
      assert.deepEqual([j.width, j.height, j.screenshot.scale], [1280, 720, 0.5]);
      assert.ok(!("data" in j.screenshot));
      assert.deepEqual(api.last("/v1/agents/agt_1/computer").body, { action: "screenshot" });
    } finally { mcp.kill(); }
  });

  test("space is in the schema and goes through to the API", async () => {
    const mcp = await startMcp(api.url, { BROWSA_MCP_TOOLS: "computer" }).init();
    try {
      const t = (await mcp.tools()).find((x) => x.name === "computer");
      assert.deepEqual(t.inputSchema.properties.space.enum, ["viewport", "screenshot"]);
      const r = await mcp.call("computer", { browser_id: "agt_1", action: "left_click", x: 5, y: 6, space: "screenshot" });
      assert.ok(!r.isError, r.text);
      assert.deepEqual(api.last("/v1/agents/agt_1/computer").body, { action: "left_click", x: 5, y: 6, space: "screenshot" });
    } finally { mcp.kill(); }
  });

  test("a click sends the point and no browser_id; an API error is a tool error", async () => {
    const mcp = await startMcp(api.url, { BROWSA_MCP_TOOLS: "computer" }).init();
    try {
      const r = await mcp.call("computer", { browser_id: "agt_1", action: "left_click", x: 10, y: 20 });
      assert.ok(!r.isError, r.text);
      assert.ok(!r.content.some((c) => c.type === "image"));
      assert.deepEqual(api.last("/v1/agents/agt_1/computer").body, { action: "left_click", x: 10, y: 20 });
      const bad = await mcp.call("computer", { browser_id: "agt_1", action: "left_click", x: 9999, y: 1 });
      assert.ok(bad.isError);
    } finally { mcp.kill(); }
  });
});
