// Fingerprint routes and the identity upgrade: paths, bodies and error mapping against a mocked fetch.
import { test } from "node:test";
import assert from "node:assert/strict";

import { Client, APIError, ProfileError, NotFoundError } from "../dist/index.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function recorder(answer) {
  const seen = [];
  const c = new Client({
    apiKey: "agt_live_test",
    fetch: async (url, init) => {
      seen.push({ method: init.method, path: new URL(url).pathname, body: init.body ? JSON.parse(init.body) : null });
      return answer(new URL(url).pathname);
    },
  });
  return { c, seen };
}

test("fingerprintChecks, generateFingerprints, verifiedFingerprint and upgradeProfileIdentity hit their routes", async () => {
  const answers = {
    "/v1/fingerprints/checks": { engine: "159-v27", checks: [{ os: "windows", detector: "fingerprint", exit: "home", runs: 4, passed: 4, virtual_machine_score_max: 0.43, last_checked_at: "2026-12-25T21:55:00Z" }] },
    "/v1/fingerprints/generate": { fingerprints: [{ seed: 7, fingerprint: { os: "linux" } }, { seed: 8, fingerprint: { os: "linux" } }] },
    "/v1/fingerprints/verified": { seed: 42, fingerprint: { os: "linux" }, verified: { engine: "159-v27", generator_version: 3, checks: [] } },
    "/v1/profiles/agt_p1/identity/upgrade": { id: "agt_p1", identity: "windows-laptop", applies: "next_launch" },
  };
  const { c, seen } = recorder((p) => json(answers[p]));
  const ch = await c.fingerprintChecks();
  assert.equal(ch.engine, "159-v27");
  assert.equal(ch.checks[0].passed, 4);
  const gen = await c.generateFingerprints({ seed: 7, count: 2, timezone: "Europe/Berlin" });
  assert.deepEqual(gen.map((g) => g.seed), [7, 8]);
  assert.equal((await c.verifiedFingerprint()).seed, 42);
  assert.deepEqual(await c.upgradeProfileIdentity("agt_p1"), { id: "agt_p1", identity: "windows-laptop", applies: "next_launch" });
  assert.deepEqual(seen.map((s) => [s.method, s.path, s.body]), [
    ["GET", "/v1/fingerprints/checks", null],
    ["POST", "/v1/fingerprints/generate", { seed: 7, count: 2, timezone: "Europe/Berlin" }],
    ["POST", "/v1/fingerprints/verified", {}],
    ["POST", "/v1/profiles/agt_p1/identity/upgrade", null],
  ]);
});

test("identity upgrade refusals are ProfileErrors with the code", async () => {
  for (const code of ["NOT_WINDOWS", "ALREADY_CURRENT", "SESSION_OPEN"]) {
    const c = new Client({ apiKey: "agt_live_test", fetch: async () => json({ error: "no", code }, 409) });
    await assert.rejects(() => c.upgradeProfileIdentity("p"), (e) => e instanceof ProfileError && e instanceof APIError && e.code === code && e.status === 409);
  }
  const c = new Client({ apiKey: "agt_live_test", fetch: async () => json({ error: "none yet", code: "NO_VERIFIED_FINGERPRINT" }, 404) });
  await assert.rejects(() => c.verifiedFingerprint(), (e) => e instanceof NotFoundError && e.code === "NO_VERIFIED_FINGERPRINT");
});

test("fingerprintSeed is sent as fingerprint_seed by createAgent and createProfile; its refusals are ProfileErrors", async () => {
  const { c, seen } = recorder(() => json({ id: "agt_x" }, 201));
  await c.createAgent({ osType: "linux", fingerprintSeed: 42 });
  await c.createProfile({ name: "p", fingerprintSeed: 43 });
  assert.equal(seen[0].body.fingerprint_seed, 42);
  assert.equal(seen[1].body.fingerprint_seed, 43);
  assert.equal("fingerprintSeed" in seen[0].body, false);
  for (const code of ["INVALID_FINGERPRINT_SEED", "FINGERPRINT_SEED_UNSUPPORTED", "FINGERPRINT_SEED_CONFLICT"]) {
    const { c: c2 } = recorder(() => json({ error: "no", code }, 400));
    await assert.rejects(c2.createAgent({ fingerprintSeed: 1 }), (e) => e instanceof ProfileError && e.code === code);
  }
});
