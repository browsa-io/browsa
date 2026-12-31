<p align="center">
  <a href="https://browsa.io"><img src="https://browsa.io/browsa-logo-lockup.png" alt="Browsa" width="340"></a>
</p>

# browsa (TypeScript)

Real browsers for AI agents: the official TypeScript/JavaScript SDK for [browsa.io](https://browsa.io).

[![npm version](https://img.shields.io/npm/v/browsa.svg)](https://www.npmjs.com/package/browsa)
[![Node](https://img.shields.io/node/v/browsa.svg)](https://www.npmjs.com/package/browsa)
[![CI](https://github.com/browsa-io/browsa/actions/workflows/ci.yml/badge.svg)](https://github.com/browsa-io/browsa/actions/workflows/ci.yml)

## Install

```bash
npm install browsa
# or pnpm add browsa / yarn add browsa / bun add browsa
```

Zero deps. Pure Node 18+ fetch. Single ESM+CJS bundle. Audit-friendly.

## Five-line hello world

You need a Browsa API key: create one at [app.browsa.io/dashboard/keys](https://app.browsa.io/dashboard/keys) and set it as `BROWSA_API_KEY`. New accounts get $1 of free credits after email verification, no card.

```ts
import { Client } from "browsa";

const c = new Client();   // reads BROWSA_API_KEY; or new Client({ apiKey: "agt_live_..." })
const job = await c.runTask({
  task: "Go to news.ycombinator.com and return the top story title.",
  llm: "browsa",
  onProgress: (j) => j.liveUrl && console.log("watch live:", j.liveUrl),
});
console.log(job.outcome, job.finalResult);
```

That runs Phantom, our own browser, in a temporary cloud browser, driven by Browsa's hosted model: no LLM key needed. To use your own model instead, pass `llm: "anthropic:claude-sonnet-5-5"` with `llmApiKey`, or save the key once (below).

`job.status` says the run ended; `job.outcome` says how. `outcome: "failed"` with `status: "completed"` means the agent finished but could not do the task, and `finalResult` says what stopped it.

`liveUrl` is a Phantom Live link to watch the browser. It exists only while the task runs (so read it in `onProgress` or from `createTask`), and each link opens once.

## Saved profiles

A saved profile is a browser that keeps its cookies, logins and fingerprint between sessions. Log in once, and every later browser on it starts logged in. Creating one costs $1.00 (10 credits) and the same again every 30 days; a browser on it is $0.10 an hour, billed per minute; unused time is refunded when it closes. Opening a profile that already has a browser open returns that browser and charges nothing (`restart: true` opens a new one).

```ts
const p = await c.createProfile({ name: "shopper", notes: "uses the work card" });   // opens its first browser
console.log(p.id, p.kind, p.name, p.open_session);   // agt_...  profile  shopper  { id, started_at, expires_at }

await c.closeProfile(p.id);                          // saves the cookies; the profile stays
const b = await c.openProfile(p.id, { startUrl: "https://example.com/account" });   // a new browser, already logged in
const link = await c.profileLive(p.id, { scope: "view" });                          // Phantom Live link to watch it

await c.updateProfile(p.id, { name: "shopper (EU)" });      // name and/or notes; "" clears
await c.updateProfile(p.id, { tags: ["shop", "eu"], favorite: true });   // tags replace the whole list
await c.closeProfile(p.id);                                  // a location change needs no open browser (else ProfileError SESSION_OPEN)
await c.updateProfile(p.id, { proxy: { network: "residential", country: "de" } });   // or { proxyId: "px_..." }, or { proxy: null } for no proxy
const copy = await c.cloneProfile(p.id, { name: "shopper 2" });   // same settings, new fingerprint, empty; 10 credits
console.log(await c.profileTags());                         // [{ tag: "shop", count: 3 }]
const res = await c.bulkProfiles([p.id, copy.id], "tag", { tags: ["batch"] });   // close, delete (permanent: true skips the trash), tag, untag, favorite, unfavorite
const failed = res.filter((r) => !r.ok);                    // one result per id; check ok
const shop = await c.listProfiles({ tag: "shop", favorite: true, limit: 20 });
const { sessions, total } = await c.profileRuns(p.id);      // its browser sessions, newest first
const all = await c.listProfiles({ includeDeleted: false });
await c.closeProfile(p.id);                                  // settings, like a location change, need no open browser
await c.updateProfile(p.id, { screenResolution: "1440x900", timezone: "Europe/Berlin", languages: ["de-DE", "de", "en"], startup: "restore" });   // applies from the next open; "auto" or [] follows the exit country
await c.updateProfile(p.id, { matchExit: true });   // clear the pinned timezone and languages so both follow the exit again (resetLocation is the same); createAgent and createProfile take matchExit too
await c.openProfile(p.id);
const { cookies } = await c.profileCookies(p.id, { domain: "example.com" });   // needs an open browser
const { imported, skipped } = await c.importProfileCookies(p.id, cookies);     // a list, a browser export, or cookies.txt text
const ext = await c.addExtension({ storeUrl: "https://chromewebstore.google.com/detail/<name>/<id>" });   // or { file: blob } for a zip
await c.updateProfile(p.id, { extensions: [ext.id] });    // loaded from the next open (up to 5); listExtensions(), deleteExtension(id)
await c.deleteProfile(p.id);                                // to the trash where it is on (answer has purge_after; restoreProfile brings it back)
await c.deleteProfile(p.id, { permanent: true });           // for good, with its cookies
console.log((await c.limits()).engine_features);           // what each engine supports
```

Every browser object has `kind` (`"profile"` or `"temporary"`); a saved profile also has `name`, `notes`, `tags`, `favorite`, `exit_setting` (`kind`, `network`, `country`, `proxy_id`, `changed_at`: where its next browser leaves from) and `open_session` (null when none is open). Conflicts throw `ProfileError` (an `APIError`) with `code` `SESSION_OPEN`, `EXIT_CHANGING` (retry in a few seconds), `PROXY_NOT_COPYABLE` (pass `proxy` or `proxyId` to `cloneProfile`), `NOT_A_SAVED_PROFILE` or `NO_OPEN_SESSION` (`openProfile` first), `SETTING_FIXED` (`osType` can't be changed), `EXTENSION_NOT_FOUND`, `EXTENSION_LIMIT`, `PROFILE_TRASHED`, `PROFILE_NOT_TRASHED`, `TRASH_EXPIRED`, `TOO_MANY_PROFILES`, `PROXY_REQUIRED` or `PROFILE_IN_USE` (another automated job uses the profile: see [Use a profile](#use-a-profile)). A timezone or language that does not match the exit country can look unusual to a site: leave them on automatic unless you need them. An extension is visible to sites that look for it and can open its own welcome tab when the browser starts. `getProfile` also returns `last_tabs`, the tabs `startup: "restore"` reopens. `listIdentities()`, `createAgent({ persona })` and `openSession()` are older names for the same thing and keep working. The CLI has `browsa profiles list|create|get|open|close|rename|notes|delete|trash|restore|runs|live|tags|tag|untag|favorite|unfavorite|clone|location|update|cookies|bulk` and `browsa extensions list|add|delete`; `browsa identities` stays.

| Method | Endpoint |
|---|---|
| `createProfile({ name?, notes?, tags?, favorite?, timezone?, languages?, matchExit?, startup?, extensions?, initialUrl?, ttl?, untilStopped?, record?, cores?, deviceMemory?, ...createAgent options })` | `POST /v1/profiles` |
| `listProfiles({ includeDeleted?, limit?, status?, state?, tag?, favorite?, statusLabel?, q?, includeDataUsed? })` | `GET /v1/profiles` |
| `profileTags()` | `GET /v1/profiles/tags` |
| `bulkProfiles(ids, action, { tags?, permanent? })` | `POST /v1/profiles/bulk` |
| `cloneProfile(id, { name?, tags?, proxy?, proxyId? })` | `POST /v1/profiles/{id}/clone` |
| `getProfile(id, { includeDeleted? })` | `GET /v1/profiles/{id}` |
| `limits()` | `GET /v1/limits` |
| `updateProfile(id, { name?, notes?, tags?, favorite?, proxy?, proxyId?, country?, initialUrl?, screenResolution?, webrtcMode?, geolocationMode?, geolocationData?, mediaDevicesMode?, portScanProtection?, cores?, deviceMemory?, statusLabel?, storageMode?, captcha?, timezone?, languages?, startup?, extensions?, matchExit?, resetLocation? })` | `PATCH /v1/profiles/{id}` |
| `deleteProfile(id, { permanent? })` | `DELETE /v1/profiles/{id}` |
| `listTrashedProfiles({ limit? })` | `GET /v1/profiles?state=trashed` |
| `restoreProfile(id)` | `POST /v1/profiles/{id}/restore` |
| `openProfile(id, { startUrl?, country?, ttl?, untilStopped?, idleTimeout?, restart? })` | `POST /v1/profiles/{id}/sessions` |
| `closeProfile(id)` | `DELETE /v1/profiles/{id}/sessions` |
| `profileRuns(id, { limit? })` | `GET /v1/profiles/{id}/sessions` |
| `profileLive(id, { scope?, ttlSeconds?, jobId? })` | `POST /v1/profiles/{id}/live` |
| `solveProfileCaptcha(id, { type? })` | `POST /v1/profiles/{id}/captcha/solve` |
| `upgradeProfileIdentity(id)` | `POST /v1/profiles/{id}/identity/upgrade` |
| `fingerprintChecks()` | `GET /v1/fingerprints/checks` |
| `generateFingerprints({ os?, timezone?, languages?, seed?, count? })` | `POST /v1/fingerprints/generate` |
| `verifiedFingerprint({ os?, timezone?, languages? })` | `POST /v1/fingerprints/verified` |
| `profileCookies(id, { domain? })` | `GET /v1/profiles/{id}/cookies` |
| `importProfileCookies(id, cookies \| cookiesTxt)` | `POST /v1/profiles/{id}/cookies` |
| `listExtensions()` | `GET /v1/extensions` |
| `addExtension({ storeUrl } \| { file, filename? })` | `POST /v1/extensions` |
| `deleteExtension(id)` | `DELETE /v1/extensions/{id}` |

**Phone identity.** `createAgent({ osType: "android" })` and `createProfile({ osType: "android" })` give a browser that presents itself as Chrome on a real Android phone: one of 9 models drawn automatically (Android 13 to 15), touch input, phone screen. A saved profile keeps its phone. Chrome family only (the Firefox family answers 400), `screenResolution` does not apply, the model cannot be chosen, and it is a phone browser: it does not run Android apps.

Real-device fingerprints are included with browser usage. Every new browser wears an identity that reads as a real device on Linux, Mac, Windows and Android (phone). A saved Windows profile made before 2026-12-25 21:57 UTC keeps its older identity until you call `upgradeProfileIdentity(id)` (close its browser first); the new identity applies at its next launch, and `identity_upgrade_available` on the profile says when the call would succeed. Refusals throw `ProfileError` with `NOT_WINDOWS`, `NOT_CHROME_FAMILY`, `ALREADY_CURRENT` or `SESSION_OPEN`. Pass `fingerprintSeed` to `createAgent()` or `createProfile()` and the same seed gives the same machine (a saved profile keeps it). On Linux, use a seed from `generateFingerprints()` or `verifiedFingerprint()` and the browser wears that fingerprint's graphics card, screen, CPU cores and memory; on Windows, macOS and Android any seed works. The Firefox family takes a seed on Linux only. Not with `screenResolution`, `cores` or `deviceMemory` (400 `INVALID_FINGERPRINT_SEED`, `FINGERPRINT_SEED_UNSUPPORTED` or `FINGERPRINT_SEED_CONFLICT`). `fingerprintChecks()` shows what was measured on the live browser engine; `generateFingerprints()` and `verifiedFingerprint()` hand out Linux fingerprints (Windows, Mac and Android phone identities are applied at launch).

## Captcha hand-off

Opt in per task. If the solver gives up on a captcha still on the page, the task pauses (`input_required`) and the `task.needs_user` webhook carries a `live_url`. Solve it there and the task continues. It waits up to 10 minutes. `runTask` returns the paused job (status, `inputQuestion`, `liveUrl`) instead of waiting it out.

```ts
const job = await c.runTask({ task: "Log in and download the invoice", llm: "browsa", captchaHandoff: true });
```

## Use a profile

Run a task, a page read or a robot on a saved profile and it works with the profile's cookies and logins.

```ts
import { Client, ProfileError } from "browsa";
const c = new Client();

// A task on the profile. A closed profile opens its browser for the task and closes it when the task ends
// (billed per minute). keepOpen keeps it open; a profile that was already open is reused and left open.
const job = await c.runTask({ task: "Open my orders page and list the last three orders", llm: "browsa", profileId: "agt_..." });

// A page read in the profile's own browser (synchronous only; proxy, country and os are refused with it).
const page = await c.scrape("https://example.com/account", { profileId: "agt_...", formats: ["markdown"] });
const data = await c.extract("https://example.com/account", { prompt: "the account name", profileId: "agt_..." });

// A robot on the profile. A robot run needs the profile closed: with a browser open on it the row
// fails with `profile_in_use` and is not charged.
const robot = await c.robots.create({ name: "Orders", recipeId: "rcp_...", profileId: "agt_..." });
await c.robots.update(robot.id, { profileId: "agt_other" });   // null clears it

// One automated job per profile at a time: a task, a robot row or a page read.
try {
  await c.scrape("https://example.com/account", { profileId: "agt_..." });
} catch (e) {
  if (e instanceof ProfileError && e.code === "PROFILE_IN_USE") {
    // 409, nothing charged: wait for the other run to end, then try again.
  } else throw e;
}
```

`updateSchedule(id, { enabled, name, intervalSeconds })` changes a schedule; fields left out stay as they are (`setScheduleEnabled` pauses or resumes).

`createSchedule({ ..., profileId })` runs every scheduled task on the profile (a run that finds it busy is skipped until the next one); the schedule's `agentId` is the profile. `getProfile` also returns the size of the profile's saved data (`storage_bytes`, `storage_measured_at`, `storage_included_bytes`, `storage_extra_usd_per_30d`, `storage_over_limit`) and, when the API sends them, `state` (`open`, `closed`, `creating`, `failed`, `deleted` or `trashed`) and `used_by` (its robots, its schedules and the job running on it). A session's `started_by` says what started it (a task, a robot row, a schedule). From the shell: `browsa fetch <url> --profile-id <profile id>` and `browsa extract <url> --prompt "..." --profile-id <profile id>`; `browsa profiles get <profile id>` prints the state and size.

## Saved LLM keys

Save your LLM provider key once in the workspace (dashboard: <https://app.browsa.io/dashboard/llm-keys>, or the API) and tasks use it without the secret in your code:

```ts
const key = await c.createLlmKey({ provider: "anthropic", apiKey: process.env.ANTHROPIC_API_KEY!, name: "Prod Anthropic" });
console.log(key.id, key.masked, key.status);   // 3f6c...  sk-ant-…a1b2  valid

// The first key of a provider becomes its default, so this needs no key at all:
await c.runTask({ task: "Return the title of example.com" });

// Or pick a saved key by id (also on createTask, createSchedule and auto):
await c.runTask({ task: "...", llm: "anthropic:claude-sonnet-5-5", llmKeyId: key.id });
```

Which key a task uses, first match wins: `llmApiKey` (per task), then `llmKeyId`, then the workspace's default saved key for the provider of `llm` (with `llm` omitted: the first default in the order anthropic, openai, google), then a hosted tier such as `llm: "browsa"` (see [Models](#models)).

| Method | Endpoint |
|---|---|
| `createLlmKey({ provider, apiKey, name?, baseUrl?, default? })` | `POST /v1/llm-keys` |
| `listLlmKeys()` | `GET /v1/llm-keys` |
| `getLlmKey(id)` | `GET /v1/llm-keys/{id}` |
| `validateLlmKey(id)` | `POST /v1/llm-keys/{id}/validate` |
| `rotateLlmKey(id, { apiKey, baseUrl? })` | `POST /v1/llm-keys/{id}/rotate` |
| `updateLlmKey(id, { name?, default? })` | `POST /v1/llm-keys/{id}` |
| `deleteLlmKey(id)` | `DELETE /v1/llm-keys/{id}` |

Providers: `anthropic`, `openai`, `google`, `openai_compatible` (needs `baseUrl`). Each returns an `LLMKey` (or nothing, for delete). The API never returns the secret, only `masked` (prefix + last 4). Keys are checked with a free model-list call when saved or rotated; an invalid key throws `APIError` with code `LLM_KEY_INVALID` and nothing changes. Rotating keeps the id, so schedules and queued runs pick up the new secret. Jobs carry `llmKeyId`, `llmKeyMasked` and `llmKeySource` (`"saved"` or `"default"`).

CLI: `browsa llm-keys` lists saved keys; `browsa run "<task>" --llm-key-id <id>` (or `$BROWSA_LLM_KEY_ID`) runs with one. With no `--llm-key`, `--llm-key-id` or env key, `browsa run` uses the workspace's default saved key.

## Models

A task runs on one of Browsa's hosted tiers, or on any provider model with your own key. reCAPTCHA v2 picture grids (3 x 3, 4 x 4 and reloading tiles) and its audio challenge, hCaptcha, image-text captchas, GeeTest v3 and v4 puzzles, Tencent, NetEase Yidun and Dingxiang puzzles, MTCaptcha, Cutcaptcha, CyberSiARA and AWS WAF captchas (reCAPTCHA v3, Turnstile and Cloudflare's page check pass in the Phantom session by themselves) met during a task are solved in the browser's own session: 25 free solves to try (up to 10 a day), then included with any pack (fair use 300 an hour, 3,000 a day); other kinds are listed at https://browsa.io/captcha.

| `llm` | What it is |
|---|---|
| `"browsa"` | The default hosted model |
| `"browsa-fast"` | Fastest and lightest |
| `"browsa-smart"` | For harder tasks |
| anything else, e.g. `"anthropic:claude-sonnet-5-5"` | A provider model, run with your own key (`llmApiKey`, `llmKeyId` or the workspace default) |

Hosted tiers need no LLM key and are billed per step taken, with no flat fee per task: $0.01 a step on `browsa` and `browsa-fast`, $0.03 on `browsa-smart`, $0.01 with your own key. Which model each tier runs on, and what it costs, are server settings that can change, so read them from `models()` (free, read-only) instead of hardcoding them:

```ts
const m = await c.models();
for (const tier of m.hosted) {
  console.log(tier.id, tier.model, tier.reasoning, tier.stepPriceUsd, tier.default); // stepPriceUsd: "0.010"
}
console.log(m.ownKey.providers, m.ownKey.defaultModels);
```

`reasoning` sets how much the model reasons: `"low"`, `"medium"` or `"high"`. Leave it out for the tier's or the provider's default. It is accepted by `createTask`, `runTask`, `createSession`, `sendMessage`, `runMessage`, `createSchedule` and `auto`; the API answers 400 for any other value.

```ts
const job = await c.runTask({
  task: "Go to news.ycombinator.com and return the top story title.",
  llm: "browsa-smart",
  reasoning: "high",
});
console.log(job.finalResult);
console.log(job.llmTier, job.reasoning);    // browsa-smart high
if (job.usage) console.log(job.usage.inputTokens, job.usage.outputTokens, job.usage.requests);
console.log(job.llmCostUsd);                // null for hosted runs
```

A finished job has `usage` (`inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `requests`), `llmCostUsd`, `llmTier` and `reasoning` (the level that was applied). `llmCostUsd` is an estimate from public list prices for runs with your own key; it is `null` when unknown and always `null` for hosted runs, which are paid in credits. All four are `undefined` on jobs that do not have them, such as jobs run before these fields existed.

CLI: `browsa models` lists the hosted tiers and own-key providers; `browsa run "<task>" --llm browsa-smart --reasoning high` picks a tier and a reasoning level. After a run, the CLI prints the tier, reasoning, token counts and estimated cost when the job has them.

## CLI

Fetch a page as Markdown and drive a Phantom browser from the shell. Set `BROWSA_API_KEY` (or pass `--api-key`); add `--json` to any command for the full response.

```bash
browsa fetch https://example.com                 # Markdown on stdout, pipes cleanly
browsa fetch https://example.com --format text --wait-ms 1500 --out page.txt

browsa browser create --ttl 600                  # prints id, connect and live lines
browsa browser observe <id>                      # the page as text, one element per line
browsa browser act <id> '{"action":"click","id":14}'
browsa browser captcha <id> [--type turnstile]    # solve the captcha on its page (charged when solved)
browsa profiles captcha <id> [--type turnstile]   # the same on a saved profile's open browser
browsa browser list
browsa browser get <id>
browsa browser stop <id>
```

`fetch` takes `--format markdown|html|text|data` (default `markdown`) and `--scroll N` (0 to 20 windows to scroll before the read, for endless lists; prints `scrolled: N` to stderr). Failures print one line to stderr and exit non-zero.

## Robots

A robot is a browser job you set up once: record a task, then run it on rows of input, on demand, on a schedule or from the API. Runs replay the recording on Phantom with no model.

```ts
const BOOK = "https://books.toscrape.com/catalogue";

// 1. Record a task once
const job = await c.runTask({
  task: "Open the product page and return title, price and in_stock",
  llm: "browsa",
  initialUrl: `${BOOK}/sharp-objects_997/index.html`,
  // Typed fields become the robot's columns (and what monitors can watch)
  output_schema: { type: "object", required: ["title", "price", "in_stock"], properties: {
    title: { type: "string" }, price: { type: "string" }, in_stock: { type: "boolean" } } },
  recordRecipe: true,
});

// 2. Save it as a robot
const robot = await c.robots.create({
  name: "Book prices",
  fromJobId: job.id,
  inputs: [{ url: `${BOOK}/sharp-objects_997/index.html` }, { url: `${BOOK}/soumission_998/index.html` }],
  schedule: { intervalSeconds: 86400, at: "09:00", tz: "UTC" },
  monitors: [{ field: "price", op: "changed" }],
  settings: { proxy: { network: "datacenter" } },
});

// 3. Run it and read the rows
const run = await c.robotRuns.wait((await c.robots.run(robot.id)).id);
for (const r of run.rows ?? []) console.log(r.row, r.status, r.output ?? r.errorCode);
const csv = await c.robotRuns.export(run.id);          // or { format: "json" }
```

| | |
|---|---|
| Price | `robot.health.priceCredits` per successful row, the same as the agent task. Failed rows are free. |
| Settings | `model` (records and repairs), `proxy` (Browsa's network, data billed per GB at the dollar prices `proxyNetwork()` lists; or a saved `proxyId`, free), `browser` (`os`, `screen`), `secrets` (names of workspace secrets every row may type). Unset is Auto. `update({ settings })` changes only the parts you pass. |
| More | `list`, `get`, `update`, `delete`, `pause`, `resume`, `runs`, `alerts`, `markAlertsRead`. Recipes alone: `createRecipe`, `runRecipe`, `getRecipeRun`. |

Guide: <https://browsa.io/guides/robots>.

## Secrets

One vault per workspace for what an agent types but must never read: logins (with an optional one-time-code seed), one-time-code seeds and plain values. Values are write-only, and a secret is typed only on its `origins`.

```ts
await client.secrets.create({
  name: "GITHUB_LOGIN", type: "login", origins: ["github.com"],
  username: "release-bot", password: process.env.GH_PASSWORD!,
  description: "Bot account for the release checks",
});

const job = await client.runTask({
  task: "Log in to github.com with secrets.GITHUB_LOGIN and list my open pull requests",
  llm: "browsa",
  secretIds: ["GITHUB_LOGIN"], // attachment is explicit
});
```

In the task text: `secrets.NAME`, `secrets.NAME.username`, `secrets.NAME.password`, `secrets.NAME.totp`. A reference to a secret that is not in `secretIds` is 400 `SECRET_NOT_ATTACHED`. `secretIds` also works on `auto`, `createSchedule`, `runRecipe` and `sendMessage`; `act(id, { action: "type", id: 14, secret: "GITHUB_LOGIN:password" })` types one into a field.

When a run creates a login (a signup), it is saved as a secret: `job.savedSecrets` lists what was saved (`name`, `id`, `type`, `origins`, `usernameMasked`, `existing`) and `job.secretsNotSaved` says why not (`code`, `message`). Pass `saveSecrets: false` to opt out.

More: `list`, `get`, `update`, `delete(name, { force: true })`, `importEnv`, `usage`, `keypair` (to seal values with your own HPKE library; plain values over TLS are accepted). Changing secrets needs a key with the `secrets:write` scope.

## Connect from code and survive a cut connection

New in 0.17.0.

`createAgent` takes `cores` (4, 6, 8, 12, 16, 20, 24 or 32) and `deviceMemory` (GB: 4, 8, 16 or 32); `createProfile` takes `cores` and `deviceMemory` (`device_memory` works too). They set the CPU and memory a page reads. Other values are a 400; not for macOS or the Firefox family.

`client.connectPlaywright(id)` attaches Playwright to a running Phantom browser and `client.connectPuppeteer(id)` does the same for Puppeteer (install the one you use; neither is a dependency of this package). `client.cdpUrl(id)` fetches a fresh connect address; it retries network errors, 502/503/504 and 409 `AGENT_NOT_RUNNING` (a browser that is still starting) up to 5 times, and raises 401, 402, 404 and other 4xx at once.

A service restart closes the socket with code 1001, and networks blip. The browser keeps running, so `withReconnect` fetches a fresh address, connects again and calls your function again, up to `maxReconnects` times (default 3):

```ts
const title = await client.withReconnect(agent.id, async (browser) => {
  // Runs again from the top after a reconnect. The pages are still open in the
  // browser, so pick up the existing page instead of assuming a fresh one.
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? (await context.newPage());
  if (page.url() === "about:blank") await page.goto("https://example.com");
  return page.title();
}, { maxReconnects: 3 }); // framework: "puppeteer" for Puppeteer
```

It does not reconnect a browser that was stopped, expired or ran out of credits: you get a `BrowsaError` with `code` `AGENT_NOT_RUNNING` and `body.stop_reason` (`stopped`, `ttl_reached`, `out_of_credits`, `budget_reached`, `idle` or `max_runtime`), so you see why. Errors your own function throws while the connection is fine pass through unchanged. `connect()` still returns a paste-ready snippet.

Measured on 2026-12-12 against production (`sdks/examples/reconnect-live`): attach about 1 s, recovery after a cut connection about 2.5 s.

## Firefox family

A browser created with `engine: "firefox"` has no CDP address; it answers `playwright_ws`. `connectPlaywright` sees that and uses `firefox.connect`, which needs the Playwright version the API pins (`limits()` `engine_features.firefox.playwright_version`, 1.62 now). Another version logs a warning, and a failed connect names it.

```ts
import { Client } from "browsa"; // npm install playwright@1.62
const client = new Client({ apiKey: process.env.BROWSA_API_KEY! });
const agent = await client.createAgent({ ttl: "5m", engine: "firefox" });
const browser = await client.connectPlaywright(agent.id);
const page = await browser.newPage(); await page.goto("https://example.com");
console.log(await page.title()); await browser.close(); await client.deleteAgent(agent.id);
```

## Timeouts and retries

Every call has a deadline: 30 seconds by default (`new Client({ timeoutMs })`). Calls that create a browser can have their own: `new Client({ createTimeoutMs: 60_000 })`, or `createAgent({ timeoutMs })` for one call.

GET and DELETE calls are repeated up to 2 times after a timeout, a reset connection, a 429 or a gateway 502/503/504, waiting a random time that grows (up to 8 seconds). Set `retries: 0` on the client to turn that off. The API's own errors (a JSON body with a `code`) are never repeated.

`createAgent` sends an `Idempotency-Key` (yours in `idempotencyKey`, or a random one). If the create call gets no answer, it is sent again with the same key, so the server returns the first browser instead of making a second one. If there is still no answer, you get a `TimeoutError` with `code` `CREATE_TIMEOUT`: the browser may exist anyway. List your browsers (`client.listIdentities()` or `browsa browser list`) and stop any you did not get an id for. Other POST calls are never repeated.

For a raw CDP connection that survives a cut, use `client.withReconnect(id, fn)` (see above). It gives up with `AGENT_NOT_RUNNING` when the browser is gone (closed or expired), and with `BROWSER_UNREACHABLE` when it is still running but cannot be reached after `attempts` tries.

## Doctor

`browsa doctor` checks your setup and prints one line per check, `OK` or `FAIL` with what to do. It checks that the key is set and well formed (only its last 4 characters are shown), that the API answers (with the time it took), that the key is accepted, that you have credits and that a browser slot is free. It exits with 1 if anything failed.

`browsa doctor --browser` also opens one browser, checks the connection to it and closes it by its id. That costs a few credits, so it only runs when you ask.

## Embedded data

```ts
const page = await c.scrape("https://example.com/product", { formats: ["data"] });
console.log(page.data?.json_ld);
```

`formats: ["data"]` returns the JSON a page embeds (JSON-LD, Next.js, Nuxt, app state) as `page.data`, without a model; `data_truncated` says it was cut at 2 MB. A scrape costs $0.001 a page, or $0.005 when a browser on a residential address read it, data included (`proxy_data: "included"`). A sign-in page (`blocked`, `challenge.kind: "login_required"`) and a page with no content (`error_code: "EMPTY_PAGE"`) are free.

## Lists and named fields

```ts
const list = await c.scrape("https://example.com/search?q=lamp", {
  scroll: 5,
  select: { items: { selector: ".item", all: true, fields: { name: "h2", price: { selector: ".price", number: true } } } },
});
console.log(list.selected?.items, list.scrolled);
```

`scroll` (0 to 20) scrolls the page up to that many windows before it is read, for lists that load more on scroll; `scrolled` in the answer is the windows scrolled. A `select` rule can also take `regex`, `number` and `fields` (one level of nested rules).

## Computer actions, PDF and HAR

New in 0.17.0.

```ts
import { Client, toViewportPoint } from "browsa";
const c = new Client();

// Scrape as a PDF: `pdf` is the API's base64, `pdf_bytes` the decoded file (at most 20 MB).
const page = await c.scrape("https://example.com", { formats: ["pdf"] });
await fs.writeFile("page.pdf", page.pdf_bytes!);

// Pixel-coordinate actions for computer-use models (free, like act).
const shot = await c.computer(browserId, "screenshot");   // { ok, width, height, screenshot: { data, scale, ... } }
// Models answer in screenshot pixels; the viewport is shot.width x shot.height CSS pixels.
const p = toViewportPoint({ x: 320, y: 180 }, shot.screenshot!.scale);
await c.computer(browserId, "left_click", { ...p, screenshot_after: true });
await c.computer(browserId, "type", { text: "hello" });
await c.computer(browserId, "key", { key: "ctrl+a" });

// The network log as a HAR 1.2 document (parsed). Records after observe() or act().
const har = await c.networkLogHar(browserId);
await fs.writeFile("net.har", JSON.stringify(har));
```

Actions: `screenshot`, `mouse_move`, `left_click`, `right_click`, `double_click`, `drag` (`to_x`, `to_y`), `scroll` (`delta_x`, `delta_y`), `key`, `type`, `wait` (`ms`). A point outside the viewport is a 400; `HELD_BY_HUMAN`, `DIALOG_OPEN` and `BROWSER_BUSY` are 409s as for `act()`. The HAR has no header values, bodies or cookies; the Firefox family has no network log.

### Exit address (0.19.0)

On scrape, recipes, `auto` and tasks, a request with no `proxy` uses the automatic exit: it starts on Browsa's own address and moves to residential only when the site refuses it. `proxy: { network: "none" }` (also on `scrape()`) keeps Browsa's own address only and never uses residential.

### File upload and `space` (0.18.0)

New in 0.18.0.

```ts
// Put files into a file input of the page: `id` from observe(), or role + name.
await c.upload(browserId, ["./cv.pdf", { name: "note.txt", data: Buffer.from("hi") }], { id: 14 });

// Send a point as the screenshot shows it; the server divides by the scale.
const r = await c.computer(browserId, "left_click", { x: 320, y: 180, space: "screenshot" });
// r.scale, r.screenshot_width, r.screenshot_height next to width and height.
```

`upload` takes paths (Node), Blobs or Files, or `{ name, data }`; at most 10 files and 25 MB in all (413 `PAYLOAD_TOO_LARGE`), names must differ, and a browser-side failure is 422 `UPLOAD_FAILED` with the page untouched. A server with file bytes switched off answers 404; the older `act(id, { action: "upload", files: [paths on the browser's machine] })` still works. `space` is `"viewport"` (default) or `"screenshot"`; the bounds are checked in the space you chose.

## Vercel AI SDK

`browsa/ai` hands Phantom browser tools to `generateText` / `streamText`. It needs `ai` and `zod` installed; the core package does not.

```ts
import { generateText, stepCountIs } from "ai";
import { openai } from "@ai-sdk/openai";
import { Client } from "browsa";
import { browsaTools } from "browsa/ai";

const { text } = await generateText({
  model: openai("gpt-4o"),
  tools: browsaTools(new Client()),
  stopWhen: stepCountIs(10),
  prompt: "Open https://news.ycombinator.com and tell me the top story. Stop the browser when done.",
});
console.log(text);
```

Tools: `scrape`, `extract`, `createBrowser`, `observe`, `act`, `computer`, `stopBrowser`. `computer` is for models that work from screenshots: one pixel-coordinate action per call (see [Computer actions, PDF and HAR](#computer-actions-pdf-and-har)); the result's `screenshot.scale` tells you how far the image is scaled down. `browsaTools(client, { browser: { country: "de" } })` sets options for `createBrowser`.

## Webhooks

```ts
import { verifySignature } from "browsa/webhooks";
import express from "express";

const app = express();
app.post("/webhook",
  express.raw({ type: "application/json" }),  // raw body!
  (req, res) => {
    const sig = req.header("X-Agents-Signature") || "";
    if (!verifySignature(req.body, sig, process.env.BROWSA_WEBHOOK_SECRET!)) {
      return res.status(401).json({ error: "bad signature" });
    }
    const payload = JSON.parse(req.body.toString("utf-8"));
    // trust payload from here
    res.sendStatus(200);
  });
```

## What you get

| Capability | Notes |
|---|---|
| Typed `Job` + `Webhook` | Full TypeScript types for ESM and CommonJS projects, with `.raw` escape hatch |
| Hosted tiers + reasoning | `llm: "browsa" / "browsa-fast" / "browsa-smart"`, `reasoning`, `models()`, `job.usage` |
| Long-poll waits | `waitForJob({ timeoutMs })` uses server-side `?wait=30` |
| Live step events | `for await (const ev of client.streamJobEvents(jobId, { after }))`; resume with `after: lastN` |
| Webhook signature verify | HMAC-SHA256, constant-time compare, skew check |
| Canonical error envelope | `AuthError`, `InvalidIDError`, `RateLimitError`, etc. |
| `X-Request-Id` propagation | Every error carries `requestId` |
| Zero deps | Audit-friendly, no transitive surface |
| ESM + CJS | Works in any Node 18+ runtime, edge runtimes welcome |

## Advanced

### Progress callbacks for long-running tasks

```ts
const job = await c.runTask({
  task: "...",
  llm: "claude-opus-5-5",
  llmApiKey: "sk-ant-...",
  maxSteps: 80,
  onProgress: (j) => console.log(`step ${j.stepCount}/${j.progressTotal}`),
});
```

### Interactive (input_required) tasks

```ts
let job = await c.createTask({ task: "...", llm: "...", llmApiKey: "..." });
while (!["completed", "failed", "cancelled"].includes(job.status)) {
  job = await c.getJob(job.id, { wait: 30 });
  if (job.status === "input_required") {
    const answer = await prompt(`Agent asks: ${job.inputQuestion}\n> `);
    job = await c.respondToJob(job.id, answer);
  }
}
```

### Sessions: follow-up messages on the same browser

Start a task with `createSession` and the browser stays up after it ends (15 minutes by default, `browserTtlSeconds` up to 3600), so you can send follow-ups that continue on the same page. A follow-up pays no new browser, only the task's steps.

```ts
const s = await c.createSession({ task: "Go to example.com and return the page title.", llm: "browsa" });
const first = await c.waitForJob(s.id);
console.log(first.finalResult);

const turn = await c.runMessage(s.sessionId!, "Now open the Learn more link and tell me its URL and H1");
console.log(turn.finalResult);

const session = await c.getSession(s.sessionId!);
console.log(session.status, session.browser.expiresInSeconds, session.turns.map((t) => t.finalResult));
await c.stopSession(s.sessionId!);
```

`sendMessage` returns the new turn's job right away (use `runMessage` to wait). Model fields you leave out reuse the previous turn's model, but a BYOK `llmApiKey` must be sent again on every message. A closed browser throws an `APIError` with `code === "BROWSER_EXPIRED"`; a turn still running throws `code === "SESSION_BUSY"`.

### JA3-spoofed sessions (TLS fingerprint)

```ts
await c.runTask({
  task: "Hit a TLS-fingerprinted site",
  llm: "claude-opus-5-5", llmApiKey: "sk-...",
  ja3Profile: "macos_chrome_137",
});
```

### Observe and act (no Playwright)

Read a running browser's page as compact text with element ids, then act on the ids. Each `act` returns what changed, not the whole page.

```ts
const b = await c.createAgent({ ttl: "10m" });
await c.act(b.id, { action: "navigate", url: "https://example.com/login" });
const view = await c.observe(b.id);
console.log(view.text);                    // [3] textbox "Email"  empty …
const r = await c.act(b.id, { action: "type", id: 3, text: "ada@example.com" });
console.log(r.status, r.text);             // ok  ~ [3] textbox "Email"  value "ada@example.com"
await c.act(b.id, { action: "click", role: "button", name: "Sign in" });
```

`status` is `ok`, `failed`, `blocked`, `challenge` or `stale`; none of them throws. `stale` means the ids came from a view the server no longer has (`ids_reset` is true): nothing was done and `text` carries a new view. Both calls are free. Format and actions: <https://browsa.io/docs#agents-observe>.

A captcha Browsa solves in your browser (reCAPTCHA, hCaptcha, Turnstile) is charged per solve, and each one is listed in the browser's `captcha`. `createAgent({ captcha: "off" })` keeps Browsa from touching the browser.

To ask for one solve yourself (on either engine), call `solveCaptcha(id, { type? })`; for a saved profile's open browser, `solveProfileCaptcha(profileId, { type? })`. Without `type` Browsa looks for the captcha on the open pages. A solved captcha is charged (`charged_usd`); a miss comes back as `ok: false` with a `reason`, it does not throw. A solve takes up to about 80 seconds; one at a time per browser (409 `CAPTCHA_BUSY`), and 409 `HELD_BY_HUMAN` (`HeldByHumanError`) while a person controls the browser in the live view.

```ts
const r = await c.solveCaptcha(b.id, { type: "turnstile" });
if (!r.ok) console.log(r.reason, r.message);
```

### Downloads and Phantom Live

Files a browser downloads are kept with the browser, not on your machine, so Playwright's `download.saveAs()` cannot reach them. List and fetch them through the API before you stop the browser:

```ts
const files = await c.listDownloads(b.id);          // [{ name, size, modified_at }]
const bytes = await c.downloadFile(b.id, files[0].name);
```

With Playwright the name is the last part of `await download.path()`.

`createLiveLink` gives a link that shows a running browser in any web browser, to watch or to take over:

```ts
const link = await c.createLiveLink(b.id, { scope: "control", ttlSeconds: 600 });
console.log(link.live_url);                         // opens once; make one per person
```

`scope` is `"view"` (default) or `"control"`. Both calls are free.

## Captcha solving

`CaptchaClient` is a client for Browsa's captcha API: `createTask`, `getTaskResult` and `getBalance`, plus reports and callbacks, in the format CapSolver, Anti-Captcha, CapMonster and 2Captcha's v2 API share. Same key and credits as the browser API. Failed and unsolvable tasks are not charged. Measured pass rates per type: <https://browsa.io/captcha>.

```ts
import { CaptchaClient, CaptchaError, captchaTasks as tasks } from "browsa";

const cap = new CaptchaClient();          // BROWSA_API_KEY; https://captcha.browsa.io (or BROWSA_CAPTCHA_URL)
const sol = await cap.solve(tasks.recaptchaV3("https://example.com/login", "6Lc...", { pageAction: "login" }));
sol.gRecaptchaResponse;                    // typed by the builder; sol.taskId is the task id

const { text } = await cap.solve(tasks.imageToText(fs.readFileSync("captcha.png")));
await cap.getBalance();                    // credits
```

Builders: `imageToText`, `recaptchaV2`, `recaptchaV3`, `turnstile`, `recaptchaV2Classification` (and `awsWafClassification`, `slider`). Each takes `proxy` (a URL string or `{ type, host, port, username, password }`); without one the proxyless type is used.

A task copied from code for another service works as it is: `RecaptchaV2TaskProxyless`, `TurnstileTask`, `NoCaptchaTaskProxyless` and the like are sent under Browsa's names (`normalizeCaptchaTask`). Errors throw `CaptchaError` with the API's `code`.

`solve` does not poll on a timer: it asks the API to hold each call until the task ends, so a 7 s solve is answered at 7 s. The solution says what it cost and how long it took, and you can report whether the site took it:

```ts
const sol = await cap.solve(tasks.turnstile("https://example.com", "0x4AAAA..."));
sol.cost;            // { charged: true, amount: 0.008, unit: "credits", note: "Charged once, for this solve." }
sol.solveSeconds;    // 6.42
await cap.reportCorrect(sol.taskId);     // the site took it
// await cap.reportIncorrect(sol.taskId); // or: the site refused it (one report per task, within 15 minutes)

for (const t of await cap.listTypes()) { // every type: status, parameters, price, measured pass rate (no key sent)
  console.log(t.type, t.status, t.price.creditsPerSolve, t.required.map((p) => p.name));
}
```

More builders: `geetestSlideV3`, `geetestSlideV4`, `cloudflareChallenge`, and the question, drag and box types:

```ts
const { text } = await cap.solve(tasks.textQuestion("If tomorrow is Saturday, what day is today?"));
const { coordinates } = await cap.solve(tasks.dragDrop(background, [piece1, piece2]));   // one { x, y } per piece
const { bounding_boxes } = await cap.solve(tasks.boundingBox(picture, "the red car"));   // { xMin, yMin, xMax, yMax }
```

A failed solve is free; `CaptchaError` carries `fix` (what to change) and `charged`. An incorrect report refunds that solve once, within the workspace's report limits: `refunded` in the answer says whether a refund was made.

### Callbacks

Pass `callbackUrl` and the API also POSTs the finished answer (the JSON `getTaskResult` gives) to your public `https://` endpoint. `getTaskResult` keeps working, and the result stays there for 10 minutes.

```ts
const sol = await cap.solve(tasks.turnstile("https://example.com", "0x4AAAA..."), { callbackUrl: "https://hooks.example.com/captcha" });
const secret = await cap.callbackSecret();        // hex; cap.rotateCallbackSecret() replaces it
```

Your endpoint does three things:

```ts
import express from "express";
import { verifySignature } from "browsa/webhooks";

const seen = new Set<string>();
app.post("/captcha", express.raw({ type: "application/json" }), (req, res) => {
  if (!verifySignature(req.body, req.header("X-Browsa-Signature") ?? "", secret)) return res.sendStatus(401);
  const msg = JSON.parse(req.body.toString("utf-8"));
  if (msg.type === "callback.verify") return res.json({ challenge: msg.challenge });   // once per host
  if (seen.has(msg.taskId)) return res.sendStatus(200);                                // a repeat
  seen.add(msg.taskId);
  // use msg.solution (or msg.errorCode), msg.cost, msg.solveSeconds
  res.sendStatus(200);
});
```

- **Host check, once per host.** Before the first callback to a host the API POSTs `{"type": "callback.verify", "challenge": "..."}`; answer 2xx with `{"challenge": "<the same value>"}` within 6 s. Until the host has answered, `createTask` throws `ERROR_INVALID_CALLBACK_URL` (no task, no charge). Send one task first and let it finish before a burst.
- **Signature on every delivery.** `X-Browsa-Signature: t=<unix seconds>, v1=<hex>` is HMAC-SHA256 with the secret's bytes as key over `"<t>.<raw body>"`; `verifySignature` checks it and refuses a delivery older than 5 minutes.
- **De-duplicate on `taskId`.** A delivery can arrive more than once.

One host receives at most 60 requests a minute. The URL must be `https://` on a public host name, port 443 or 8443.

Coming from a library that cannot be pointed at another server:

```ts
import { TwoCaptchaSolver as Solver, useWithAntiCaptcha } from "browsa";
const solver = new Solver("agt_live_...");        // same calls as @2captcha/captcha-solver
const { data } = await solver.recaptcha({ pageurl: "https://example.com", googlekey: "6Le-..." });

useWithAntiCaptcha(require("@antiadmin/anticaptchaofficial"));   // its requests go to Browsa
```

CapSolver clients (`baseUrl`) and CapMonster's (`serviceUrl`) take a base URL as they are.

## Docs

- API reference: <https://browsa.io/docs>
- Docs: <https://browsa.io/docs>
- Support: <mailto:support@browsa.io>

## License

MIT.
