import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { browsaTools } from "../dist/ai.js";

function mock() {
  const calls = [];
  const rec = (name, ret) => (...a) => { calls.push([name, ...a]); return Promise.resolve(ret); };
  return {
    calls,
    client: {
      scrape: rec("scrape", { text: "hi" }),
      extract: rec("extract", { data: {} }),
      createAgent: rec("createAgent", { id: "agt_1" }),
      observe: rec("observe", { text: "view" }),
      act: rec("act", { status: "ok" }),
      computer: rec("computer", { ok: true, width: 1280, height: 720 }),
      destroyAgent: rec("destroyAgent"),
    },
  };
}

test("each tool calls the matching SDK method", async () => {
  const { client, calls } = mock();
  const t = browsaTools(client, { browser: { country: "de" } });
  await t.scrape.execute({ url: "https://e.com" }, {});
  await t.extract.execute({ url: "https://e.com", fields: { price: "the price" } }, {});
  await t.createBrowser.execute({}, {});
  await t.observe.execute({ browserId: "agt_1", scope: "page" }, {});
  await t.act.execute({ browserId: "agt_1", action: { action: "click", id: 4 } }, {});
  await t.computer.execute({ browserId: "agt_1", action: "left_click", x: 10, y: 20 }, {});
  assert.deepEqual(await t.stopBrowser.execute({ browserId: "agt_1" }, {}), { stopped: true });

  assert.deepEqual(calls[0], ["scrape", "https://e.com"]);
  assert.equal(calls[1][0], "extract");
  assert.equal(calls[1][1], "https://e.com");
  assert.deepEqual(Object.keys(calls[1][2].schema.properties), ["price"]);
  assert.match(calls[1][2].prompt, /price/);
  assert.deepEqual(calls[2], ["createAgent", { ttl: "15m", country: "de" }]);
  assert.deepEqual(calls[3], ["observe", "agt_1", { scope: "page" }]);
  assert.deepEqual(calls[4], ["act", "agt_1", { action: "click", id: 4 }]);
  assert.deepEqual(calls[5], ["computer", "agt_1", "left_click", { x: 10, y: 20 }]);
  assert.deepEqual(calls[6], ["destroyAgent", "agt_1"]);
});

test("tools carry input schemas and never say Chromium", () => {
  const t = browsaTools(mock().client);
  assert.deepEqual(Object.keys(t), ["scrape", "extract", "createBrowser", "observe", "act", "computer", "stopBrowser"]);
  for (const x of Object.values(t)) {
    assert.ok(x.inputSchema);
    assert.doesNotMatch(x.description, /chromium/i);
  }
});

test("core entry does not import ai", () => {
  for (const f of ["../dist/index.js", "../dist/index.cjs"]) {
    const src = readFileSync(new URL(f, import.meta.url), "utf8");
    assert.doesNotMatch(src, /["']ai["']|["']zod["']/);
  }
});
