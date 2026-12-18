// The optional `upload` group: local files go to POST /v1/agents/{id}/act as multipart.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, truncateSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startMockApi, startMcp } from "./helpers.mjs";

describe("upload group", () => {
  let api, dir;
  before(async () => {
    api = await startMockApi({ "POST /v1/agents/agt_1/act": () => ({ text: "uploaded 1 file", status: "ok" }) });
    dir = mkdtempSync(join(tmpdir(), "mcp-upload-"));
    writeFileSync(join(dir, "cv.pdf"), "PDFDATA");
  });
  after(() => api.close());

  const run = async (args) => {
    const mcp = await startMcp(api.url, { BROWSA_MCP_TOOLS: "upload" }).init();
    try { return { r: await mcp.call("upload", args), tools: await mcp.tools() }; } finally { mcp.kill(); }
  };

  test("listed with its group, Phantom wording; sends multipart with the action and the bytes", async () => {
    const { r, tools } = await run({ browser_id: "agt_1", files: [join(dir, "cv.pdf")], id: 14 });
    assert.ok(!r.isError, r.text);
    const t = tools.find((x) => x.name === "upload");
    assert.match(t.description, /Phantom/);
    assert.doesNotMatch(t.description, /chromium/i);
    assert.ok(t.annotations.title);
    const c = api.last("/v1/agents/agt_1/act");
    assert.match(c.headers["content-type"], /^multipart\/form-data/);
    assert.match(c.body, /"action":"upload","id":14/);
    assert.match(c.body, /filename="cv\.pdf"/);
    assert.match(c.body, /PDFDATA/);
  });

  test("more than 10 files, over 25 MB and a missing file are errors before any request", async () => {
    const before = api.calls.length;
    const many = await run({ browser_id: "agt_1", files: Array(11).fill(join(dir, "cv.pdf")) });
    assert.ok(many.r.isError && /at most 10 files/.test(many.r.text));
    const big = join(dir, "big.bin"); writeFileSync(big, ""); truncateSync(big, 26 * 1024 * 1024);
    const large = await run({ browser_id: "agt_1", files: [big] });
    assert.ok(large.r.isError && /at most 25 MB/.test(large.r.text));
    const gone = await run({ browser_id: "agt_1", files: [join(dir, "nope.txt")] });
    assert.ok(gone.r.isError && /cannot read file/.test(gone.r.text));
    const isDir = await run({ browser_id: "agt_1", files: [dir] });
    assert.ok(isDir.r.isError && /not a regular file/.test(isDir.r.text));
    assert.equal(api.calls.length, before);
  });
});
