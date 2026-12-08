// control_by, proxy_id, trashed_at/purge_after and NAME_TAKEN names (0.15.0). Mocked HTTP only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client, BrowsaError } from "../dist/index.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const client = (body, status) => new Client({ apiKey: "agt_live_test", fetch: async () => json(body, status) });

test("browser read exposes control_by and proxy_id", async () => {
  const a = await client({ id: "agt_1", control: "human", control_by: { kind: "link", you: false }, proxy_id: "p-1" }, 201).createAgent({ ttl: "10m" });
  assert.deepEqual(a.control_by, { kind: "link", you: false });
  assert.equal(a.proxy_id, "p-1");
});

test("profile read exposes trashed_at and purge_after", async () => {
  const p = await client({ id: "p1", state: "trashed", trashed_at: "2026-12-08T00:00:00Z", purge_after: "2027-01-07T00:00:00Z" }).getProfile("p1");
  assert.equal(p.trashed_at, "2026-12-08T00:00:00Z");
  assert.equal(p.purge_after, "2027-01-07T00:00:00Z");
});

test("NAME_TAKEN error carries names", async () => {
  await assert.rejects(client({ code: "NAME_TAKEN", error: "taken", names: ["a", "b"] }, 409).createProfile({ name: "a" }), (e) => {
    assert.ok(e instanceof BrowsaError);
    assert.deepEqual(e.names, ["a", "b"]);
    return true;
  });
});
