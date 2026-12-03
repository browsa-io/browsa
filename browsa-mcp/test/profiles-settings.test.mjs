// Profiles group, 0.13.0 (delete_extension and zip_path in 0.13.1): settings on update_profile, timezone and languages, startup,
// cookies export and import, extensions.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startMockApi, startMcp } from "./helpers.mjs";

const wrap = (m) => {
  const call = m.call.bind(m);
  m.call = async (n, a) => {
    const r = await call(n, a);
    let body; try { body = JSON.parse(r.text); } catch { body = undefined; }
    return { ...r, body };
  };
  return m;
};

const routes = {
  "PATCH /v1/profiles/agt_p1": () => ({ id: "agt_p1", name: "s", status: "running", timezone: "Europe/Berlin", languages: ["de-DE", "de"], startup: "restore", extensions: [{ id: "e1", name: "uBlock" }], last_tabs: ["https://a.example/"] }),
  "PATCH /v1/profiles/agt_os": () => [400, { code: "SETTING_FIXED", error: "os_type is fixed" }],
  "POST /v1/profiles": () => [201, { id: "agt_p9", status: "running", cdp_http: "https://cdp/n" }],
  "GET /v1/profiles/agt_p1/cookies": () => ({ cookies: [{ name: "sid", value: "x", domain: ".example.com" }], count: 1 }),
  "GET /v1/profiles/agt_none/cookies": () => [409, { code: "NO_OPEN_SESSION", error: "open it first" }],
  "POST /v1/profiles/agt_p1/cookies": () => ({ imported: 1, skipped: [{ index: 1, name: "old", reason: "expired" }] }),
  "GET /v1/extensions": () => ({ extensions: [{ id: "e1", name: "uBlock", version: "1" }] }),
  "POST /v1/extensions": () => [201, { id: "e2", name: "Added" }],
  "DELETE /v1/extensions/e2": () => ({}),
  "DELETE /v1/extensions/gone": () => [404, { code: "EXTENSION_NOT_FOUND", error: "no such extension" }],
};

describe("profiles group, settings, cookies and extensions", () => {
  let api, mcp;
  before(async () => {
    api = await startMockApi(routes);
    mcp = wrap(startMcp(api.url, { BROWSA_MCP_TOOLS: "profiles" }));
    await mcp.init();
  });
  after(() => { mcp?.kill(); api?.close(); });

  test("the four new tools are listed and annotated", async () => {
    const { result } = await mcp.rpc("tools/list", {});
    const by = Object.fromEntries(result.tools.map((t) => [t.name, t.annotations]));
    for (const n of ["profile_cookies", "import_profile_cookies", "list_extensions", "add_extension", "delete_extension"]) assert.ok(by[n], n);
    assert.equal(by.profile_cookies.readOnlyHint, true);
    assert.equal(by.import_profile_cookies.readOnlyHint, false);
    assert.equal(by.list_extensions.readOnlyHint, true);
  });

  test("update_profile sends the settings with their API names", async () => {
    const r = await mcp.call("update_profile", {
      profile_id: "agt_p1", start_page: "https://e.com", screen_resolution: "1440x900", webrtc_mode: "masked",
      timezone: "Europe/Berlin", languages: ["de-DE", "de"], startup: "restore", extensions: ["e1"], captcha: "off",
    });
    assert.equal(r.isError, false);
    assert.equal(r.body.timezone, "Europe/Berlin");
    assert.deepEqual(r.body.last_tabs, ["https://a.example/"]);
    assert.deepEqual(api.last("/v1/profiles/agt_p1").body, {
      initial_url: "https://e.com", screen_resolution: "1440x900", webrtc_mode: "masked", captcha: "off",
      timezone: "Europe/Berlin", startup: "restore", languages: ["de-DE", "de"], extensions: ["e1"],
    });
    await mcp.call("update_profile", { profile_id: "agt_p1", languages: [], extensions: [] });
    assert.deepEqual(api.last("/v1/profiles/agt_p1").body, { languages: [], extensions: [] });
  });

  test("SETTING_FIXED keeps its code", async () => {
    const r = await mcp.call("update_profile", { profile_id: "agt_os", name: "x" });
    assert.equal(r.isError, true);
    assert.equal(r.body.code, "SETTING_FIXED");
  });

  test("create_profile passes timezone, languages, startup and extensions", async () => {
    await mcp.call("create_profile", { name: "n", timezone: "auto", languages: ["en-US", "en"], startup: "restore", extensions: ["e1"] });
    assert.deepEqual(api.last("/v1/profiles").body, { name: "n", timezone: "auto", languages: ["en-US", "en"], startup: "restore", extensions: ["e1"] });
  });

  test("profile_cookies reads, with a domain filter; NO_OPEN_SESSION keeps its code", async () => {
    const r = await mcp.call("profile_cookies", { profile_id: "agt_p1", domain: "example.com" });
    assert.equal(r.body.count, 1);
    assert.deepEqual(api.calls.findLast((x) => x.path === "/v1/profiles/agt_p1/cookies").query, { domain: "example.com" });
    const e = await mcp.call("profile_cookies", { profile_id: "agt_none" });
    assert.equal(e.body.code, "NO_OPEN_SESSION");
  });

  test("import_profile_cookies takes a list or netscape text, not both", async () => {
    const list = [{ name: "sid", value: "a", domain: ".example.com" }];
    const r = await mcp.call("import_profile_cookies", { profile_id: "agt_p1", cookies: list });
    assert.equal(r.body.imported, 1);
    assert.equal(r.body.skipped[0].reason, "expired");
    assert.deepEqual(api.last("/v1/profiles/agt_p1/cookies").body, { cookies: list });
    await mcp.call("import_profile_cookies", { profile_id: "agt_p1", netscape: ".example.com\tTRUE\t/\tTRUE\t0\tsid\tabc\n" });
    assert.deepEqual(api.last("/v1/profiles/agt_p1/cookies").body, { format: "netscape", text: ".example.com\tTRUE\t/\tTRUE\t0\tsid\tabc\n" });
    assert.equal((await mcp.call("import_profile_cookies", { profile_id: "agt_p1" })).isError, true);
    assert.equal((await mcp.call("import_profile_cookies", { profile_id: "agt_p1", cookies: list, netscape: "x" })).isError, true);
  });

  test("list_extensions and add_extension", async () => {
    const r = await mcp.call("list_extensions", {});
    assert.equal(r.body.extensions[0].id, "e1");
    const a = await mcp.call("add_extension", { store_url: "https://chromewebstore.google.com/detail/x/abc" });
    assert.equal(a.body.id, "e2");
    assert.deepEqual(api.last("/v1/extensions").body, { store_url: "https://chromewebstore.google.com/detail/x/abc" });
    assert.equal((await mcp.call("add_extension", {})).isError, true);
  });

  test("add_extension from a zip, and its errors", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ext-"));
    try {
      const zip = join(dir, "dark.zip");
      writeFileSync(zip, Buffer.from("PK\x03\x04 test zip"));
      const a = await mcp.call("add_extension", { zip_path: zip });
      assert.equal(a.body.id, "e2");
      const call = api.last("/v1/extensions");
      assert.match(call.headers["content-type"], /^multipart\/form-data; boundary=/);
      assert.match(String(call.body), /name="file"; filename="dark\.zip"/);
      assert.equal((await mcp.call("add_extension", { zip_path: join(dir, "missing.zip") })).isError, true);
      const txt = join(dir, "a.txt"); writeFileSync(txt, "x");
      assert.match((await mcp.call("add_extension", { zip_path: txt })).text, /\.zip/);
      const empty = join(dir, "e.zip"); writeFileSync(empty, "");
      assert.equal((await mcp.call("add_extension", { zip_path: empty })).isError, true);
      const big = join(dir, "big.zip"); writeFileSync(big, Buffer.alloc(20 * 1024 * 1024 + 1));
      assert.match((await mcp.call("add_extension", { zip_path: big })).text, /20 MB/);
      assert.equal((await mcp.call("add_extension", { zip_path: zip, store_url: "https://x" })).isError, true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("delete_extension", async () => {
    const r = await mcp.call("delete_extension", { extension_id: "e2" });
    assert.deepEqual(r.body, { deleted: "e2" });
    assert.equal((await mcp.call("delete_extension", {})).isError, true);
    const nf = await mcp.call("delete_extension", { extension_id: "gone" });
    assert.equal(nf.isError, true);
    assert.match(nf.text, /no such extension/);
  });
});
