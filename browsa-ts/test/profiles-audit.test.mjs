// Saved-profile audit fixes (2026-12): camelCase mapping, limits(), permanent bulk delete, new error codes, CLI trash. Mocked HTTP only.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Client, ProfileError, PROFILE_ERROR_CODES } from "../dist/index.js";

const run = promisify(execFile);
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function recorder(answer = () => json({ id: "agt_p1" })) {
  const seen = [];
  const c = new Client({
    apiKey: "agt_live_test",
    fetch: async (url, init) => {
      const u = new URL(url);
      seen.push({ method: init.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body: typeof init.body === "string" ? JSON.parse(init.body) : null });
      return answer(init.method, u.pathname);
    },
  });
  return { c, seen };
}

test("createProfile maps deviceMemory, initialUrl and untilStopped to their wire names", async () => {
  const { c, seen } = recorder();
  await c.createProfile({ name: "x", deviceMemory: 16, initialUrl: "https://a.example", untilStopped: true, ttl: "30m", record: true });
  assert.deepEqual(seen[0].body, { name: "x", device_memory: 16, initial_url: "https://a.example", until_stopped: true, ttl: "30m", record: true });
});

test("updateProfile sends cores and deviceMemory", async () => {
  const { c, seen } = recorder();
  await c.updateProfile("agt_p1", { cores: 8, deviceMemory: 0 });
  assert.deepEqual(seen[0].body, { cores: 8, device_memory: 0 });
});

test("limits() reads GET /v1/limits", async () => {
  const { c, seen } = recorder(() => json({ engines: ["chrome", "firefox"], engine_features: { firefox: { os_types: ["linux"] } } }));
  const l = await c.limits();
  assert.equal(seen[0].path, "/v1/limits");
  assert.deepEqual(l.engine_features.firefox.os_types, ["linux"]);
});

test("bulkProfiles delete takes permanent; getProfile includeDeleted; profileLive jobId; listProfiles state", async () => {
  const { c, seen } = recorder(() => json({ results: [], agents: [] }));
  await c.bulkProfiles(["agt_p1"], "delete", { permanent: true });
  assert.deepEqual(seen[0].body, { ids: ["agt_p1"], action: "delete", permanent: true });
  await c.bulkProfiles(["agt_p1"], "delete");
  assert.deepEqual(seen[1].body, { ids: ["agt_p1"], action: "delete" });
  await c.getProfile("agt_p1", { includeDeleted: true });
  assert.deepEqual(seen[2].query, { include_deleted: "true" });
  await c.profileLive("agt_p1", { jobId: "job_1" });
  assert.deepEqual(seen[3].body, { job_id: "job_1" });
  await c.listProfiles({ state: "trashed" });
  assert.deepEqual(seen[4].query, { state: "trashed" });
});

test("the trash and bulk codes throw ProfileError", async () => {
  for (const code of ["PROFILE_TRASHED", "PROFILE_NOT_TRASHED", "TRASH_EXPIRED", "TOO_MANY_PROFILES", "PROXY_REQUIRED"]) {
    assert.ok(PROFILE_ERROR_CODES.includes(code), code);
    const { c } = recorder(() => json({ code, error: "no" }, 409));
    await assert.rejects(c.restoreProfile("agt_p1"), (e) => e instanceof ProfileError && e.code === code);
  }
});

test("CLI: profiles delete says trash when the API trashed it; --permanent is sent; trash lists", async () => {
  const seen = [];
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    seen.push(`${req.method} ${u.pathname}${u.search}`);
    res.writeHead(200, { "content-type": "application/json" });
    if (req.method === "DELETE" && !u.search) return res.end(JSON.stringify({ state: "trashed", trashed_at: "t", purge_after: "2027-01-01" }));
    if (req.method === "GET") return res.end(JSON.stringify({ agents: [{ id: "agt_t", name: "old", status: "destroyed", purge_after: "2027-01-01" }] }));
    res.end("{}");
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const cli = (...a) => run("node", ["dist/cli.js", ...a, "--base", base], { env: { ...process.env, BROWSA_API_KEY: "agt_test_cli" } });
  try {
    assert.match((await cli("profiles", "delete", "agt_p1")).stdout, /moved agt_p1 to the trash until 2027-01-01/);
    assert.match((await cli("profiles", "delete", "agt_p1", "--permanent")).stdout, /deleted agt_p1/);
    assert.ok(seen.includes("DELETE /v1/profiles/agt_p1?permanent=true"), seen.join(","));
    assert.match((await cli("profiles", "trash")).stdout, /agt_t.*purge after 2027-01-01/);
  } finally { srv.close(); }
});
