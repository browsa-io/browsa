// fetch_page against a mocked Browsa API: schema, request body, output, truncation, errors.
import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startMockApi, startMcp } from "./helpers.mjs";

const PAGE = (extra = {}) => ({ url: "https://shop.example/final", http_status: 200, blocked: false, cost_credits: 1, markdown: "# Shop\n\nA Light in the Attic", ...extra });

describe("fetch_page", () => {
  let api, mcp;
  before(async () => {
    api = await startMockApi({
      "POST /v1/quick/scrape": (b) => {
        if (b.url.includes("timeout")) return [408, { code: "WAIT_TIMEOUT", error: "selector #results did not appear within 15000 ms", request_id: "req_1" }];
        if (b.url.includes("bad")) return [400, { code: "BAD_REQUEST", error: "wait_until must be one of fixed, load, stable" }];
        if (b.url.includes("nocredit")) return [402, { code: "INSUFFICIENT_CREDIT", error: "no credits" }];
        if (b.url.includes("blocked")) return PAGE({ blocked: true, http_status: 403, markdown: "" });
        if (b.url.includes("unreach")) return [502, { code: "TARGET_UNREACHABLE", error: "could not load the page" }];
        if (b.url.includes("long")) return PAGE({ markdown: "x".repeat(300) });
        if (b.url.includes("ready")) return PAGE({ ready: { mode: "stable", waited_ms: 1840, deadline_hit: false } });
        if (b.url.includes("cached")) return PAGE({ cache: { hit: true, age_s: 120 } });
        if (b.url.includes("late")) return PAGE({ ready: { mode: "load", waited_ms: 15000, deadline_hit: true } });
        if (b.url.includes("signin")) return PAGE({ blocked: true, markdown: "", error_code: "BLOCKED", challenge: { kind: "login_required" } });
        if (b.url.includes("noagents")) return PAGE({ blocked: true, markdown: "", error_code: "BLOCKED", challenge: { kind: "agents_refused" } });
        if (b.url.includes("empty")) return PAGE({ markdown: "", error_code: "EMPTY_PAGE" });
        if (b.formats[0] === "data") return PAGE({ markdown: undefined, data: { json_ld: [{ name: "Book" }] }, data_truncated: true });
        if (b.formats[0] === "text") return PAGE({ markdown: undefined, text: "plain words" });
        return PAGE();
      },
    });
    mcp = await startMcp(api.url).init();
  });
  after(() => { mcp.kill(); api.close(); });

  test("listed with the wait inputs, annotated, no em dash", async () => {
    const t = (await mcp.tools()).find((x) => x.name === "fetch_page");
    assert.deepEqual(t.inputSchema.required, ["url"]);
    assert.deepEqual(Object.keys(t.inputSchema.properties), ["url", "format", "main_content", "max_age", "wait_ms", "wait_until", "wait_for", "wait_for_response", "scroll", "proxy", "profile", "max_chars"]);
    assert.deepEqual(t.inputSchema.properties.wait_until.enum, ["fixed", "load", "stable", "networkidle"]);
    assert.match(t.description, /untrusted/);
    assert.match(t.description, /missing after a normal fetch/);
    assert.ok(!/—/.test(JSON.stringify(t)));
    assert.equal(typeof t.annotations.readOnlyHint, "boolean");
  });

  test("a plain call sends url and the markdown format, and returns content with the final URL and status", async () => {
    const r = await mcp.call("fetch_page", { url: "https://shop.example/" });
    assert.ok(!r.isError);
    assert.deepEqual(api.last("/v1/quick/scrape").body, { url: "https://shop.example/", formats: ["markdown"] });
    assert.match(r.text, /^ok: https:\/\/shop\.example\/final \(HTTP 200\)\n\n# Shop\n\nA Light in the Attic$/);
  });

  test("every option reaches the request body", async () => {
    const r = await mcp.call("fetch_page", {
      url: "https://shop.example/", format: "text", main_content: true, max_age: 3600, wait_ms: 20000, wait_until: "networkidle",
      wait_for: "#results", wait_for_response: { url_contains: "/api/search", status: 200 }, scroll: 5,
    });
    assert.deepEqual(api.last("/v1/quick/scrape").body, {
      url: "https://shop.example/", formats: ["text"], main_content: true, max_age: 3600, wait_ms: 20000, wait_until: "networkidle",
      wait_for: "#results", wait_for_response: { url_contains: "/api/search", status: 200 }, scroll: 5,
    });
    assert.match(r.text, /plain words$/);
  });

  test("data format returns the embedded JSON and says when it was cut", async () => {
    const r = await mcp.call("fetch_page", { url: "https://shop.example/", format: "data" });
    assert.deepEqual(api.last("/v1/quick/scrape").body.formats, ["data"]);
    assert.match(r.text, /data_truncated/);
    assert.match(r.text, /\{"json_ld":\[\{"name":"Book"\}\]\}$/);
  });

  test("a saved copy says how old it is", async () => {
    const r = await mcp.call("fetch_page", { url: "https://cached.example/", max_age: 0 });
    assert.equal(api.last("/v1/quick/scrape").body.max_age, 0);
    assert.match(r.text, /\ncache: saved copy, 120 s old\n/);
  });

  test("sign-in pages and empty pages say what to do", async () => {
    assert.match((await mcp.call("fetch_page", { url: "https://shop.example/signin" })).text, /^blocked: [\s\S]*needs a sign-in/);
    assert.match((await mcp.call("fetch_page", { url: "https://shop.example/empty" })).text, /^empty: [\s\S]*EMPTY_PAGE/);
  });

  test("a site that does not allow AI agents: stop, never open a browser", async () => {
    const { text } = await mcp.call("fetch_page", { url: "https://shop.example/noagents" });
    assert.match(text, /^blocked: [\s\S]*next: stop here/);
    assert.doesNotMatch(text, /call open/);
  });

  test("proxy none reaches the request body and is in the schema", async () => {
    const t = (await mcp.tools()).find((x) => x.name === "fetch_page");
    assert.match(t.inputSchema.properties.proxy.description, /none/);
    await mcp.call("fetch_page", { url: "https://shop.example/", proxy: { network: "none" } });
    assert.deepEqual(api.last("/v1/quick/scrape").body.proxy, { network: "none" });
  });

  test("ready is shown, and a deadline hit says what to try", async () => {
    const r = await mcp.call("fetch_page", { url: "https://ready.example/", wait_until: "stable" });
    assert.match(r.text, /\nready: stable, waited 1840 ms\n/);
    const late = await mcp.call("fetch_page", { url: "https://late.example/", wait_until: "load" });
    assert.match(late.text, /deadline hit/);
    assert.match(late.text, /next: if content is missing, raise wait_ms/);
  });

  test("long content is cut at max_chars and says how much was left out", async () => {
    const whole = await mcp.call("fetch_page", { url: "https://long.example/" });
    assert.ok(!/truncated/.test(whole.text));
    const cut = await mcp.call("fetch_page", { url: "https://long.example/", max_chars: 100 });
    assert.match(cut.text, /\n\nx{100}\n\n\[truncated, 200 characters omitted; raise max_chars/);
  });

  test("408 WAIT_TIMEOUT names the selector and says what to try next", async () => {
    const r = await mcp.call("fetch_page", { url: "https://timeout.example/", wait_for: "#results" });
    assert.equal(r.isError, true);
    assert.match(r.text, /^error: WAIT_TIMEOUT: selector #results did not appear within 15000 ms\nnext: /);
    assert.match(r.text, /raise wait_ms/);
    assert.match(r.text, /different wait_for selector/);
    assert.match(r.text, /call open and observe in a real browser/);
    assert.match(r.text, /charged as a fetch/);
  });

  test("400, 402, blocked and unreachable each say what to do", async () => {
    assert.match((await mcp.call("fetch_page", { url: "https://bad.example/" })).text, /nothing was charged/);
    assert.match((await mcp.call("fetch_page", { url: "https://nocredit.example/" })).text, /not enough credits; add credits at https:\/\/app\.browsa\.io\/dashboard\/credits/);
    const blocked = await mcp.call("fetch_page", { url: "https://blocked.example/" });
    assert.match(blocked.text, /^blocked: .*\nnext: the site blocked this fetch; call open/);
    const un = await mcp.call("fetch_page", { url: "https://unreach.example/" });
    assert.equal(un.isError, true);
    assert.match(un.text, /next: the page could not be reached/);
    assert.match((await mcp.call("fetch_page", {})).text, /^error: url is required/);
  });
});
