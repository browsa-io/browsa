// matchExit on createAgent, createProfile and updateProfile, resetLocation on updateProfile,
// and the CLI flags. Mocked HTTP only.
import { test } from "node:test";
import assert from "node:assert/strict";

import { Client } from "../dist/index.js";

function recorder() {
  const seen = [];
  const c = new Client({
    apiKey: "agt_live_test",
    fetch: async (url, init) => {
      seen.push({ method: init.method, path: new URL(url).pathname, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ id: "p1" }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  return { c, seen };
}

test("createAgent sends match_exit", async () => {
  const { c, seen } = recorder();
  await c.createAgent({ ttl: "10m", matchExit: true });
  assert.deepEqual(seen[0], { method: "POST", path: "/v1/agents", body: { ttl: "10m", match_exit: true } });
});

test("createProfile sends match_exit", async () => {
  const { c, seen } = recorder();
  await c.createProfile({ name: "x", matchExit: true });
  assert.deepEqual(seen[0], { method: "POST", path: "/v1/profiles", body: { name: "x", match_exit: true } });
});

test("updateProfile sends match_exit and reset_location", async () => {
  const { c, seen } = recorder();
  await c.updateProfile("p1", { matchExit: true });
  await c.updateProfile("p1", { resetLocation: true });
  assert.deepEqual(seen[0], { method: "PATCH", path: "/v1/profiles/p1", body: { match_exit: true } });
  assert.deepEqual(seen[1].body, { reset_location: true });
});

test("both are left out when not set", async () => {
  const { c, seen } = recorder();
  await c.createAgent({ ttl: "10m" });
  await c.createProfile({ name: "x" });
  await c.updateProfile("p1", { name: "y" });
  assert.deepEqual(seen.map((s) => s.body), [{ ttl: "10m" }, { name: "x" }, { name: "y" }]);
});
