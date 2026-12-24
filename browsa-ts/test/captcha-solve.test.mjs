// In-browser captcha solve (POST /v1/agents/{id}/captcha/solve and /v1/profiles/{id}/captcha/solve):
// paths, bodies, error mapping against a mocked fetch, and the CLI against a local mock server.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { Client, APIError, HeldByHumanError } from "../dist/index.js";

const run = promisify(execFile);
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const SOLVED = { ok: true, kind: "turnstile", rounds: 1, seconds: 4.2, puzzle: false, charged_usd: "0.008" };

function recorder(answer) {
  const seen = [];
  const c = new Client({
    apiKey: "agt_live_test",
    fetch: async (url, init) => {
      seen.push({ method: init.method, path: new URL(url).pathname, body: init.body ? JSON.parse(init.body) : null });
      return answer();
    },
  });
  return { c, seen };
}

test("solveCaptcha and solveProfileCaptcha post the type (or nothing) to the right routes", async () => {
  const { c, seen } = recorder(() => json(SOLVED));
  const r = await c.solveCaptcha("agt_1", { type: "turnstile" });
  assert.equal(r.ok, true);
  assert.equal(r.charged_usd, "0.008");
  await c.solveCaptcha("agt_1");
  await c.solveProfileCaptcha("agt_p1", { type: "hcaptcha" });
  await c.solveProfileCaptcha("agt_p1");
  assert.deepEqual(seen.map((s) => [s.method, s.path, s.body]), [
    ["POST", "/v1/agents/agt_1/captcha/solve", { type: "turnstile" }],
    ["POST", "/v1/agents/agt_1/captcha/solve", {}],
    ["POST", "/v1/profiles/agt_p1/captcha/solve", { type: "hcaptcha" }],
    ["POST", "/v1/profiles/agt_p1/captcha/solve", {}],
  ]);
});

test("a miss is ok:false with a reason, not a throw", async () => {
  const { c } = recorder(() => json({ ok: false, kind: "", reason: "no_widget", message: "no captcha on the page", rounds: 0, seconds: 0.4, puzzle: false, charged_usd: "0.000" }));
  const r = await c.solveCaptcha("agt_1");
  assert.deepEqual([r.ok, r.reason, r.charged_usd], [false, "no_widget", "0.000"]);
});

test("solve errors: HELD_BY_HUMAN, CAPTCHA_BUSY, INVALID_CAPTCHA_TYPE, AGENT_NOT_RUNNING", async () => {
  const fail = (status, body) => new Client({ apiKey: "agt_live_test", fetch: async () => json(body, status) });
  await assert.rejects(() => fail(409, { error: "held", code: "HELD_BY_HUMAN", retry_after_s: 7 }).solveCaptcha("a"),
    (e) => e instanceof HeldByHumanError && e.retryAfterS === 7);
  await assert.rejects(() => fail(409, { error: "busy", code: "CAPTCHA_BUSY" }).solveProfileCaptcha("p"),
    (e) => e instanceof APIError && e.code === "CAPTCHA_BUSY" && e.status === 409);
  await assert.rejects(() => fail(400, { error: "bad type", code: "INVALID_CAPTCHA_TYPE", allowed_types: ["turnstile"] }).solveCaptcha("a", { type: "x" }),
    (e) => e instanceof APIError && e.code === "INVALID_CAPTCHA_TYPE" && e.body.allowed_types[0] === "turnstile");
  await assert.rejects(() => fail(409, { error: "not running", code: "AGENT_NOT_RUNNING" }).solveProfileCaptcha("p"),
    (e) => e instanceof APIError && e.code === "AGENT_NOT_RUNNING");
});

test("browsa browser captcha and browsa profiles captcha", async () => {
  const calls = [];
  const srv = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; });
    req.on("end", () => {
      calls.push([req.method, req.url, raw ? JSON.parse(raw) : null]);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(SOLVED));
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const cli = (...a) => run("node", ["dist/cli.js", ...a, "--base", base], { env: { ...process.env, BROWSA_API_KEY: "agt_test_cli" } });
  try {
    assert.match((await cli("browser", "captcha", "agt_1", "--type", "turnstile")).stdout, /solved: turnstile in 4.2s, charged \$0.008/);
    assert.match((await cli("profiles", "captcha", "agt_p1")).stdout, /solved: turnstile/);
    assert.equal(JSON.parse((await cli("profiles", "captcha", "agt_p1", "--json")).stdout).ok, true);
  } finally { srv.close(); }
  assert.deepEqual(calls.slice(0, 2), [
    ["POST", "/v1/agents/agt_1/captcha/solve", { type: "turnstile" }],
    ["POST", "/v1/profiles/agt_p1/captcha/solve", {}],
  ]);
});
