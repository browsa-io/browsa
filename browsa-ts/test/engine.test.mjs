// The engine option (the Firefox family) on createAgent, createProfile and createTask, and
// playwright_ws on the answers. Mocked HTTP only.
import { test } from "node:test";
import assert from "node:assert/strict";

import { Client } from "../dist/index.js";

const WS = "wss://cdp.test/api/v1/cdp/p1/playwright";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function recorder() {
  const seen = [];
  const c = new Client({
    apiKey: "agt_live_test",
    fetch: async (url, init) => {
      const path = new URL(url).pathname;
      seen.push({ method: init.method, path, body: JSON.parse(init.body) });
      return path === "/v1/tasks" ? json({ job_id: "job_1", status: "queued" }) : json({ id: "agt_fx", engine: "firefox", playwright_ws: WS }, 201);
    },
  });
  return { c, seen };
}

test("createAgent sends engine and returns playwright_ws", async () => {
  const { c, seen } = recorder();
  const a = await c.createAgent({ ttl: "10m", engine: "firefox" });
  assert.deepEqual(seen[0], { method: "POST", path: "/v1/agents", body: { ttl: "10m", engine: "firefox" } });
  assert.equal(a.engine, "firefox");
  assert.equal(a.playwright_ws, WS);
});

test("createProfile sends engine", async () => {
  const { c, seen } = recorder();
  const p = await c.createProfile({ name: "x", engine: "firefox" });
  assert.deepEqual(seen[0].body, { name: "x", engine: "firefox" });
  assert.equal(p.playwright_ws, WS);
});

test("createTask sends engine", async () => {
  const { c, seen } = recorder();
  await c.createTask({ task: "open example.com", llm: "browsa", engine: "firefox" });
  assert.equal(seen[0].path, "/v1/tasks");
  assert.equal(seen[0].body.engine, "firefox");
});

test("engine is left out by default", async () => {
  const { c, seen } = recorder();
  await c.createAgent({ ttl: "10m" });
  await c.createProfile({ name: "x" });
  await c.createTask({ task: "t", llm: "browsa" });
  for (const s of seen) assert.ok(!("engine" in s.body), s.path);
});
