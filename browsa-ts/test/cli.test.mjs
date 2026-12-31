// CLI tests: run dist/cli.js against a local mock of the API (no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

async function withMock(routes, fn) {
  const srv = http.createServer((req, res) => {
    const body = routes[`${req.method} ${new URL(req.url, "http://x").pathname}`];
    res.writeHead(body ? 200 : 404, { "content-type": "application/json" });
    res.end(JSON.stringify(body ?? { code: "NOT_FOUND", error: "no mock" }));
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  try {
    return await fn(`http://127.0.0.1:${srv.address().port}`);
  } finally {
    srv.close();
  }
}

const cli = (base, ...args) =>
  run("node", ["dist/cli.js", ...args, "--base", base], { env: { ...process.env, BROWSA_API_KEY: "agt_test_cli" } });

test("identities lists saved profiles only, with full ids", async () => {
  await withMock({
    "GET /v1/agents": { agents: [
      { id: "agt_burner_0001", mode: "burner", status: "failed", options: { os_type: "OS_TYPE_MACOS" } },
      { id: "agt_persist_0001", mode: "persistent", status: "running", persona: "shopper", trust_score: 870 },
    ] },
  }, async (base) => {
    const { stdout } = await cli(base, "identities");
    assert.equal(stdout.trim(), "agt_persist_0001  shopper  running  trust=870");
  });
});

test("empty lists say so instead of printing nothing", async () => {
  await withMock({
    "GET /v1/agents": { agents: [{ id: "agt_b", mode: "burner", status: "destroyed" }] },
    "GET /v1/webhooks": { webhooks: [] },
    "GET /v1/llm-keys": { llm_keys: [] },
  }, async (base) => {
    assert.equal((await cli(base, "identities")).stdout.trim(), "no saved profiles");
    assert.equal((await cli(base, "webhooks")).stdout.trim(), "no webhooks");
    assert.match((await cli(base, "llm-keys")).stdout, /^no saved LLM keys/);
  });
});

// Like withMock, but records each request and answers from a function.
async function withRecordingMock(answer, fn) {
  const calls = [];
  const srv = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      const path = new URL(req.url, "http://x").pathname;
      calls.push({ method: req.method, path, body: raw ? JSON.parse(raw) : undefined });
      const body = answer(req.method, path);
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

// No LLM env defaults from the machine running the tests.
const cleanEnv = () => {
  const env = { ...process.env, BROWSA_API_KEY: "agt_test_cli" };
  for (const k of ["BROWSA_LLM", "BROWSA_LLM_API_KEY", "BROWSA_LLM_KEY_ID"]) delete env[k];
  return env;
};

test("run --llm <tier> --reasoning sends both and prints the llm line", async () => {
  await withRecordingMock((method, path) => {
    if (method === "POST" && path === "/v1/tasks") return { id: "j1", status: "queued", kind: "task" };
    if (method === "GET" && path === "/v1/jobs/j1") {
      return {
        id: "j1", status: "completed", kind: "task", step_count: 2, progress_total: 25,
        result: {
          final_result: "done", llm_tier: "browsa-smart", reasoning: "high", llm_cost_usd: null,
          usage: { input_tokens: 1200, output_tokens: 300, cache_read_tokens: 0, cache_write_tokens: 0, requests: 4 },
        },
      };
    }
  }, async (base, calls) => {
    const { stdout } = await run("node",
      ["dist/cli.js", "run", "do it", "--llm", "browsa-smart", "--reasoning", "high", "--base", base], { env: cleanEnv() });
    const post = calls.find((c) => c.method === "POST");
    assert.equal(post.body.llm, "browsa-smart");
    assert.equal(post.body.reasoning, "high");
    assert.equal("llm_api_key" in post.body, false);
    assert.match(stdout, /^llm: tier=browsa-smart · reasoning=high · tokens in=1200 out=300 · requests=4$/m);
    assert.match(stdout, /--- result ---\ndone/);

    // Without the flag nothing is sent.
    await run("node", ["dist/cli.js", "run", "do it", "--llm", "browsa", "--base", base], { env: cleanEnv() });
    const second = calls.filter((c) => c.method === "POST").at(-1);
    assert.equal(second.body.llm, "browsa");
    assert.equal("reasoning" in second.body, false);
  });
});

test("run prints no llm line for a job without usage, tier or reasoning", async () => {
  await withRecordingMock((method, path) => {
    if (method === "POST" && path === "/v1/tasks") return { id: "j1", status: "queued", kind: "task" };
    if (method === "GET" && path === "/v1/jobs/j1") {
      return { id: "j1", status: "completed", kind: "task", result: { final_result: "done" } };
    }
  }, async (base) => {
    const { stdout } = await run("node", ["dist/cli.js", "run", "do it", "--base", base], { env: cleanEnv() });
    assert.ok(!/^llm:/m.test(stdout));
    assert.match(stdout, /--- result ---\ndone/);
  });
});

test("models lists the hosted tiers and own-key providers", async () => {
  const models = {
    hosted: [
      { id: "browsa", model: "model-a", fallback_models: ["model-b"], reasoning: "low", credits_per_task: 5, default: true },
      { id: "browsa-fast", model: "model-c", fallback_models: [], reasoning: null, credits_per_task: 5 },
    ],
    own_key: { providers: ["anthropic", "openai_compatible"], default_models: { anthropic: "a-model" } },
  };
  await withMock({ "GET /v1/models": models }, async (base) => {
    const { stdout } = await cli(base, "models");
    assert.equal(stdout.trim(), [
      "browsa  model-a  reasoning=low  +5 credits/task  [default]",
      "browsa-fast  model-c  reasoning=default  +5 credits/task",
      "",
      "own key:",
      "  anthropic  a-model",
      "  openai_compatible  (name the model with --llm)",
    ].join("\n"));
    assert.deepEqual(JSON.parse((await cli(base, "models", "--json")).stdout), models);
  });
});

test("--version prints the package version and needs no key", async () => {
  const env = { ...process.env };
  delete env.BROWSA_API_KEY;
  const { version } = JSON.parse(await (await import("node:fs/promises")).readFile(new URL("../package.json", import.meta.url), "utf-8"));
  for (const flag of ["--version", "-v", "version"]) {
    const { stdout } = await run("node", ["dist/cli.js", flag], { env });
    assert.equal(stdout.trim(), version);
  }
});

test("a missing key names the variable and where to create a key", async () => {
  const env = { ...process.env };
  delete env.BROWSA_API_KEY;
  await assert.rejects(run("node", ["dist/cli.js", "credits"], { env }), (e) => {
    assert.equal(e.code, 2);
    assert.match(e.stderr, /BROWSA_API_KEY is not set\. Create a key at https:\/\/app\.browsa\.io\/dashboard\/keys/);
    return true;
  });
});

test("help has no em dashes", async () => {
  const { stdout } = await run("node", ["dist/cli.js", "--help"]);
  assert.match(stdout, /^browsa: real browsers for AI agents/);
  assert.ok(!stdout.includes("—"));
});

// ── fetch and browser commands ───────────────────────────────────────

const cliEnv = (base, ...args) =>
  run("node", ["dist/cli.js", ...args, "--base", base], { env: cleanEnv() });
const fails = async (base, ...args) => {
  try { await cliEnv(base, ...args); } catch (e) { return e; }
  assert.fail("expected a non-zero exit");
};

test("fetch prints only the markdown and sends formats and wait_ms", async () => {
  await withRecordingMock((m, p) => (m === "POST" && p === "/v1/quick/scrape" ? { url: "https://e.x/", markdown: "# Hi", html: "<h1>Hi</h1>", text: "Hi" } : null), async (base, calls) => {
    const { stdout } = await cliEnv(base, "fetch", "https://e.x/", "--wait-ms", "500");
    assert.equal(stdout, "# Hi\n");
    assert.deepEqual(calls[0].body, { url: "https://e.x/", formats: ["markdown"], wait_ms: 500 });
    const t = await cliEnv(base, "fetch", "https://e.x/", "--format", "text");
    assert.equal(t.stdout, "Hi\n");
    assert.deepEqual(calls[1].body.formats, ["text"]);
  });
});

test("fetch --format data prints the embedded JSON and warns when it was cut", async () => {
  await withRecordingMock((m, p) => (m === "POST" && p === "/v1/quick/scrape" ? { url: "https://e.x/", data: { json_ld: [1] }, data_truncated: true } : null), async (base, calls) => {
    const { stdout, stderr } = await cliEnv(base, "fetch", "https://e.x/", "--format", "data");
    assert.deepEqual(calls[0].body.formats, ["data"]);
    assert.deepEqual(JSON.parse(stdout), { json_ld: [1] });
    assert.match(stderr, /cut at 2 MB/);
  });
});

test("fetch sends --wait-until and --wait-for", async () => {
  await withRecordingMock((m, p) => (m === "POST" && p === "/v1/quick/scrape" ? { url: "https://e.x/", markdown: "# Hi" } : null), async (base, calls) => {
    await cliEnv(base, "fetch", "https://e.x/", "--wait-until", "stable", "--wait-for", "#results");
    assert.deepEqual(calls[0].body, { url: "https://e.x/", formats: ["markdown"], wait_until: "stable", wait_for: "#results" });
    // networkidle is the API's other name for stable: passed through as sent.
    await cliEnv(base, "fetch", "https://e.x/", "--wait-until", "networkidle");
    assert.equal(calls[1].body.wait_until, "networkidle");
    assert.equal((await fails(base, "fetch", "https://e.x/", "--wait-until", "soon")).code, 2);
    assert.equal((await fails(base, "fetch", "https://e.x/", "--wait-for")).code, 2);
  });
});

test("fetch sends --scroll and reports scrolled on stderr", async () => {
  await withRecordingMock((m, p) => (m === "POST" && p === "/v1/quick/scrape" ? { url: "https://e.x/", markdown: "# Hi", scrolled: 3 } : null), async (base, calls) => {
    const { stdout, stderr } = await cliEnv(base, "fetch", "https://e.x/", "--scroll", "5");
    assert.deepEqual(calls[0].body, { url: "https://e.x/", formats: ["markdown"], scroll: 5 });
    assert.equal(stdout, "# Hi\n");
    assert.match(stderr, /scrolled: 3/);
    for (const bad of [["--scroll"], ["--scroll", "21"], ["--scroll", "-1"], ["--scroll", "1.5"], ["--scroll", "x"]]) {
      assert.equal((await fails(base, "fetch", "https://e.x/", ...bad)).code, 2, bad.join(" "));
    }
    assert.equal(calls.length, 1);
  });
});

test("fetch --out writes a file and --json prints the response", async () => {
  const { mkdtempSync, readFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const file = join(mkdtempSync(join(tmpdir(), "browsa-cli-")), "page.md");
  await withMock({ "POST /v1/quick/scrape": { url: "https://e.x/", markdown: "# Hi" } }, async (base) => {
    const w = await cliEnv(base, "fetch", "https://e.x/", "--out", file);
    assert.equal(w.stdout, "");
    assert.equal(readFileSync(file, "utf8"), "# Hi");
    const j = await cliEnv(base, "fetch", "https://e.x/", "--json");
    assert.equal(JSON.parse(j.stdout).markdown, "# Hi");
  });
});

test("fetch rejects bad arguments, blocked pages and API errors", async () => {
  await withMock({ "POST /v1/quick/scrape": { blocked: true, error_code: "BLOCKED", error_message: "wall page" } }, async (base) => {
    assert.equal((await fails(base, "fetch")).code, 2);
    assert.equal((await fails(base, "fetch", "https://e.x/", "--format", "pdf")).code, 2);
    assert.equal((await fails(base, "fetch", "https://e.x/", "--wait-ms", "abc")).code, 2);
    const blocked = await fails(base, "fetch", "https://e.x/");
    assert.equal(blocked.code, 1);
    assert.match(blocked.stderr, /^error: wall page \(BLOCKED\)\n/);
  });
  await withMock({}, async (base) => {
    const e = await fails(base, "fetch", "https://e.x/");
    assert.equal(e.code, 1);
    assert.equal(e.stdout, "");
    assert.match(e.stderr, /^error: no mock/);
  });
});

test("browser create prints id, connect and live; --ttl sends seconds", async () => {
  await withRecordingMock((m, p) => (m === "POST" && p === "/v1/agents" ? { id: "agt_1", cdp_url: "wss://x/ws/page/p1", live_url: "https://live/x" } : null), async (base, calls) => {
    const { stdout } = await cliEnv(base, "browser", "create", "--ttl", "600");
    assert.equal(stdout, "id: agt_1\nconnect: wss://x/ws/page/p1\nlive: https://live/x\n");
    assert.equal(calls[0].body.ttl, "600s");
    const j = await cliEnv(base, "browser", "create", "--json");
    assert.equal(JSON.parse(j.stdout).id, "agt_1");
  });
  await withMock({}, async (base) => {
    assert.equal((await fails(base, "browser", "create", "--ttl", "soon")).code, 2);
    assert.equal((await fails(base, "browser", "create")).code, 1);
  });
});

test("browser list, get and stop", async () => {
  await withRecordingMock((m, p) => {
    if (m === "GET" && p === "/v1/agents") return { agents: [{ id: "agt_1", status: "running", mode: "burner", expires_at: "2026-12-01T00:00:00Z" }] };
    if (m === "GET" && p === "/v1/agents/agt_1") return { id: "agt_1", status: "running", live_url: "https://live/x" };
    if (m === "DELETE" && p === "/v1/agents/agt_1") return { ok: true };
    return null;
  }, async (base, calls) => {
    assert.equal((await cliEnv(base, "browser", "list")).stdout.trim(), "agt_1  running  burner  2026-12-01T00:00:00Z");
    assert.equal(JSON.parse((await cliEnv(base, "browser", "list", "--json")).stdout)[0].id, "agt_1");
    assert.equal((await cliEnv(base, "browser", "get", "agt_1")).stdout, "id: agt_1\nstatus: running\nlive: https://live/x\n");
    assert.equal(JSON.parse((await cliEnv(base, "browser", "get", "agt_1", "--json")).stdout).status, "running");
    assert.equal((await cliEnv(base, "browser", "stop", "agt_1")).stdout.trim(), "stopped agt_1");
    assert.equal(calls.at(-1).method, "DELETE");
    assert.equal(JSON.parse((await cliEnv(base, "browser", "stop", "agt_1", "--json")).stdout).stopped, true);
    assert.equal((await fails(base, "browser", "get")).code, 2);
    assert.equal((await fails(base, "browser", "stop")).code, 2);
    assert.equal((await fails(base, "browser")).code, 2);
    assert.equal((await fails(base, "browser", "get", "agt_nope")).code, 1);
    assert.equal((await fails(base, "browser", "stop", "agt_nope")).code, 1);
  });
});

test("browser observe prints the page text; act passes the parsed action", async () => {
  await withRecordingMock((m, p) => {
    if (m === "POST" && p === "/v1/agents/agt_1/observe") return { text: '[1] button "Go"', state: "ok", url: "https://e.x/", title: "T", tab: "t1", session: "s1", ids_reset: true };
    if (m === "POST" && p === "/v1/agents/agt_1/act") return { status: "ok", text: "navigated", session: "s1" };
    return null;
  }, async (base, calls) => {
    assert.equal((await cliEnv(base, "browser", "observe", "agt_1")).stdout, '[1] button "Go"\n');
    assert.equal(JSON.parse((await cliEnv(base, "browser", "observe", "agt_1", "--json")).stdout).title, "T");
    const a = await cliEnv(base, "browser", "act", "agt_1", '{"action":"click","id":1}');
    assert.equal(a.stdout, "status: ok\nnavigated\n");
    const sent = calls.filter((c) => c.path.endsWith("/act"))[0].body;
    assert.equal(sent.action, "click");
    assert.equal(sent.id, 1);
    assert.equal(JSON.parse((await cliEnv(base, "browser", "act", "agt_1", '{"action":"click","id":1}', "--json")).stdout).status, "ok");
    assert.equal((await fails(base, "browser", "observe")).code, 2);
    assert.equal((await fails(base, "browser", "act", "agt_1")).code, 2);
    assert.equal((await fails(base, "browser", "act", "agt_1", "{nope")).code, 2);
    assert.equal((await fails(base, "browser", "act", "agt_1", "[1]")).code, 2);
    assert.equal((await fails(base, "browser", "observe", "agt_bad")).code, 1);
  });
});

test("help lists the fetch and browser commands", async () => {
  const { stdout } = await run("node", ["dist/cli.js", "--help"]);
  assert.match(stdout, /browsa fetch <url>/);
  assert.match(stdout, /browsa browser act <id>/);
  assert.doesNotMatch(stdout, /Chromium/);
  // A saved profile's id is agt_..., not a uuid (QA P3-13).
  assert.match(stdout, /--profile-id <profile id>/);
  assert.doesNotMatch(stdout, /--profile-id <uuid>/);
});
