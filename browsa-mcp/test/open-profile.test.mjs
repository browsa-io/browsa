// open with a saved profile opens that profile (POST /v1/profiles/{id}/sessions) and close ends its session.
import { test } from "node:test";
import assert from "node:assert/strict";
import { startMockApi, startMcp } from "./helpers.mjs";

test("open with profile opens the saved profile, never a new temporary browser; close ends the profile session", async () => {
  const api = await startMockApi({
    "POST /v1/agents": () => [201, { id: "agt_new", status: "running" }],
    "POST /v1/profiles/agt_p/sessions": (b, u, st) => { st.opened = b; return [201, { id: "agt_p", status: "running", expires_at: "2026-12-24T10:00:00Z" }]; },
    "DELETE /v1/profiles/agt_p/sessions": () => ({ closed_sessions: ["s1"] }),
    "DELETE /v1/agents/agt_p": () => [500, { code: "WRONG", error: "close must use the profile route" }],
  });
  const mcp = await startMcp(api.url).init();
  try {
    const r = await mcp.call("open", { profile: "agt_p", ttl: "30m", idle_timeout: "5m" });
    assert.equal(r.isError, false, r.text);
    assert.match(r.text, /^ok: browser agt_p is open/);
    assert.deepEqual(api.state.opened, { ttl: "30m", idle_timeout: "5m" });
    assert.ok(!api.calls.some((c) => c.path === "/v1/agents" && c.method === "POST"), "a temporary browser was created");
    assert.ok(api.calls.find((c) => c.path === "/v1/profiles/agt_p/sessions").headers["idempotency-key"]);

    const bad = await mcp.call("open", { profile: "agt_p", proxy: { network: "residential" } });
    assert.equal(bad.isError, true);
    assert.match(bad.text, /keeps its own proxy/);

    const c = await mcp.call("close", {});
    assert.equal(c.isError, false, c.text);
    assert.ok(api.calls.some((x) => x.method === "DELETE" && x.path === "/v1/profiles/agt_p/sessions"));
    assert.ok(!api.calls.some((x) => x.method === "DELETE" && x.path === "/v1/agents/agt_p"));
  } finally { mcp.kill(); api.close(); }
});
