// Jobs on a saved profile (0.13.0): PROFILE_IN_USE, profileId on scrape / extract / auto,
// new profile fields, robots and schedules on a profile, CLI. Mocked HTTP only.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Client, ProfileError, APIError, PROFILE_ERROR_CODES } from "../dist/index.js";

const run = promisify(execFile);
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function recorder(answer) {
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

const IN_USE = { code: "PROFILE_IN_USE", error: "This profile is being used by another run.", request_id: "r1" };

test("PROFILE_IN_USE is a typed ProfileError (409) on tasks and page reads", async () => {
  assert.ok(PROFILE_ERROR_CODES.includes("PROFILE_IN_USE"));
  const { c } = recorder(() => json(IN_USE, 409));
  const check = (e) => e instanceof ProfileError && e instanceof APIError && e.code === "PROFILE_IN_USE" && e.status === 409;
  await assert.rejects(c.createTask({ task: "x", llm: "browsa", profileId: "agt_p1" }), check);
  await assert.rejects(c.scrape("https://e.com", { profileId: "agt_p1" }), check);
  await assert.rejects(c.extract("https://e.com", { prompt: "p", profileId: "agt_p1" }), check);
  await assert.rejects(c.auto("read it", { profileId: "agt_p1" }), check);
});

test("scrape and extract send profileId as agent_id", async () => {
  const { c, seen } = recorder(() => json({ agent_id: "agt_p1", markdown: "hi" }));
  const r = await c.scrape("https://e.com", { profileId: "agt_p1", formats: ["markdown"] });
  assert.equal(r.agent_id, "agt_p1");
  assert.deepEqual(seen[0].body, { url: "https://e.com", agent_id: "agt_p1", formats: ["markdown"] });
  assert.equal(seen[0].path, "/v1/quick/scrape");
  await c.extract("https://e.com", { prompt: "the title", profileId: "agt_p1" });
  assert.deepEqual(seen[1].body, { url: "https://e.com", prompt: "the title", agent_id: "agt_p1" });
  await c.scrape("https://e.com");
  assert.ok(!("agent_id" in seen[2].body) && !("profileId" in seen[2].body));
});

test("auto sends profileId as agent_id", async () => {
  const { c, seen } = recorder(() => json({ routed_via: "scrape" }));
  await c.auto("go to e.com and return the h1", { llm: "browsa", profileId: "agt_p1" });
  assert.equal(seen[0].body.agent_id, "agt_p1");
  assert.ok(!("profileId" in seen[0].body));
});

test("the API's 400 for async with a profile surfaces as an APIError", async () => {
  const { c, seen } = recorder(() => json({ code: "BAD_REQUEST", error: "agent_id cannot be used with async" }, 400));
  await assert.rejects(c.scrape("https://e.com", { profileId: "agt_p1", async: true }), (e) => e instanceof APIError && e.status === 400);
  assert.equal(seen[0].query.async, "true");
  assert.equal(seen[0].body.agent_id, "agt_p1");
});

test("a profile carries storage, state, last_tabs and used_by", async () => {
  const body = {
    id: "agt_p1", kind: "profile", state: "closed", last_tabs: ["https://a.example/"],
    storage_bytes: 48000000, storage_measured_at: "2026-12-03T10:00:00Z", storage_included_bytes: 500000000,
    storage_extra_usd_per_30d: "0.000", storage_over_limit: false,
    open_session: { id: "s1", started_at: "2026-12-03T09:00:00Z", expires_at: "2026-12-03T10:00:00Z", started_by: { kind: "robot", job_id: "j1", robot_id: "rb1", title: "Prices" } },
    used_by: { robots: [{ id: "rb1", name: "Prices" }], schedules: [{ id: "sc1", title: "Daily" }], running_job: null },
  };
  const { c } = recorder(() => json(body));
  const p = await c.getProfile("agt_p1");
  assert.equal(p.storage_bytes, 48000000);
  assert.equal(p.storage_included_bytes, 500000000);
  assert.equal(p.storage_extra_usd_per_30d, "0.000");
  assert.equal(p.storage_over_limit, false);
  assert.equal(p.state, "closed");
  assert.deepEqual(p.last_tabs, ["https://a.example/"]);
  assert.equal(p.open_session.started_by.kind, "robot");
  assert.equal(p.used_by.robots[0].name, "Prices");
});

test("cookie import passes an adjusted list through, and omits it when absent", async () => {
  let answer = { imported: 2, skipped: [], adjusted: [{ index: 0, name: "a", change: "expires" }] };
  const { c } = recorder(() => json(answer));
  const r = await c.importProfileCookies("agt_p1", [{ name: "a", value: "1", domain: "e.com" }]);
  assert.equal(r.adjusted.length, 1);
  answer = { imported: 1, skipped: [] };
  const r2 = await c.importProfileCookies("agt_p1", [{ name: "a", value: "1", domain: "e.com" }]);
  assert.ok(!("adjusted" in r2));
});

test("robots take a saved profile on create and update", async () => {
  const { c, seen } = recorder(() => json({ id: "rb1", name: "R", profile_id: "agt_p1", settings: {} }, 200));
  const rb = await c.robots.create({ name: "R", recipeId: "r1", profileId: "agt_p1" });
  assert.equal(rb.profileId, "agt_p1");
  assert.equal(seen[0].body.profile_id, "agt_p1");
  await c.robots.update("rb1", { profileId: "agt_p2" });
  const patch = seen.find((s) => s.method === "PATCH");
  assert.deepEqual(patch.body, { profile_id: "agt_p2" });
});

test("a schedule runs on a profile and returns agent_id", async () => {
  const { c, seen } = recorder(() => json({ id: "sc1", name: "N", task: "t", llm: "browsa", interval_seconds: 3600, enabled: true, agent_id: "agt_p1" }, 201));
  const s = await c.createSchedule({ task: "t", llm: "browsa", intervalSeconds: 3600, profileId: "agt_p1" });
  assert.equal(seen[0].body.profile_id, "agt_p1");
  assert.equal(s.agentId, "agt_p1");
});

async function withMock(routes, fn) {
  const calls = [];
  const srv = http.createServer((req, res) => {
    let b = "";
    req.on("data", (d) => (b += d));
    req.on("end", () => {
      const path = new URL(req.url, "http://x").pathname;
      calls.push({ path, body: b ? JSON.parse(b) : null });
      const body = routes[`${req.method} ${path}`];
      res.writeHead(body ? 200 : 404, { "content-type": "application/json" });
      res.end(JSON.stringify(body ?? { code: "NOT_FOUND", error: "no mock" }));
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  try {
    return await fn(`http://127.0.0.1:${srv.address().port}`, calls);
  } finally {
    srv.close();
  }
}
const cli = (base, ...args) =>
  run("node", ["dist/cli.js", ...args, "--base", base], { env: { ...process.env, BROWSA_API_KEY: "agt_test_cli" } });

test("browsa fetch / scrape / extract --profile-id send agent_id", async () => {
  await withMock({
    "POST /v1/quick/scrape": { markdown: "page text", agent_id: "agt_p1" },
    "POST /v1/quick/extract": { data: { title: "T" }, agent_id: "agt_p1" },
  }, async (base, calls) => {
    const a = await cli(base, "fetch", "https://e.com", "--profile-id", "agt_p1");
    assert.match(a.stdout, /page text/);
    assert.equal(calls[0].body.agent_id, "agt_p1");
    await cli(base, "scrape", "https://e.com", "--profile-id", "agt_p1");
    assert.equal(calls[1].body.agent_id, "agt_p1");
    const e = await cli(base, "extract", "https://e.com", "--prompt", "title", "--profile-id", "agt_p1");
    assert.equal(calls[2].path, "/v1/quick/extract");
    assert.equal(calls[2].body.agent_id, "agt_p1");
    assert.equal(calls[2].body.prompt, "title");
    assert.match(e.stdout, /"title"/);
    const dir = mkdtempSync(join(tmpdir(), "browsa-cli-"));
    const sf = join(dir, "schema.json");
    writeFileSync(sf, JSON.stringify({ type: "object" }));
    await cli(base, "extract", "https://e.com", "--schema", sf);
    assert.deepEqual(calls[3].body.schema, { type: "object" });
    assert.ok(!("agent_id" in calls[3].body));
  });
});

test("browsa profiles get prints the state and the size when present", async () => {
  await withMock({
    "GET /v1/profiles/agt_p1": { id: "agt_p1", name: "shop", status: "running", state: "closed", storage_bytes: 48000000 },
  }, async (base) => {
    const { stdout } = await cli(base, "profiles", "get", "agt_p1");
    assert.match(stdout, /state: closed/);
    assert.match(stdout, /size: 48\.0 MB/);
  });
  await withMock({ "GET /v1/profiles/agt_p2": { id: "agt_p2", name: "old", status: "running" } }, async (base) => {
    const { stdout } = await cli(base, "profiles", "get", "agt_p2");
    assert.ok(!/state:|size:/.test(stdout));
  });
});
