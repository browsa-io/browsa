// Scrape pdf, network log as HAR and computer(): mocked fetch, no network.
import { test } from "node:test";
import assert from "node:assert/strict";

import { Client, toViewportPoint, NotFoundError } from "../dist/index.js";

function recorder(fn) {
  const seen = [];
  const fetch = async (url, init) => {
    const u = new URL(url);
    seen.push({ method: init.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body: init.body ? JSON.parse(init.body) : undefined });
    return fn(init.method, u.pathname);
  };
  return { c: new Client({ apiKey: "agt_live_x", fetch }), seen };
}
const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

test("scrape with pdf adds the decoded bytes next to the base64", async () => {
  const pdf = Buffer.from("%PDF-1.7 test").toString("base64");
  const { c, seen } = recorder(() => json({ url: "https://e.x/", pdf }));
  const r = await c.scrape("https://e.x/", { formats: ["pdf"] });
  assert.equal(r.pdf, pdf);
  assert.ok(r.pdf_bytes instanceof Uint8Array);
  assert.equal(Buffer.from(r.pdf_bytes).toString().slice(0, 4), "%PDF");
  assert.deepEqual(seen[0].body, { url: "https://e.x/", formats: ["pdf"] });
});

test("scrape without pdf has no pdf_bytes", async () => {
  const { c } = recorder(() => json({ html: "<p>hi</p>" }));
  assert.equal((await c.scrape("https://e.x/")).pdf_bytes, undefined);
});

test("networkLogHar asks for format=har and parses the document", async () => {
  const har = { log: { version: "1.2", creator: { name: "browsa", version: "1" }, entries: [{ request: { method: "GET" } }] } };
  // The API serves the file as a download: the body may not say application/json.
  const { c, seen } = recorder((m, p) => (seen.length === 1
    ? new Response(JSON.stringify(har), { status: 200, headers: { "content-type": "application/octet-stream" } })
    : json(har)));
  assert.deepEqual(await c.networkLogHar("agt_1", { limit: 50 }), har);
  assert.deepEqual(await c.networkLogHar("agt_1"), har);
  assert.deepEqual([seen[0].method, seen[0].path, seen[0].query], ["GET", "/v1/agents/agt_1/network", { format: "har", limit: "50" }]);
  assert.deepEqual(seen[1].query, { format: "har" });
});

test("networkLogHar: a missing log is a typed 404", async () => {
  const { c } = recorder(() => json({ error: "not found", code: "NOT_FOUND" }, 404));
  await assert.rejects(() => c.networkLogHar("agt_1"), NotFoundError);
});

test("computer sends the action and options as the API's own keys", async () => {
  const shot = { mime: "image/png", data: "AAAA", width: 640, height: 360, scale: 0.5 };
  const { c, seen } = recorder(() => json({ ok: true, width: 1280, height: 720, screenshot: shot }));
  const r = await c.computer("agt_1", "screenshot");
  assert.deepEqual([r.width, r.height, r.screenshot.scale], [1280, 720, 0.5]);
  await c.computer("agt_1", "left_click", { x: 10, y: 20, screenshot_after: true });
  await c.computer("agt_1", "drag", { x: 1, y: 2, to_x: 3, to_y: 4 });
  await c.computer("agt_1", "scroll", { x: 5, y: 6, delta_y: 300 });
  await c.computer("agt_1", "key", { key: "ctrl+a" });
  await c.computer("agt_1", "type", { text: "hi" });
  await c.computer("agt_1", "wait", { ms: 500 });
  assert.deepEqual(seen.map((s) => [s.method, s.path]), Array(7).fill(["POST", "/v1/agents/agt_1/computer"]));
  assert.deepEqual(seen.map((s) => s.body), [
    { action: "screenshot" },
    { action: "left_click", x: 10, y: 20, screenshot_after: true },
    { action: "drag", x: 1, y: 2, to_x: 3, to_y: 4 },
    { action: "scroll", x: 5, y: 6, delta_y: 300 },
    { action: "key", key: "ctrl+a" },
    { action: "type", text: "hi" },
    { action: "wait", ms: 500 },
  ]);
});

test("toViewportPoint divides by scale and rejects a bad scale", () => {
  assert.deepEqual(toViewportPoint({ x: 320, y: 180 }, 0.5), { x: 640, y: 360 });
  assert.deepEqual(toViewportPoint({ x: 100, y: 50 }, 1), { x: 100, y: 50 });
  assert.deepEqual(toViewportPoint({ x: 100, y: 100 }, 0.3), { x: 333, y: 333 });
  assert.throws(() => toViewportPoint({ x: 1, y: 1 }, 0), RangeError);
});
