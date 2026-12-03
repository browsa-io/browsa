// Saved-profile settings (0.12.0): edit after creation, timezone and languages, startup,
// cookies, extensions. Mocked HTTP only.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Client, ProfileError, PROFILE_ERROR_CODES } from "../dist/index.js";

const run = promisify(execFile);
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function recorder(answer) {
  const seen = [];
  const c = new Client({
    apiKey: "agt_live_test",
    fetch: async (url, init) => {
      const u = new URL(url);
      seen.push({ method: init.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body: typeof init.body === "string" ? JSON.parse(init.body) : init.body ?? null, headers: init.headers });
      return answer(init.method, u.pathname);
    },
  });
  return { c, seen };
}

test("createProfile sends timezone, languages, startup and extensions", async () => {
  const { c, seen } = recorder(() => json({ id: "agt_p1" }, 201));
  await c.createProfile({ name: "x", timezone: "America/Chicago", languages: ["fr-FR", "fr", "en"], startup: "restore", extensions: ["e1"] });
  assert.deepEqual(seen[0].body, { name: "x", timezone: "America/Chicago", languages: ["fr-FR", "fr", "en"], startup: "restore", extensions: ["e1"] });
});

test("updateProfile sends the launch settings with their wire names", async () => {
  const { c, seen } = recorder(() => json({ id: "agt_p1", timezone: "Europe/Berlin", last_tabs: ["https://a.example/"] }));
  const p = await c.updateProfile("agt_p1", {
    initialUrl: "https://e.com", screenResolution: "1440x900", webrtcMode: "masked", geolocationMode: "allow",
    geolocationData: "52.52,13.40", mediaDevicesMode: "real", portScanProtection: "masked", captcha: "off",
    timezone: "Europe/Berlin", languages: ["de-DE", "de", "en"], startup: "restore", extensions: [],
  });
  assert.equal(p.timezone, "Europe/Berlin");
  assert.deepEqual(p.last_tabs, ["https://a.example/"]);
  assert.deepEqual(seen[0].body, {
    initial_url: "https://e.com", screen_resolution: "1440x900", webrtc_mode: "masked", geolocation_mode: "allow",
    geolocation_data: "52.52,13.40", media_devices_mode: "real", port_scan_protection: "masked", captcha: "off",
    timezone: "Europe/Berlin", languages: ["de-DE", "de", "en"], startup: "restore", extensions: [],
  });
  await c.updateProfile("agt_p1", { timezone: "auto", languages: "auto" });
  assert.deepEqual(seen[1].body, { timezone: "auto", languages: "auto" });
});

test("the new conflict codes are ProfileErrors", async () => {
  for (const code of ["SETTING_FIXED", "EXTENSION_NOT_FOUND", "EXTENSION_LIMIT"]) assert.ok(PROFILE_ERROR_CODES.includes(code));
  const { c } = recorder(() => json({ code: "SETTING_FIXED", error: "os_type is fixed" }, 400));
  await assert.rejects(c.updateProfile("agt_p1", { name: "x", ...{ os_type: "OS_TYPE_LINUX" } }), (e) => e instanceof ProfileError && e.code === "SETTING_FIXED" && e.status === 400);
});

test("profileCookies reads with a domain filter", async () => {
  const { c, seen } = recorder(() => json({ cookies: [{ name: "sid", value: "1", domain: ".example.com" }], count: 1 }));
  const r = await c.profileCookies("agt_p1", { domain: "example.com" });
  assert.equal(r.count, 1);
  assert.equal(r.cookies[0].name, "sid");
  assert.equal(seen[0].path, "/v1/profiles/agt_p1/cookies");
  assert.deepEqual(seen[0].query, { domain: "example.com" });
  await c.profileCookies("agt_p1");
  assert.deepEqual(seen[1].query, {});
});

test("importProfileCookies sends a list or Netscape text, and returns skipped", async () => {
  const { c, seen } = recorder(() => json({ imported: 1, skipped: [{ index: 1, name: "old", reason: "expired" }] }));
  const list = [{ name: "sid", value: "a", domain: ".example.com", same_site: "lax", http_only: true }];
  const r = await c.importProfileCookies("agt_p1", list);
  assert.equal(r.imported, 1);
  assert.deepEqual(r.skipped, [{ index: 1, name: "old", reason: "expired" }]);
  assert.deepEqual(seen[0].body, { cookies: list });
  await c.importProfileCookies("agt_p1", ".example.com\tTRUE\t/\tTRUE\t1798761600\tsid\tabc\n");
  assert.deepEqual(seen[1].body, { format: "netscape", text: ".example.com\tTRUE\t/\tTRUE\t1798761600\tsid\tabc\n" });
  assert.equal(seen[1].method, "POST");
  assert.equal(seen[1].path, "/v1/profiles/agt_p1/cookies");
});

test("extensions: list, add from the store, add a zip, delete", async () => {
  const { c, seen } = recorder((m) => {
    if (m === "DELETE") return new Response(null, { status: 204 });
    if (m === "GET") return json({ extensions: [{ id: "e1", name: "uBlock", version: "1" }] });
    return json({ id: "e2", name: "x" }, 201);
  });
  assert.deepEqual((await c.listExtensions()).map((e) => e.id), ["e1"]);
  await c.addExtension({ storeUrl: "https://chromewebstore.google.com/detail/x/abc" });
  assert.deepEqual(seen[1].body, { store_url: "https://chromewebstore.google.com/detail/x/abc" });
  await c.addExtension({ file: new Blob(["zipbytes"]), filename: "x.zip" });
  assert.ok(seen[2].body instanceof FormData);
  assert.equal(seen[2].body.get("file").name, "x.zip");
  assert.equal(seen[2].headers["Content-Type"], undefined);
  await c.deleteExtension("e1");
  assert.deepEqual(seen.map((s) => [s.method, s.path]).slice(0, 4), [["GET", "/v1/extensions"], ["POST", "/v1/extensions"], ["POST", "/v1/extensions"], ["DELETE", "/v1/extensions/e1"]]);
});

function withRecordingMock(answer, fn) {
  const calls = [];
  const srv = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; });
    req.on("end", () => {
      const u = new URL(req.url, "http://x");
      calls.push({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body: raw ? JSON.parse(raw) : undefined });
      const body = answer(req.method, u.pathname);
      res.writeHead(body ? 200 : 404, { "content-type": "application/json" });
      res.end(JSON.stringify(body ?? { code: "NOT_FOUND", error: "no mock" }));
    });
  });
  return new Promise((r) => srv.listen(0, "127.0.0.1", r)).then(async () => {
    try { return await fn(`http://127.0.0.1:${srv.address().port}`, calls); } finally { srv.close(); }
  });
}
const cli = (base, ...args) => run("node", ["dist/cli.js", ...args, "--base", base], { env: { ...process.env, BROWSA_API_KEY: "agt_test_cli" } });

test("browsa profiles update, cookies export/import and extensions", async () => {
  const dir = mkdtempSync(join(tmpdir(), "browsa-cli-"));
  const jsonFile = join(dir, "c.json");
  const txtFile = join(dir, "c.txt");
  const outFile = join(dir, "out.json");
  writeFileSync(jsonFile, JSON.stringify([{ name: "sid", value: "a", domain: ".example.com" }]));
  writeFileSync(txtFile, ".example.com\tTRUE\t/\tTRUE\t1798761600\tsid\tabc\n");
  await withRecordingMock((m, p) => {
    if (p === "/v1/profiles/agt_p1" && m === "PATCH") return { id: "agt_p1", name: "n", status: "running" };
    if (p === "/v1/profiles/agt_p1/cookies" && m === "GET") return { cookies: [{ name: "sid", value: "a", domain: ".example.com" }], count: 1 };
    if (p === "/v1/profiles/agt_p1/cookies") return { imported: 1, skipped: [{ index: 1, name: "old", reason: "expired" }] };
    if (p === "/v1/extensions" && m === "GET") return { extensions: [{ id: "e1", name: "uBlock", version: "1" }] };
    if (p === "/v1/extensions") return { id: "e2", name: "Added", version: "2" };
    if (p === "/v1/extensions/e1") return {};
  }, async (base, calls) => {
    const u = (await cli(base, "profiles", "update", "agt_p1", "--timezone", "Europe/Berlin", "--languages", "de-DE,de,en", "--startup", "restore", "--extensions", "e1,e2", "--resolution", "1440x900", "--url", "https://e.com")).stdout;
    assert.match(u, /changed: .*timezone/);
    await cli(base, "profiles", "update", "agt_p1", "--languages", "auto", "--extensions", "none");
    await assert.rejects(cli(base, "profiles", "update", "agt_p1"), (e) => e.code === 2);
    const bodies = (m, p) => calls.filter((c) => c.method === m && c.path === p).map((c) => c.body);
    assert.deepEqual(bodies("PATCH", "/v1/profiles/agt_p1"), [
      { timezone: "Europe/Berlin", languages: ["de-DE", "de", "en"], startup: "restore", extensions: ["e1", "e2"], screen_resolution: "1440x900", initial_url: "https://e.com" },
      { languages: [], extensions: [] },
    ]);
    assert.match((await cli(base, "profiles", "cookies", "export", "agt_p1", "--domain", "example.com", "--out", outFile)).stdout, /1 cookies written/);
    assert.equal(JSON.parse(readFileSync(outFile, "utf8")).cookies[0].name, "sid");
    assert.equal(calls.find((c) => c.method === "GET" && c.path === "/v1/profiles/agt_p1/cookies").query.domain, "example.com");
    const imp = (await cli(base, "profiles", "cookies", "import", "agt_p1", jsonFile)).stdout;
    assert.match(imp, /imported 1, skipped 1/);
    assert.match(imp, /1  old  expired/);
    await cli(base, "profiles", "cookies", "import", "agt_p1", txtFile);
    assert.deepEqual(bodies("POST", "/v1/profiles/agt_p1/cookies"), [
      { cookies: [{ name: "sid", value: "a", domain: ".example.com" }] },
      { format: "netscape", text: ".example.com\tTRUE\t/\tTRUE\t1798761600\tsid\tabc\n" },
    ]);
    assert.equal((await cli(base, "extensions", "list")).stdout.trim(), "e1  uBlock  1");
    assert.match((await cli(base, "extensions", "add", "https://chromewebstore.google.com/detail/x/abc")).stdout, /e2  Added  2/);
    assert.deepEqual(bodies("POST", "/v1/extensions"), [{ store_url: "https://chromewebstore.google.com/detail/x/abc" }]);
    assert.equal((await cli(base, "extensions", "delete", "e1")).stdout.trim(), "deleted e1");
  });
});
