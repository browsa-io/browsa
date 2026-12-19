// browsa doctor. Fake fetch and a local mock server, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { runDoctor } from "../dist/index.js";

const run = promisify(execFile);
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const KEY = "agt_live_secretvalue1234";

function fakeApi({ health = 200, limits = { credits: { balance: 12 }, browser_slots: { limit: 4, used: 1, available: 3 } }, limitsStatus = 200 } = {}) {
  const seen = [];
  const fetch = async (url, init = {}) => {
    const p = new URL(url).pathname;
    seen.push(`${init.method ?? "GET"} ${p}`);
    if (p === "/v1/health") return json({ ok: true }, health);
    if (p === "/v1/limits") return json(limitsStatus === 200 ? limits : { code: "UNAUTHORIZED", error: "bad" }, limitsStatus);
    if (p === "/v1/agents" && init.method === "POST") return json({ id: "agt_d1", cdp_http: "https://cdp.test/api/v1/cdp/d1" }, 201);
    if (p === "/api/v1/cdp/d1/json/version") return json({ webSocketDebuggerUrl: "wss://x" });
    if (p === "/v1/agents/agt_d1" && init.method === "DELETE") return json({});
    return json({ code: "NOT_FOUND", error: "?" }, 404);
  };
  return { fetch, seen };
}

test("doctor: all checks pass, key shows only its last 4 characters, no browser without --browser", async () => {
  const api = fakeApi();
  const r = await runDoctor({ apiKey: KEY, fetch: api.fetch });
  assert.equal(r.failed, false);
  const text = r.lines.join("\n");
  assert.match(text, /OK    API key: present, ends \.\.\.1234/);
  assert.ok(!text.includes(KEY) && !text.includes("secretvalue"));
  assert.match(text, /OK    browser slots: 3 free of 4/);
  assert.ok(!api.seen.some((s) => s.startsWith("POST")));
});

test("doctor --browser creates, checks CDP and closes the browser by its own id", async () => {
  const api = fakeApi();
  const r = await runDoctor({ apiKey: KEY, fetch: api.fetch, browser: true });
  assert.equal(r.failed, false, r.lines.join("\n"));
  assert.ok(api.seen.includes("DELETE /v1/agents/agt_d1"));
  assert.match(r.lines.join("\n"), /OK    close browser: agt_d1/);
});

test("doctor: bad key, no credits and no slots each FAIL with a fix", async () => {
  const bad = await runDoctor({ apiKey: KEY, fetch: fakeApi({ limitsStatus: 401 }).fetch });
  assert.equal(bad.failed, true);
  assert.match(bad.lines.join("\n"), /FAIL  key valid: .*create a new one/);
  const broke = await runDoctor({ apiKey: KEY, fetch: fakeApi({ limits: { credits: { balance: 0 }, browser_slots: { limit: 4, used: 4, available: 0 } } }).fetch });
  assert.match(broke.lines.join("\n"), /FAIL  credits: .*Add credits/);
  assert.match(broke.lines.join("\n"), /FAIL  browser slots: all 4 are in use/);
  const none = await runDoctor({ apiKey: "", fetch: fakeApi().fetch });
  assert.equal(none.failed, true);
  assert.match(none.lines[0], /^FAIL  API key: BROWSA_API_KEY is not set/);
  const odd = await runDoctor({ apiKey: "nope-secret-value", fetch: fakeApi().fetch });
  assert.ok(!odd.lines.join("\n").includes("nope-secret"));
});

test("doctor: unreachable API fails with the network fix", async () => {
  const r = await runDoctor({ apiKey: KEY, fetch: async () => { throw new Error("getaddrinfo ENOTFOUND"); } });
  assert.equal(r.failed, true);
  assert.match(r.lines.join("\n"), /FAIL  API reachable: no answer/);
});

test("browsa doctor exits 0 when all is well and 1 on a FAIL; never prints the key", async () => {
  async function withApi(limits, fn) {
    const srv = http.createServer((req, res) => {
      const p = new URL(req.url, "http://x").pathname;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(p === "/v1/limits" ? limits : { ok: true }));
    });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    try { return await fn(`http://127.0.0.1:${srv.address().port}`); } finally { srv.close(); }
  }
  const cli = (base) => run("node", ["dist/cli.js", "doctor", "--base", base], { env: { ...process.env, BROWSA_API_KEY: KEY } });
  await withApi({ credits: { balance: 5 }, browser_slots: { limit: 2, used: 0, available: 2 } }, async (base) => {
    const { stdout } = await cli(base);
    assert.match(stdout, /OK    credits: 5 left/);
    assert.ok(!stdout.includes(KEY));
  });
  await withApi({ credits: { balance: 0 }, browser_slots: { limit: 2, used: 0, available: 2 } }, async (base) => {
    await assert.rejects(cli(base), (e) => e.code === 1 && /FAIL  credits/.test(e.stdout) && !e.stdout.includes(KEY));
  });
});
