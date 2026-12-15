// act "upload" with file bytes, and computer() space: mocked fetch, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Client, } from "../dist/index.js";

const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
function rec(fn = () => json({ text: "ok", status: "ok", action: "upload", tab: "t1", session: "s1", ids_reset: false })) {
  const seen = [];
  const fetch = async (url, init) => { seen.push({ path: new URL(url).pathname, headers: init.headers, form: init.body, raw: init.body }); return fn(); };
  return { c: new Client({ apiKey: "agt_live_x", fetch }), seen };
}

test("upload sends one multipart body: the JSON action and one file part per file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "up-"));
  writeFileSync(join(dir, "cv.pdf"), "%PDF-x");
  const { c, seen } = rec();
  const r = await c.upload("agt_1", [join(dir, "cv.pdf"), new Blob(["b"]), { name: "n.txt", data: Buffer.from("hey") }], { id: 14, tab: "t0" });
  assert.equal(r.status, "ok");
  assert.equal(seen[0].path, "/v1/agents/agt_1/act");
  assert.ok(seen[0].form instanceof FormData);
  assert.equal(seen[0].headers["Content-Type"], undefined); // fetch sets the boundary
  assert.deepEqual(JSON.parse(seen[0].form.get("action")), { action: "upload", id: 14, tab: "t0" });
  const files = seen[0].form.getAll("file");
  assert.deepEqual(files.map((f) => f.name), ["cv.pdf", "file", "n.txt"]);
  assert.equal(await files[2].text(), "hey");
});

test("upload sends the session it saw before; a 413 is a typed error", async () => {
  const { c, seen } = rec();
  await c.upload("agt_1", [{ name: "a", data: new Uint8Array([1]) }], { role: "textbox", name: "File" });
  await c.upload("agt_1", [{ name: "a", data: new Uint8Array([1]) }], { id: 1 });
  assert.equal(JSON.parse(seen[0].form.get("action")).session, undefined);
  assert.equal(JSON.parse(seen[1].form.get("action")).session, "s1");
  const bad = rec(() => json({ code: "PAYLOAD_TOO_LARGE", error: "too big" }, 413));
  await assert.rejects(() => bad.c.upload("agt_1", [{ name: "a", data: new Uint8Array(1) }], { id: 1 }), (e) => e.status === 413 && e.code === "PAYLOAD_TOO_LARGE");
});

test("computer passes space and the answer carries scale and screenshot size", async () => {
  const bodies = [];
  const fetch = async (u, init) => { bodies.push(JSON.parse(init.body)); return json({ ok: true, width: 2560, height: 1440, scale: 0.5, screenshot_width: 1280, screenshot_height: 720 }); };
  const c = new Client({ apiKey: "agt_live_x", fetch });
  const r = await c.computer("agt_1", "left_click", { x: 10, y: 20, space: "screenshot" });
  assert.deepEqual(bodies[0], { action: "left_click", x: 10, y: 20, space: "screenshot" });
  assert.deepEqual([r.scale, r.screenshot_width, r.screenshot_height], [0.5, 1280, 720]);
});
