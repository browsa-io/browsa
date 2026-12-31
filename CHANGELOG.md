# Changelog

Covers npm `browsa`, PyPI `browsa` and npm `@browsa/mcp`. The two `browsa` SDKs share a version number; `@browsa/mcp` has its own. A heading that names packages covers only those. The integrations keep their own changelogs: [langchain-browsa](integrations/langchain-browsa/CHANGELOG.md), [crewai-browsa](integrations/crewai-browsa/CHANGELOG.md), [n8n-nodes-browsa](integrations/n8n-nodes-browsa/CHANGELOG.md).

## 0.30.0 (npm `browsa` and PyPI `browsa`) and `@browsa/mcp` 0.32.0, 2026-12-31

- npm `browsa` CLI: `browsa fetch` takes `--scroll N` (0 to 20) and prints `scrolled: N` to stderr.
- Docs: `fingerprintSeed` / `fingerprint_seed` now also works on Windows, macOS and Android (Chrome family; the Firefox family stays Linux only). Docstrings, READMEs and the `@browsa/mcp` argument descriptions say so.
- npm and PyPI `browsa`: `scrape` takes `scroll` (0 to 20 windows to scroll before the read) and the answer has `scrolled`. `select` rules can take `regex`, `number` and `fields`. TypeScript types `select`, `selected`, `scroll` and `scrolled` (`SelectRule`, `SelectedValue`).
- `@browsa/mcp`: `fetch_page` takes `scroll`, and the answer says how many windows were scrolled.
- No breaking change.

## `@browsa/mcp` 0.31.0, 2026-12-30

- Changed: the bundled captcha type catalogue is refreshed to the live API: 57 types, 48 live (was 34 live). Newly known with no network: `PrivateCaptchaTask`, `TrustCaptchaTask`, `CaptchaEuTask` (each with its ProxyLess variant), `CaptchaFoxTask` (and ProxyLess), `IconCaptchaTask`, `GeeTestWordTask`, `ProsopoImageTask`, `ProsopoSlideTask`, `FunCaptchaClassification`, `ArCaptchaTask`. Online the server already read the live list; this matters offline and with `BROWSA_CAPTCHA_CATALOGUE=bundled`.
- The `browsa` SDKs stay 0.29.0: their task type lists already name every live type.
- No breaking change.

## `@browsa/mcp` 0.30.0, 2026-12-30

- New: `fetch_page` takes `max_age` (seconds, 0 to 172800): a repeat read of the same URL with the same options may be answered from a saved copy, and the answer says how old it is. Without it the page is read fresh.
- No breaking change.

## `@browsa/mcp` 0.29.0, 2026-12-29

- New: `fetch_page` takes `main_content`: Markdown without the site's menus, header, footer and side columns.
- Changed: when a site says it does not allow AI agents (`challenge.kind: "agents_refused"`, not charged), `fetch_page` tells the agent to stop and tell the user. It used to suggest opening the page in a browser.
- The `browsa` SDKs stay 0.29.0: they already pass `mainContent` / `main_content` through on scrape, batch and crawl.
- No breaking change.

## 0.29.0 (npm `browsa` and PyPI `browsa`), `@browsa/mcp` 0.28.0 and `create-browsa-app` 0.2.0, 2026-12-29

- Scrape price: $0.001 a page, $0.005 when a browser on a residential address read it, data included (`proxy_data: "included"`). Sign-in pages (`challenge.kind: "login_required"`) and pages with no content (`error_code: "EMPTY_PAGE"`) are free. Docstrings, READMEs and templates state the new price.
- New: `formats: ["data"]` returns the JSON a page embeds (`data`, `data_truncated`). TypeScript types it (`ScrapeData`, `ScrapeFields`).
- Command line: `browsa fetch --format data`.
- `@browsa/mcp` 0.28.0: `fetch_page` takes `format: "data"`, and says what to do for a sign-in page or an empty page (an empty page used to be answered as `ok`).
- `create-browsa-app` 0.2.0: templates depend on `browsa` ^0.29.0 and state the new prices.
- No breaking change.

## 0.28.0 (npm `browsa` and PyPI `browsa`) and `@browsa/mcp` 0.27.0, 2026-12-29

- New: robot sign-in hand-off. A robot on a saved profile waits when the site signs it out: `Robot.waitingFor` (`"sign_in"`) and `waitingSince` (Python `waiting_for`, `waiting_since`). `robots.signIn(id)` / `robots.sign_in(id)` opens the saved profile and returns the session with a single-use `live_url`; `robots.resume(id)` now also returns `run`, the run of the rows the sign-out stopped (`null` when none). Scheduled runs during the wait have status `skipped` (free; terminal in `ROBOT_RUN_TERMINAL`). New webhook event `robot.needs_sign_in`; new error code `ROBOT_NO_PROFILE` (409, in `PROFILE_ERROR_CODES`). Python `AsyncClient.create_task` names `remember`.
- `@browsa/mcp` 0.27.0: `list_robots` shows `waiting_for` and `waiting_since`; `get_robot_run` can answer `skipped`; new tools `robot_sign_in` (returns the live link) and `resume_robot` in the `robots` group (now 5 tools, 78 in all).
- No breaking change.

## 0.27.0 (npm `browsa` and PyPI `browsa`) and `@browsa/mcp` 0.26.0, 2026-12-29

- New: memory. `remember: true` (Python `remember=True`) on `createTask` / `runTask` and `createSchedule` (`create_task`, `run_task`, `create_schedule`, also on `AsyncClient`): Browsa remembers the steps of a successful run and repeats them the next time the same task runs. It costs the same as the task. The finished job has `memory` (`state`: `recorded`, `replayed`, `partial` or `skipped`, `stepsReplayed`, optional `reason`; Python `job.memory.steps_replayed`), new type `JobMemory`. `limits().features.memory` says whether it is on; otherwise the API answers 400 `MEMORY_UNAVAILABLE`, and 400 `MEMORY_CONFLICT` for `recordRecipe`, secrets, a saved profile or the Firefox family.
- `@browsa/mcp` 0.26.0: `run_task` and `create_schedule` take `remember`; `run_task` and `get_job` answer with `memory` when present and with `recipe_draft_id`; `run_task` takes `record_recipe`. New group `recipes` (4 tools): `list_recipes`, `run_recipe` (with `wait_seconds` the output, status, error and credits come back in the same call), `get_recipe_run`, `activate_recipe` (the draft a `record_recipe` run recorded becomes a recipe). 76 tools with `all`.
- No breaking change.

## 0.26.1 (npm `browsa` and PyPI `browsa`), 2026-12-28

- Fix: a create call that fails before anything is sent (certificate check, name lookup, refused connection) now raises the normal network error with the real cause, at once. It used to be reported as `CreateTimeoutError` (`CREATE_TIMEOUT`) with a warning that the browser may have been created. Python and TypeScript.
- New: schedule objects carry `engine` (`"chrome"` or `"firefox"`), Python `Schedule.engine`, TypeScript `Schedule.engine`.
- `@browsa/mcp` stays 0.25.0.
- No breaking change.

## 0.26.0 (npm `browsa` and PyPI `browsa`) and `@browsa/mcp` 0.25.0, 2026-12-28

- New: `connectPlaywright` (Python `connect_playwright`, sync and async) connects a Firefox family browser (`engine: "firefox"`, the answer has `playwright_ws`) with Playwright's `firefox.connect`; the Chrome family still uses CDP. It warns when the installed Playwright major.minor differs from the one the API pins (`limits()` `engine_features.firefox.playwright_version`, 1.62), and a failed connect names the mismatch.
- `@browsa/mcp`: the `start_browser` `engine` description says the tool only returns the address and that CDP-driving tools need the Chrome family.
- No breaking change.

## 0.25.0 (npm `browsa` and PyPI `browsa`) and `@browsa/mcp` 0.24.0, 2026-12-28

- New: `updateSchedule(id, { enabled, name, intervalSeconds })` (Python `update_schedule(id, enabled=, name=, interval_seconds=)`, also on `AsyncClient`) sends `PATCH /v1/schedules/{id}`; fields left out stay as they are. `setScheduleEnabled` stays.
- `@browsa/mcp` 0.24.0: new tool `update_schedule` in the `schedules` group (pause, rename or change the interval).
- Docs: `crawl` says `maxPages` / `max_pages` is at most 200 (default 25).
- No breaking change.

## 0.24.1 (npm `browsa` and PyPI `browsa`) and `@browsa/mcp` 0.23.0, 2026-12-28

- Fix: the `FingerprintCheck` type (TypeScript and Python) now lists `"android"` among the systems and types `exit` as `"home"` or `"datacenter"`, as the API returns them. README text names Android (phone).
- `@browsa/mcp` 0.23.0: three read-only tools in a new `fingerprints` group, free: `fingerprint_checks`, `generate_fingerprints` (Linux only; `count`, optional `seed`), `verified_fingerprint` (Linux only).
- New: `fingerprintSeed` (Python `fingerprint_seed`) on `createAgent` / `createProfile` (`create_agent` / `create_profile`), sent as `fingerprint_seed`: the browser wears the graphics card, screen, CPU cores and memory of the fingerprint that seed gives in `generateFingerprints()` or `verifiedFingerprint()`, and a saved profile keeps them. Limits: Linux and the Chrome family only; not together with `screenResolution`, `cores` or `deviceMemory`. New error codes (400, `ProfileError`): `INVALID_FINGERPRINT_SEED`, `FINGERPRINT_SEED_UNSUPPORTED`, `FINGERPRINT_SEED_CONFLICT`.
- `@browsa/mcp` 0.23.0: optional `fingerprint_seed` on `start_browser` and `create_profile`, same limits.
- `fingerprintChecks()` now counts only the identity a browser gets at launch.
- No breaking change.

## 0.24.0 (npm `browsa` and PyPI `browsa`) and `@browsa/mcp` 0.22.0, 2026-12-27

- New: phone identity. `osType: "android"` (Python `os_type="android"`) on `createAgent` / `createProfile` (`create_agent` / `create_profile`) gives a browser that presents itself as Chrome on a real Android phone: one of 9 models drawn automatically, Android 13 to 15, touch, phone screen. A saved profile keeps its phone. Limits: Chrome family only (the Firefox family answers 400), `screenResolution` does not apply, the model cannot be chosen, and it is a phone browser: it does not run Android apps. The SDKs pass the value through; the API does the check.
- `@browsa/mcp` 0.22.0: the `os_type` input of `create_profile`, `open` and the legacy browser tools lists `"android"` with the same limits.
- n8n node: the Operating System option gains Android (Phone).
- No breaking change.

## 0.23.0 (npm `browsa` and PyPI `browsa`), 2026-12-26

- New: real-device fingerprints, included with browser usage. npm `browsa`: `fingerprintChecks()` (`GET /v1/fingerprints/checks`, what was measured on the live browser engine per system, detector and exit), `generateFingerprints(opts)` and `verifiedFingerprint(opts)` (`POST /v1/fingerprints/generate` and `/verified`, Linux only: Windows and Mac identities are applied at launch), `upgradeProfileIdentity(id)` (`POST /v1/profiles/{id}/identity/upgrade`: a saved Windows profile made before 2026-12-25 21:57 UTC wears the current Windows identity from its next launch). PyPI `browsa`: `fingerprint_checks()`, `generate_fingerprints(...)`, `verified_fingerprint(...)`, `upgrade_profile_identity(profile_id)`, also on `AsyncClient`. Types: TypeScript `FingerprintChecks`, `FingerprintCheck`, `GeneratedFingerprint`, `VerifiedFingerprint`, `IdentityUpgrade`; Python `FingerprintChecks`, `FingerprintCheck`, `IdentityUpgrade`.
- Profiles carry `identity_upgrade_available` (true when the upgrade would succeed). New profile error codes: `NOT_WINDOWS`, `NOT_CHROME_FAMILY`, `ALREADY_CURRENT` (`ProfileError`).
- `@browsa/mcp` is unchanged.
- No breaking change.

## 0.22.0 (npm `browsa` and PyPI `browsa`), 2026-12-24

- New: ask Browsa to solve the captcha on the page of an open browser. npm `browsa`: `solveCaptcha(id, { type? })` (`POST /v1/agents/{id}/captcha/solve`) and `solveProfileCaptcha(id, { type? })` (`POST /v1/profiles/{id}/captcha/solve`). PyPI `browsa`: `solve_captcha(id, type=None)` and `solve_profile_captcha(id, type=None)`, also on `AsyncClient`. They return the attempt (`ok`, `kind`, `reason`, `charged_usd`, ...); a miss is `ok: false`, not an error. Command line: `browsa browser captcha <id>` and `browsa profiles captcha <id>`, each with `--type`.
- `@browsa/mcp` is unchanged: `act` with `solve_captcha` already works on a browser opened on a saved profile.

## 0.21.0 (npm `browsa`, PyPI `browsa` and `@browsa/mcp`; `create-browsa-app` 0.1.2), 2026-12-24

- `@browsa/mcp` bug fix: `open` with a profile started a new temporary browser instead of the saved profile (it sent the profile id to the browser endpoint, which ignores it, so an empty paid browser opened and the profile stayed closed). It now opens a session on the saved profile (`POST /v1/profiles/{id}/sessions`), and `close` ends that session (`DELETE /v1/profiles/{id}/sessions`), which saves the profile's cookies and keeps the profile.
- `@browsa/mcp`: the profile tools pass the fields the API accepts (`cores`, `device_memory`, `status_label`, `storage_mode`, list filters, `record`, `until_stopped`). New tools in the `profiles` group: `get_profile`, `profile_tags`, `bulk_update_profiles` (the same `settings` on up to 50 profiles), `profile_live` (a single-use Phantom Live link) and `limits` (workspace limits and what each engine supports). `bulk_profiles` takes `permanent` to delete for good.
- npm `browsa` and PyPI `browsa`: `limits()` returns the workspace limits, the engines and what each engine supports (`engine_features`). `bulkProfiles` / `bulk_profiles` take `permanent` to delete for good instead of moving profiles to the trash. `updateProfile` / `update_profile` take `cores` and `deviceMemory` / `device_memory`. `getProfile` / `get_profile` take `includeDeleted` / `include_deleted`; `profileLive` / `profile_live` take `jobId` / `job_id`.
- npm `browsa`: `createProfile` now maps `deviceMemory`, `initialUrl` and `untilStopped` to the API's field names (they were sent under their camelCase names, which the API ignored). PyPI `browsa`: `create_profile` takes `initial_url`, `ttl`, `until_stopped` and `record`; `list_profiles(state=...)` filters by profile state (`state="trashed"` lists the trash).
- New error codes on profile calls: `PROFILE_TRASHED`, `PROFILE_NOT_TRASHED`, `TRASH_EXPIRED`, `TOO_MANY_PROFILES`, `PROXY_REQUIRED` (TypeScript `PROFILE_ERROR_CODES`, Python `ProfileError`). TypeScript `ProfileState` also covers `deleted` and `trashed`.
- Command line (npm `browsa`): `browsa profiles delete` moves a profile to the trash, `--permanent` deletes it for good, and `browsa profiles trash` and `browsa profiles restore` list and restore trashed profiles.
- Wording: the docs say temporary browser and saved profile.
- Captcha API task types: the type lists of npm `browsa` and PyPI `browsa` gain `YandexTextTask`, `AntiPressHoldTask`, `DatadomeSliderTask`, `ProsopoTask`, `CaptchaFoxTask`, `FriendlyCaptchaTask` and their `ProxyLess` forms. Being in the list does not mean a type is live: `GET /types` (`list_types()`) says which are.
- `create-browsa-app` 0.1.2: the `persistent-login` template uses `createProfile`, `openProfile` and `closeProfile` and states the 10 credit price; its templates depend on `browsa` ^0.21.0 (was ^0.9.1).
- No breaking change. Every existing method, tool, command and name works as before.

## 0.20.1 (npm `browsa`, PyPI `browsa` and `@browsa/mcp`), 2026-12-22

- Captcha API task types: `LeminTask` (Lemin fit-the-piece, picture in, answer out) is live. In a measured run through the live API the widget accepted 15 of 16 answers, the median call took 3.5 s, and an answered call costs 0.01 credits. `ArCaptchaTask` is in the type lists of npm `browsa` and PyPI `browsa` but is off on the API: it missed the bar (1 of 4 accepted), so the API answers `ERROR_TASK_NOT_SUPPORTED` (not charged) until it passes. `GET /types` says which types are live now (34 today). The `@browsa/mcp` bundled catalogue is refreshed and marks `ArCaptchaTask` as off.
- Samples: the captcha examples (`examples/captcha-http` in Go, Java, C#, PHP and Ruby, and their README) use a Turnstile test page and key that work, `https://demo.turnstile.workers.dev/` and `1x00000000000000000000AA`. The packages do not change for this.
- No other behaviour change.

## 0.20.0 (npm `browsa`, PyPI `browsa` and `@browsa/mcp`), 2026-12-19

- Deadlines: every HTTP call has a deadline, and create calls have their own (`timeoutMs` and `createTimeoutMs` in npm `browsa`; `timeout` and `create_timeout` in PyPI `browsa`; `BROWSA_MCP_CREATE_TIMEOUT_MS` in `@browsa/mcp`). GET and DELETE are repeated after a timeout, a reset, 429 or a gateway error (at most 2 times, jittered wait).
- Safe retry of browser creation: `createAgent` / `create_agent` / `open` send an `Idempotency-Key` and repeat a create that got no answer with the same key. With still no answer the error is `CREATE_TIMEOUT` (the browser may exist: list your browsers).
- `withReconnect` / `with_reconnect` tell a browser that is gone (`AGENT_NOT_RUNNING`) from one that is unreachable (`BROWSER_UNREACHABLE`).
- `doctor` command: `browsa doctor` and `browsa-mcp --doctor` print one OK or FAIL line per check, each with its fix: key present and well formed (only the last 4 characters shown), API reachable and its latency, key valid, credits above zero, free browser slots. `--browser` also creates one browser, checks the CDP handshake and closes it. Exit code 1 on any FAIL. PyPI `browsa` has no command line, so no doctor there.
- `"none"` as a proxy network on scrape: typed in npm `browsa`, documented in PyPI `browsa`, and accepted by the `@browsa/mcp` `fetch_page` tool.

## 0.19.0 (npm `browsa` and PyPI `browsa`, `@browsa/mcp`), 2026-12-18

- `@browsa/mcp` (new tool group `upload`, off by default): the tool `upload` puts local files into a file input of the page (`files` as paths, at most 10 and 25 MB in all; `id` or `role` + `name`, `tab`), as multipart on `POST /v1/agents/{id}/act`, as the SDKs' `upload` does.
- Exit address: the API accepts `"proxy": {"network": "none"}` on scrape, recipes, `/v1/auto` and tasks (Browsa's own address only, never residential). A request with no proxy uses the automatic exit by default: it starts on Browsa's own address and moves to residential only when the site refuses it. npm `browsa` and PyPI `browsa`: `"none"` is a typed network on tasks, recipe runs and `NetworkProxy`. No other behaviour change.

## 0.18.0 (npm `browsa` and PyPI `browsa`, `@browsa/mcp`), 2026-12-15

- File upload: `act` with the file bytes, as multipart on `POST /v1/agents/{id}/act`. npm `browsa`: `upload(id, files, { id | role + name, tab, session })`, files as paths, Blobs or Files, or `{ name, data }`. PyPI `browsa`: `upload(id, files, id= | role= + name=, tab=, session=)` on `Client` and `AsyncClient`, files as paths, `(name, bytes)` pairs or open binary files. At most 10 files and 25 MB in all (413), unique names, 422 `UPLOAD_FAILED` when the browser refuses a file. The server has file bytes off per workspace and answers 404 where off.
- Computer `space` option: `computer(..., { space: "viewport" | "screenshot" })` / `computer(..., space=...)`: x, y, to_x, to_y in the pixels of the screenshot the API returns. The answer now types `scale`, `screenshot_width` and `screenshot_height`. `browsa/ai` `computer` tool and the MCP `computer` tool (about 481 tokens now) take `space` too.
- Captcha hand-off option: a task pauses and returns a live link when the solver gives up (server side, already live; no SDK change).
- `@browsa/mcp`: `space` on `computer` only. `act` keeps `files` as paths on the browser's machine; it does not upload local bytes.

## 0.17.0 (npm `browsa` and PyPI `browsa`, `@browsa/mcp`), 2026-12-14

The 0.16.0 changes below were never published; they ship in this version. The three API features here are live on production.

- npm `browsa`: `scrape(url, { formats: ["pdf"] })` keeps the API's base64 `pdf` and adds `pdf_bytes` (the decoded file, a Buffer; at most 20 MB, over that the API answers 413 and refunds the credit). `networkLogHar(id, { limit })` returns the browser's network log as a parsed HAR 1.2 document. `computer(id, action, options)` does one pixel-coordinate action (`screenshot`, `mouse_move`, `left_click`, `right_click`, `double_click`, `drag`, `scroll`, `key`, `type`, `wait`) and returns `width`, `height` and the screenshot with its `scale`; `toViewportPoint({ x, y }, scale)` converts a point read off the screenshot to viewport pixels. New types `HarLog`, `ComputerActionName`, `ComputerOptions`, `ComputerResult`, `ComputerScreenshot`. `browsa/ai` has a `computer` tool.
- PyPI `browsa`: the same on `Client` and `AsyncClient`: `scrape(..., formats=["pdf"])` adds `pdf_bytes` (bytes), `network_log_har(id, limit=)`, `computer(id, action, **options)`, `to_viewport_point(x, y, scale)` and the types `ComputerAction`, `ComputerResult`, `ComputerScreenshot`.
- `@browsa/mcp` (new tool group `computer`, off by default): the tool `computer` (about 435 tokens; set `BROWSA_MCP_TOOLS=computer`). The screenshot comes back as an image, the sizes and `scale` as text. The default ten tools cost what they did. `fetch_page` does not take `pdf`: it answers text, and a PDF is not text.
- Tests (mocked HTTP): TypeScript 206, Python 236 passed with 6 skipped (3.11), MCP 220. Live proof against production on 2026-12-14 from the built packages in the repo (owner workspace, one browser per SDK, deleted after): scrape as PDF starts with `%PDF`, `computer` screenshot, a click found on the screenshot and converted with the helper followed the page's link, the HAR parsed (1.2, entries present).

## 0.16.0 (npm `browsa` and PyPI `browsa`), 2026-12-12 (prepared, not published)

- npm `browsa`: connect from code and survive a cut connection. New: `cdpUrl(id)` (a fresh CDP address; retries network errors, 502/503/504 and 409 `AGENT_NOT_RUNNING` up to 5 times with 0.5 s to 8 s waits, raises 401, 402, 404 and other 4xx at once), `connectPlaywright(id)`, `connectPuppeteer(id)` and `withReconnect(id, fn, { maxReconnects, framework })`. `withReconnect` fetches a fresh address and calls `fn` again (from its beginning) when the socket is cut while the browser still runs, up to `maxReconnects` times (default 3); it raises `BrowsaError` `AGENT_NOT_RUNNING` with `body.stop_reason` when the browser was stopped, expired or out of credits, and `RECONNECT_LIMIT` when it gave up. Playwright and Puppeteer stay optional: loaded when first used, with a plain error if missing. `connect()` is unchanged.
- PyPI `browsa`: the same on `Client` and `AsyncClient`: `cdp_url(id)`, `connect_playwright(id)` and `with_reconnect(id, fn, max_reconnects=3)` (Playwright only; no Puppeteer in Python).
- Also: a reconnect retries the connect itself when the host is unreachable for a moment, and a browser that is already gone (404) counts as stopped. `connectPuppeteer` looks up the socket address itself, because Puppeteer does not send the API key for that call.
- Tests: TypeScript 197, Python 229 passed with 7 skipped (3.11). Live proof against production (`examples/reconnect-live/`, not in CI): attach, cut connection, reconnect on the same page, typed stop error, in TypeScript, Python and Puppeteer.

## 0.15.0 (npm `browsa` and PyPI `browsa`), 0.16.0 (`@browsa/mcp`), 2026-12-08

- npm `browsa`: `createAgent` and `createProfile` take `matchExit` (true: the timezone and languages stay automatic and follow the exit at every launch); `updateProfile` takes `matchExit` and `resetLocation` (the same thing on an update: true clears the pinned timezone and languages, and the answer carries `exit_check`). Together with a pinned `timezone` or `languages` the API answers 400. The CLI has `browsa profiles create --match-exit` and `browsa profiles update <id> --match-exit | --reset-location`. Read only where the exit check is switched on.
- PyPI `browsa`: the same on `Client` and `AsyncClient`: `create_agent(match_exit=)`, `create_profile(match_exit=)`, `update_profile(match_exit=, reset_location=)`.
- npm `browsa` and PyPI `browsa`, response fields (all optional): the browser object has `control_by` (`{kind: "user" | "link" | "key", you}`, only while `control` is "human") and `proxy_id` (a temporary browser started with a saved proxy); a saved profile read has `trashed_at` and `purge_after`; the new type `LimitsFeatures` (TypeScript) describes `features` of `GET /v1/limits`; an error has `names` (the `NAME_TAKEN` list; `err.names`).
- `@browsa/mcp`: `start_browser` and `create_profile` take `match_exit`; `update_profile` takes `match_exit` and `reset_location`. The default ten tools cost what they did.

## 0.14.0 (npm `browsa` and PyPI `browsa`), 0.15.0 (`@browsa/mcp`), 2026-12-08

No breaking change. Each feature works where the API has it switched on; elsewhere its fields are absent and its routes answer 404.

### Added on 2026-12-08: Phantom, Firefox family

- npm `browsa`: `createAgent`, `createProfile` and `createTask` / `runTask` take `engine` (`"chrome"`, the default, or `"firefox"`; type `Engine`). The answers type `engine` and `playwright_ws`, the socket of a Firefox family browser: connect with Playwright 1.62.x, `firefox.connect(agent.playwright_ws, { headers: { "X-API-Key": apiKey } })`.
- PyPI `browsa`: the same on `Client` and `AsyncClient`: `create_agent(engine=)`, `create_profile(engine=)`, `create_task(engine=)` / `run_task(engine=)`; `BrowserUsageFields` and `ProfileFields` have `engine` and `playwright_ws`.
- `@browsa/mcp`: `start_browser`, `create_profile` and `run_task` take `engine`; `start_browser` and the profile tools show `playwright_ws` when the API sends it. The default ten tools cost what they did.
- The Firefox family has no CDP, so `cdp_http` and `cdp_url` are absent on it. Not available on it: cookie import and export, fingerprint options, downloads, observe and act, the network log, extensions and a start URL; Linux identities only. The API answers `ENGINE_UNSUPPORTED` for those. `engine` already reached the API on earlier SDK versions as an extra option; it is now typed and documented.

### Added on 2026-12-08: organising, bulk work, export and proxy controls

- npm `browsa`: `createProfile` and `updateProfile` take `statusLabel` (a label of your own such as `active`, `warming_up`, `banned`; `null` clears it on update) and `storageMode` (`"keep"` or `"clear_on_close"`: every browser on the profile starts with empty storage). `listProfiles` takes `statusLabel`, `q` (search: free words, `tag:x`, `status:x`, `state:x`) and `includeDataUsed`. New methods: `setProfileStatus(ids, label)`, `bulkUpdateProfiles(ids, settings)`, `bulkOpenProfiles(ids, { maxBrowsers })`, `bulkCreateProfiles({ count, fromProfileId | settings, proxyIds, namePattern, start })`, `exportProfile(id, { cookies })`, `importProfile(document, { name, proxy, proxyId, persistSession })`, `workspaceSettings()`, `setWorkspaceSettings({ require_proxy })`, `createProxy(fields)`, `updateProxy(id, fields)` (both take `rotate_url`) and `rotateProxy(id)`. `importProfileCookies` also takes a storageState object, and a string with `{ format: "header" | "auto", domain, persistSession }`; its answer may carry `repaired`, `format` and `ignored`. Types `ProfileDataUsed`, `ProfileStorageMode`, `ProfileDocument`, `ProfileBulkOpenResult`, `ProfileBulkCreateResult`, `BulkCreateProfilesOptions`, `ImportProfileOptions`, `WorkspaceSettings`, `ProxyRotation`; `ProfileFields` has `status_label`, `storage_mode` and `data_used`.
- PyPI `browsa`: the same on `Client` and `AsyncClient`: `create_profile(status_label=, storage_mode=)`, `update_profile(status_label=, storage_mode=)`, `list_profiles(status_label=, q=, include_data_used=)`, `set_profile_status`, `bulk_update_profiles`, `bulk_open_profiles(ids, max_browsers=)`, `bulk_create_profiles(count, from_profile_id= | settings=, proxy_ids=, name_pattern=, start=)`, `export_profile(id, cookies=)`, `import_profile(document, name=, proxy=, proxy_id=, persist_session=)`, `workspace_settings`, `set_workspace_settings(require_proxy=)`, `create_proxy`, `update_proxy`, `rotate_proxy`, and `import_profile_cookies(id, cookies, format=, domain=, persist_session=)`. Typed dict `ProfileDataUsed`; `ProfileFields` and `CookieImportResult` have the new keys.
- `@browsa/mcp`: seven tools in the `profiles` group (now 24; `BROWSA_MCP_TOOLS=all` lists 61): `set_profile_status`, `bulk_create_profiles`, `bulk_open_profiles`, `export_profile`, `import_profile`, `rotate_proxy` and `workspace_settings`. `export_profile` writes the profile to a file on the machine the server runs on and `import_profile` reads one: the cookies are never shown to the model. The profile tools show `status_label`, `storage_mode` and `data_used` when the API sends them. The default ten tools cost what they did.

### Added on 2026-12-07: trash, exit check, human hold, network log

- npm `browsa`: `deleteProfile(id, { permanent })` returns the trash answer (`ProfileTrashed`, with `purge_after`) when the profile went to the trash, and nothing when it was deleted for good. New methods `listTrashedProfiles({ limit })`, `restoreProfile(id)` (`ProfileRestored`) and `networkLog(agentId, { since, limit })` (`NetworkLog`, `NetworkEntry`). Typed `exit_check` (`ExitCheck`) and `control` on a browser. New error class `HeldByHumanError` (409 `HELD_BY_HUMAN`, with `retryAfterS`): `act()` and the captcha solve call are refused while a person is controlling the browser in the live view. `ProfileState` adds `"trashed"`; `ProfileFields` has `trashed_at` and `purge_after`.
- PyPI `browsa`: the same on `Client` and `AsyncClient`: `delete_profile(id, permanent=)`, `list_trashed_profiles(limit=)`, `restore_profile`, `network_log(agent_id, since=, limit=)`, `HeldByHumanError` (`retry_after_s`), typed dicts `ExitCheck`, `NetworkEntry`, `NetworkLog`.
- `@browsa/mcp`: `list_trashed_profiles`, `restore_profile` and `network_log` in the `profiles` group; `delete_profile` takes `permanent` and reports the trash; `HELD_BY_HUMAN` is a plain tool error that says to wait and retry.

### Notes

- An exported profile contains live sign-ins: whoever holds the file can use the accounts the profile is signed in to. Store it like a password. Export and import need an API key without scopes or with the `profiles:write` scope.
- Bulk create and bulk open need an `Idempotency-Key`. The SDKs and the MCP server send a random one when you pass none; pass your own to make a retry safe.
- `deleteProfile` / `delete_profile` used to return nothing in every case. Where the trash is on it now returns the trash answer.

## 0.13.0 (npm `browsa` and PyPI `browsa`), 0.14.0 (`@browsa/mcp`), 2026-12-03

No breaking change. Every existing method, tool, command and name works as before. Jobs can now run on a saved profile from the SDKs, and the profile's size and state are typed.

### Added

- npm `browsa`: `scrape`, `extract` and `auto` take `profileId` (sent as `agent_id`): the page is read in the saved profile's own Phantom browser. Synchronous calls only (the API answers 400 with `async`, batch and crawl); `proxy`, `country` and `os` are refused with it. `PROFILE_ERROR_CODES` adds `PROFILE_IN_USE` (409): one automated job per profile at a time (a task, a robot row or a page read); nothing is charged, retry when the other run ends. `ProfileFields` has `storage_bytes`, `storage_measured_at`, `storage_included_bytes`, `storage_extra_usd_per_30d`, `storage_over_limit` and, optional because not every API version sends them yet, `state` (`open`, `closed`, `deleted`) and `used_by` (`{ robots, schedules, running_job }`). `OpenSession` has `started_by` (`SessionStartedBy`). `Schedule` has `agentId`; `createSchedule` takes `profileId`. `CookieImportResult` may carry `adjusted`. Docs for `createTask`, `createSchedule` and the robot methods state the rule for a task on a profile: a closed profile opens its browser for the task and closes it when the task ends (billed per minute); `keepBrowser` or `keepOpen` keeps it open; a profile that was already open is reused and left open; a robot run needs the profile closed.
- PyPI `browsa`: the same on `Client` and `AsyncClient`: `scrape(profile_id=)`, `extract(profile_id=)`, `auto(profile_id=)`, `create_schedule(profile_id=)`, `ProfileError` code `PROFILE_IN_USE`, `Schedule.agent_id`, typed dicts `SessionStartedBy` and `ProfileUsedBy`, the new `ProfileFields` keys, `CookieImportResult.adjusted`.
- CLI: `browsa fetch <url> --profile-id <profile id>` (also as `browsa scrape`), a new `browsa extract <url> --prompt "..." [--schema FILE] [--profile-id <profile id>]`, and `browsa profiles get` prints `state` and `size` when the API sends them.
- `@browsa/mcp`: `fetch_page` takes `profile` (the default country is not sent with it); `create_schedule` takes `profile_id`; `list_robots` shows each robot's `profile_id`; `list_profiles` and the profile tools show `state`, the saved-data size and `used_by` when the API sends them. `PROFILE_IN_USE` is a plain tool error ("another automated job is using this saved profile; wait for it to finish and try again; nothing was charged"). The descriptions of `run_task`, `create_schedule`, `list_robots` and `run_robot` mention the one-job rule. The default ten tools grow from about 1,903 to 1,936 tokens (table in the README).

### Notes

- A robot is created in the dashboard or with the API; `@browsa/mcp` lists and runs robots but does not create them, so the profile of a robot is set there.

## 0.13.1 (`@browsa/mcp`), 2026-12-03

- `@browsa/mcp`: new `delete_extension` tool (by id) in the `profiles` group, and `add_extension` takes `zip_path`, a local `.zip` of up to 20 MB, as an alternative to `store_url`. The `profiles` group now has fourteen tools (`BROWSA_MCP_TOOLS=all` lists 51). The default ten tools are unchanged.

## 0.12.0 (npm `browsa` and PyPI `browsa`), 0.13.0 (`@browsa/mcp`), 2026-12-03

No breaking change. Every existing method, tool, command and name works as before. Saved profiles gain editable settings, timezone and languages, reopening the last tabs, cookies and extensions. All are free of charge.

### Added

- npm `browsa`: `updateProfile` takes `initialUrl`, `screenResolution`, `webrtcMode`, `geolocationMode`, `geolocationData`, `mediaDevicesMode`, `portScanProtection`, `captcha`, `timezone`, `languages`, `startup` and `extensions` (only while no browser is open; applies from the next open). `createProfile` takes `timezone`, `languages`, `startup` and `extensions`. New methods `profileCookies(id, { domain })`, `importProfileCookies(id, cookies | cookiesTxt)`, `listExtensions()`, `addExtension({ storeUrl } | { file })` and `deleteExtension(id)`. Types `Cookie`, `CookieImportResult`, `Extension`, `ExtensionRef`, `ProfileStartup`; `ProfileFields` has `timezone`, `languages`, `startup`, `extensions` and `last_tabs`. `PROFILE_ERROR_CODES` adds `SETTING_FIXED`, `EXTENSION_NOT_FOUND` and `EXTENSION_LIMIT`.
- PyPI `browsa`: the same on `Client` and `AsyncClient`: `update_profile(initial_url=, screen_resolution=, webrtc_mode=, geolocation_mode=, geolocation_data=, media_devices_mode=, port_scan_protection=, captcha=, timezone=, languages=, startup=, extensions=)`, `create_profile(timezone=, languages=, startup=, extensions=)`, `profile_cookies`, `import_profile_cookies`, `list_extensions`, `add_extension(store_url= | file=)`, `delete_extension`. Typed dicts `Cookie`, `CookieImportResult`, `Extension`, `ExtensionRef`.
- CLI: `browsa profiles update <id> [--timezone ... --languages ... --startup ... --extensions ... --resolution ... --url ...]`, `browsa profiles cookies export <id> [--domain d] [--out file]`, `browsa profiles cookies import <id> <file>` (JSON or cookies.txt), `browsa extensions list|add|delete`; `profiles create` takes `--timezone`, `--languages`, `--startup`, `--extensions`.
- `@browsa/mcp`: `profile_cookies`, `import_profile_cookies`, `list_extensions` and `add_extension` in the `profiles` group (now thirteen tools; `BROWSA_MCP_TOOLS=all` lists 50). `update_profile` takes the settings above; `create_profile` takes `timezone`, `languages`, `startup` and `extensions`. The default ten tools cost what they did.

### Notes

- A timezone or language that does not match the exit country can look unusual to a site. Automatic (the default) follows the exit country.
- An extension is visible to sites that look for it and can open its own welcome tab when the browser starts.

## 0.11.0 (npm `browsa` and PyPI `browsa`), 0.12.0 (`@browsa/mcp`), 2026-12-03

No breaking change. Every existing method, tool, command and name works as before. The SDKs now cover all of `/v1/profiles`.

### Added

- npm `browsa`: `cloneProfile(id, { name, tags, proxy, proxyId })`, `bulkProfiles(ids, action, { tags })`, `profileTags()`. `createProfile` takes `tags` and `favorite`. `updateProfile` takes `tags`, `favorite` and the location: `proxy` (an object, or `null` for none), `proxyId` or `country`. `listProfiles` takes `tag`, `favorite`, `includeDeleted` and `limit`. `openProfile` takes `restart`. Types `ExitSetting`, `ProfileTag`, `ProfileBulkResult`, `ProfileBulkAction`, `ListProfilesOptions`, `UpdateProfileOptions`, `CloneProfileOptions`; `ProfileFields` has `tags`, `favorite` and `exit_setting`. New error class `ProfileError` (an `APIError`) for the codes `SESSION_OPEN`, `EXIT_CHANGING`, `PROXY_NOT_COPYABLE`, `NOT_A_SAVED_PROFILE` and `NO_OPEN_SESSION` (list: `PROFILE_ERROR_CODES`).
- PyPI `browsa`: the same on `Client` and `AsyncClient`: `clone_profile`, `bulk_profiles`, `profile_tags`; `create_profile(tags=, favorite=)`; `update_profile(tags=, favorite=, proxy=, proxy_id=, country=)` (`proxy=None` means no proxy); `list_profiles(tag=, favorite=, include_deleted=, limit=)`; `open_profile(restart=)`. Typed dicts `ExitSetting`, `ProfileTag`, `ProfileBulkResult`; `ProfileFields` has `tags`, `favorite`, `exit_setting`. `ProfileError` (an `APIError`) and `PROFILE_ERROR_CODES`.
- CLI: `browsa profiles tags`, `tag <id> <tag...>`, `untag`, `favorite`, `unfavorite`, `clone`, `location <id> --network <n> --country <cc> | --proxy-id <id> | --none`, `bulk <action> <id...>`; `list` takes `--tag`, `--favorite`, `--limit`; `create` takes `--tag`, `--favorite`; `open` takes `--restart`.
- `@browsa/mcp`: `clone_profile` and `bulk_profiles` in the `profiles` group (now nine tools; `BROWSA_MCP_TOOLS=all` lists 46). `update_profile` takes `tags`, `favorite` and `location`; `create_profile` takes `tags` and `favorite`; `list_profiles` takes `tag` and `favorite`; `open_profile` takes `restart`. The default ten tools cost what they did.

### Fixed

- CLI: `browsa profiles open` (and `create`, `clone`) print `cdp_http`, the browser address Playwright and Puppeteer connect to, as `connect:`. They printed `cdp_url`, a page-level websocket those cannot use. `--json` still has both.
- CLI: `browsa --help`, `browsa profiles --help` and any other `--help` print help without `BROWSA_API_KEY`.

### Changed

- Wording: a browser on a saved profile is $0.10 an hour, billed per minute; unused time is refunded when it closes (the text said "per started hour"). Opening a profile that already has a browser open returns that browser and charges nothing.

## 0.10.0 (npm `browsa` and PyPI `browsa`), 0.11.0 (`@browsa/mcp`), 2026-12-02

No breaking change. Every existing method, tool, command and name works as before. `create-browsa-app` is unchanged.

### Added

- npm `browsa`: saved profiles (`/v1/profiles`). `createProfile`, `listProfiles({ includeDeleted })`, `getProfile`, `updateProfile({ name, notes })`, `deleteProfile`, `openProfile(id, { startUrl })` (sent as `initial_url`), `closeProfile`, `profileRuns` and `profileLive`. New types `BrowserKind` (`"profile"` or `"temporary"`), `OpenSession`, `ProfileFields`, `Profile`, `ProfileRun`, `ProfileClosed`, `CreateProfileOptions` and `OpenProfileOptions`. CLI: `browsa profiles list|create|get|open|close|rename|notes|delete|runs|live`.
- PyPI `browsa`: the same on `Client` and `AsyncClient`, snake_case: `create_profile`, `list_profiles(include_deleted=...)`, `get_profile`, `update_profile`, `delete_profile`, `open_profile(start_url=...)`, `close_profile`, `profile_runs`, `profile_live`. Typed dicts `OpenSession`, `ProfileFields` and `ProfileRun`.
- `@browsa/mcp`: the optional group `profiles` with `list_profiles`, `create_profile`, `open_profile`, `close_profile`, `update_profile`, `delete_profile` and `profile_runs`. They are not in the default ten tools, so the default tool list costs what it did. `BROWSA_MCP_TOOLS=all` now lists 44 tools.

### Changed

- The older names are documented as older names for the same thing and keep working: `listIdentities` / `list_identities` (the SDKs; they also return temporary browsers), the `list_identities` tool and `browsa identities`, `createAgent({ persona })` and `openSession`.
- READMEs: a "Saved profiles" section in each package; the MCP README's token table is refreshed.

## 0.9.1 (npm `browsa` and PyPI `browsa`), 0.10.1 (`@browsa/mcp`), 0.1.1 (`create-browsa-app`), 2026-12-02

No breaking change. Every new field is optional and unset when the API does not send it.

### Added

- npm and PyPI `browsa`: the browser fields of 2026-12-02, typed. `exit` (`source`: `datacenter`, `proxy_network` or `own_proxy`, and `country`), `proxy_credits_usd`, `net_charged_usd`, `credits_refunded_usd` and the `captcha` attempts list (TypeScript: `BrowserUsageFields`, `BrowserExit`, `CaptchaAttempt`; Python: the same names as typed dicts). `createAgent({ captcha: "auto" | "off" })` / `create_agent(captcha=...)` sets automatic captcha solving for the browser. `Job` has `captcha` and `captchaMessage` (Python: `captcha`, `captcha_message`) from the task result. `RecipeRun`, `RobotRun` and `RobotRunRow` have `creditsUsd` (Python: `credits_usd`), the exact charge.
- `@browsa/mcp`: `start_browser` takes `captcha` (`auto` or `off`) and answers with `exit`, `proxy_credits_usd`, `credits_refunded_usd`, `net_charged_usd` and `captcha`; `run_task` and `get_job` pass the same fields through, plus `captcha_message`.

### Changed

- READMEs of all four packages: $3 of free credits, dollar prices, captchas charged per solve, and the `captcha: "off"` option.
- `create-browsa-app`: its templates depend on `browsa` ^0.9.1 (was ^0.8.0).

## 0.10.0 (`@browsa/mcp` only, 2026-12-01)

No breaking change.

### Added

- `@browsa/mcp`: `run_task` answers with `credits_charged_usd` (the exact charge in dollars) beside `credits_charged`; `start_browser` answers with `cost_usd`; `fetch_page` shows the page's `cost` in dollars. `credits` and `list_models` pass through the exact fields the API now sends (`balance_usd`, `balance_mills`, `prices.mills`, `step_price_mills`, `step_price_usd`). Each is left out when the API does not send it.

### Changed

- `@browsa/mcp`: tool descriptions no longer say hosted tiers add a flat credit fee per task. A task is billed per step taken: $0.01 a step on `browsa` and `browsa-fast`, $0.03 on `browsa-smart`, $0.01 with your own key. `fetch_page` names its price: $0.003 a page, $0.012 a protected page. The `WAIT_TIMEOUT` answer no longer says "1 credit was charged".

## 0.9.0 (npm `browsa` and PyPI `browsa`, 2026-12-01)

No breaking change.

### Added

- npm and PyPI `browsa`: the exact dollar amounts of price list v3. `HostedModel` has `stepPriceMills` / `stepPriceUsd` (Python: `step_price_mills`, `step_price_usd`), and so does the own-key part of `models()`. `Job`, `Session` and `SessionTurn` have `creditsChargedUsd` (Python: `credits_charged_usd`), a string with 3 decimals. TypeScript: new types `Credits` (`balance_mills`, `balance_usd`, `prices.mills` with `task_step_by_model`), `PriceAmount` and `WithCostUsd` (`cost_usd` on `scrape`, `extract`, `createAgent` and `getAgent` answers); `credits()` now returns `Credits`. Python: `Credits` and `PriceAmount` typed dicts. Every new field is optional and is unset when the API does not send it.

### Changed

- npm and PyPI `browsa`: docs no longer say hosted tiers add a flat credit fee per task. A task is billed per step taken: $0.01 a step on `browsa` and `browsa-fast`, $0.03 on `browsa-smart`, $0.01 with your own key. `creditsPerTask` / `credits_per_task` stay, and read 0 under price list v3. The `browsa models` command shows `$x/step` when the API sends it.

## 0.9.1 (`@browsa/mcp` only, 2026-11-30)

No breaking change.

### Changed

- `@browsa/mcp`: the `fetch_page` descriptions now lead with `wait_for` (a selector) when content is missing, and name `wait_until: "stable"` for pages with no known selector, with a note to check `ready.deadline_hit`. Text only.

## 0.8.1 (npm `browsa` and PyPI `browsa`, 2026-11-30)

No breaking change.

### Added

- npm and PyPI `browsa`: the `ready` object on a quick response may carry `stale_requests`, the count of requests still open that the `stable` wait chose to ignore. It is only present for `stable`. TypeScript type `QuickReady` has the optional field; Python documents it.

## 0.9.0 (`@browsa/mcp` only, 2026-11-29)

No breaking change.

### Added

- `@browsa/mcp`: new core tool `fetch_page`. It reads one page as Markdown (or `html`, `text`) through `POST /v1/quick/scrape`, with no browser to open or close. It takes the page-ready waits `wait_until` (`fixed`, `load`, `stable`, `networkidle`), `wait_for` (a CSS selector) and `wait_for_response` (`{url_contains, status}`), plus `format`, `wait_ms` and `max_chars`. The answer gives the final URL, the HTTP status and `ready` when a wait was used. A `WAIT_TIMEOUT` (408) names the selector or pattern and says what to try next; the fetch is charged as usual. Content over `max_chars` (default 20000, at most 100000) is cut with a count of the characters left out.

### Changed

- `@browsa/mcp`: the default tool list is ten tools instead of nine (about 1.86k tokens of definitions, up from 1.45k); `all` lists 37. `-core` takes the ten core tools off.

## 0.8.0 (npm `browsa` and PyPI `browsa`, new npm package `create-browsa-app` 0.1.0), 2026-11-29

### Added

- npm `browsa` CLI: `browsa fetch <url>` prints a page as Markdown (`--format markdown|html|text`, `--wait-ms`, `--out`), and `browsa browser create|list|get|stop|observe|act` drives a Phantom browser from the shell. `--json` prints the full response.
- npm `browsa` CLI: `browsa fetch` takes `--wait-until fixed|load|stable` and `--wait-for <selector>`.
- npm and PyPI `browsa`: `scrape` and `extract` take the page-ready waits `waitUntil` / `wait_until`, `waitFor` / `wait_for` and `waitForResponse` / `wait_for_response`, and the response carries a `ready` object (`mode`, `waited_ms`, `deadline_hit`). A selector or response that never arrives is a `408 WAIT_TIMEOUT` and the fetch is charged as usual; invalid input is a 400 and free.

## 0.7.3 (npm `browsa` and PyPI `browsa`) and 0.8.3 (`@browsa/mcp`), 2026-11-28

No breaking change.

### Added

- npm and PyPI `browsa` 0.7.3: `create_task` / `createTask` take `keep_open` / `keepOpen` (`"15m"`, `"1h"`, `"4h"`, `"8h"`, `"24h"`, any duration, `"until_stopped"`, or `"none"`) and `idle_timeout` / `idleTimeout`: the task's browser stays open that long after the task ends. The job's `browser` (Python a dict, TypeScript `KeptBrowser`) gives its agent id, `expires_at`, `until_stopped` and Phantom Live link; session browsers also show `until_stopped`, `ends_at`, `paid_until` and `idle_timeout_seconds`.
- `@browsa/mcp` 0.8.3: `run_task` takes `keep_open` and `idle_timeout`, and its result names the kept browser (`browser`, `session_id`).

- npm and PyPI `browsa` 0.7.3: browsers that run for a chosen time or until stopped. `ttl` takes durations up to `"24h"` and `"until_stopped"`; `create_agent` / `createAgent` and `open_session` / `openSession` take `idle_timeout` / `idleTimeout`; new `extend_agent(agent_id, by=|until=|until_stopped=True)` / `extendAgent(agentId, {by|until|untilStopped})` calls `POST /v1/agents/{id}/extend`. Longer than 1 hour and until_stopped need a workspace that has bought credits.
- `@browsa/mcp` 0.8.3: `open` and `start_browser` take `ttl` up to `24h` or `until_stopped`, and `idle_timeout`; `open` says when a browser runs until closed and passes a cut ttl's warning on.

### Changed

- `@browsa/mcp`: every call sends `User-Agent: browsa-mcp/<version>` (the captcha calls `browsa-mcp/<version> (captcha)`). The `proxy_network` tool and the captcha client sent a bare `browsa-mcp` before.
- PyPI `browsa`: `Client` and `AsyncClient` take `user_agent_suffix`, added after `browsa-python/<version>` in the User-Agent, for a library built on the SDK (langchain-browsa and crewai-browsa pass their own name and version).

## 0.8.2 (`@browsa/mcp` only, 2026-11-22)

No breaking change: tool names, arguments and answers are the same.

### Changed

- The bundled captcha type list is the catalogue of 22 November: 34 types, 31 live, among them `HCaptchaTask` and `AudioTask` (the reCAPTCHA v2 audio challenge). The server still fetches the live list at startup when a `captcha_page` tool is listed; the bundled copy is what it uses offline or with `BROWSA_CAPTCHA_CATALOGUE=bundled`.

## 0.7.2 (npm `browsa` and PyPI `browsa`, 2026-11-22)

No breaking change. `@browsa/mcp` has its own release (0.8.2).

### Changed

- The type lists know the 31 live captcha API types, among them `HCaptchaTask` and `AudioTask`: TypeScript `CAPTCHA_TASK_TYPES` and the `RecognitionTaskType` union, Python `TASK_TYPES` (and `RECOGNITION_TYPES`). Also new in the lists: `GeeTestGridTask`, `GeeTestIconTask`, `GeeTestNineTask`, `GeeTestShapeTask`, `SliderGapTask`, `TileSwapTask`, `JigsawTask`, `MtCaptchaTask`, `CyberSiaraTask`, and in Python `RotateTask` and `ClickOrderTask`. 0.7.1 already sent these types as they were; only the lists and types are new. `list_types()` / `listTypes()` says which types are live now.

## 0.8.1 (`@browsa/mcp` only, 2026-11-21)

No breaking change: tool names, arguments and answers are the same.

### Added

- **Annotations on every tool** (MCP `annotations`): a `title`, `readOnlyHint` and `destructiveHint` on all 36 tools, `idempotentHint` on `close`, `stop_browser`, `cancel_job`, `delete_webhook` and `detect_captcha`, and `openWorldHint: false` on the two tools that run inside the server process (`detect_captcha`, `captcha_allowance`). A client can tell a read from an action before it asks. The tools that act on a page (`act`, `flow`, `run_task`, `run_robot`) are marked destructive, because the page decides what a click does. The README lists every tool's hints.
- **`--help` and `--version`** (`-h`, `-v`): print and exit, without starting the server and without a key.
- **Server `instructions`** at `initialize`: how the browser tools fit together, what spends credits, and how optional groups are turned on.
- `serverInfo.title` is `Browsa`.

### Changed

- One wording for the key: "Create a key at https://app.browsa.io/dashboard/keys" in the missing-key message, the startup notice and the refused-key hint (some said "mint").
- The tool list is larger by the annotations: the default nine tools are about 1,450 tokens of definitions (1,244 in 0.8.0), `captcha_page,-core` about 600 (513). The README table has every group.

## 0.7.1 (npm `browsa` and PyPI `browsa`, 2026-11-21)

No breaking change. `@browsa/mcp` is not part of this release.

### Added

- **Captcha callbacks** (the API has them on since 2026-11-21): `callback_url` / `callbackUrl` on `create_task` / `createTask` and on `solve`; `callback_secret()` / `callbackSecret()` for the hex secret deliveries are signed with, and `rotate_callback_secret()` / `rotateCallbackSecret()` to replace it. Also on `AsyncCaptchaClient`. What the receiving endpoint has to do, with code, is in both READMEs:
  - the one-time host check: the API POSTs `{"type": "callback.verify", "challenge": "..."}` and the endpoint echoes `{"challenge": "..."}`; until it has, `createTask` answers `ERROR_INVALID_CALLBACK_URL` (no task, no charge);
  - the signature on every delivery: `X-Browsa-Signature: t=<unix seconds>, v1=<hex>`, HMAC-SHA256 keyed with the secret's bytes over `"<t>.<raw body>"`, checked by the existing `webhooks.verify_signature` / `verifySignature` with the hex secret as it is;
  - de-duplication on the body's `taskId`. One host receives at most 60 requests a minute.
- **Builders for the task types that went live on 2026-11-21:** `text_question` / `textQuestion` (`TextCaptchaTask`: a question asked in words), `drag_drop` / `dragDrop` (`DragDropTask`: where each piece goes in a picture) and `bounding_box` / `boundingBox` (`BoundingBoxTask`: a box around what an instruction names), with solution types. `TextCaptchaTask`, `DragDropTask` and `BoundingBoxTask` are in Python's `TASK_TYPES`.
- **`Client()` with no argument** (Python `Client`, `AsyncClient`; TypeScript `new Client()`): the key is read from `BROWSA_API_KEY`. `BROWSA_BASE_URL` is read too, as the CLI and the MCP server already did. An argument still wins.
- **`browsa --version`** (also `-v`, `browsa version`) prints the version and needs no key.
- TypeScript exports the types `CaptchaCost`, `CaptchaReport`, `CaptchaTypeInfo`, `GeeTestSlideSolution`, `CloudflareSolution`, `TextQuestionSolution`, `DragDropSolution`, `BoundingBoxSolution`.
- [`examples/`](examples): ten runnable scripts, each with its credit cost at the top, run by CI against a local stand-in of the API.

### Changed

- **Reports:** an incorrect report refunds that solve once, within the workspace's report limits (refunds are on at the API since 2026-11-21). `refunded` in the answer says whether a refund was made; not every report is refunded. Docstrings, both READMEs and `examples/captcha/_run.py` say so. The calls and their answers are unchanged.
- **A missing key says what to do, the same way everywhere.** Python `Client()` without a key raised a bare `TypeError` (a missing argument); it now raises `ValueError("api_key is required: pass api_key or set BROWSA_API_KEY. Create a key at https://app.browsa.io/dashboard/keys")`. TypeScript, the CLI and both captcha clients use the same sentence, and "Create a key at" replaces "Mint one at" in every message.
- PyPI: the Changelog link points at this file; Python 3.13 and 3.14 are listed (CI runs the tests on 3.9 to 3.14).

### Repository

- CI on every push and pull request: the TypeScript SDK and the MCP server on Node 20, 22 and 24, the Python SDK on 3.9 to 3.14, the examples, and the release scripts. No job needs a key.
- The npm publish workflows stop within seconds, with the form values, when npm trusted publishing is not set up for the package, and a package tag now creates its GitHub Release from this file.
- `SECURITY.md`, `CONTRIBUTING.md`, a code of conduct, issue forms and a pull request template.

## 0.8.0 (`@browsa/mcp` only, 2026-11-21)

No breaking change: the default tool list is the same nine tools, and every existing tool keeps its name, arguments and answers. Everything new is off until its group or variable is set, except retries.

### Added

- **Captcha solving for a browser of your own: the `captcha_page` group** (`BROWSA_MCP_TOOLS=captcha_page`).
  - `detect_captcha`: the page's HTML in (with its address and, optionally, its frame and script URLs), the captchas found out: the catalogue's task type name, site key and parameters, `status` from the type catalogue, which tool takes it, and what is missing. Runs in the server process: no request, no key, free. It reports a captcha only when its provider is in the page; text that mentions captchas, class names and code samples give nothing.
  - `solve_captcha_on_page`: one token task through the captcha API with the held wait, answered with the solution, `cost`, and an `apply` block for the caller's browser: a JavaScript expression that sets the token where the widget keeps it and calls the page's callback, or, for a cookie answer, the cookies and user agent to set before re-requesting the URL. Picture puzzles, types that are off and types the catalogue does not list are refused before anything is sent.
  - `captcha_allowance`: what is left under the local limits.
- **Local limits for captcha solves**, off unless set: `BROWSA_CAPTCHA_MAX_CREDITS` (session spend), `BROWSA_CAPTCHA_RATE_PER_MINUTE`, `BROWSA_CAPTCHA_CONCURRENCY`. They cover `solve_captcha_on_page` and `solve_captcha_task`. A refused call names the limit and says when to retry (`code: LOCAL_LIMIT`, `limit`, `retry_after_seconds`).
- **`-name` in `BROWSA_MCP_TOOLS`** takes a group or a tool off; `-core` takes the nine browser tools off. `captcha_page,-core` lists three tools, about 510 tokens of definitions (the default nine are about 1,240; `npm run tokens` measures every group, as characters / 4).
- **Prompts** (`prompts/list`, `prompts/get`): `solve_captcha_on_my_page`, `what_captcha_is_this`, `pass_check_in_browsa_browser`, each listed only when its tools are on.
- **Retries:** a `429`, or the captcha key's per-minute limit, is retried with the server's `Retry-After` (up to 30 s) or exponential backoff with jitter; a gateway `5xx` or a dropped connection only for calls that change nothing. A call that may have been carried out is never sent twice. `BROWSA_MCP_RETRIES` (default 2, `0` for none). This applies to the server's own calls (core tools, robots, the captcha tools), not to the tools that go through the `browsa` SDK client.
- **Starts offline:** the captcha type list starts from a snapshot bundled with the package (`scripts/update-catalogue.mjs` refreshes it before a release) and is replaced by the live list when a fetch succeeds.
- `detect_captcha`, `captcha_allowance` and `list_captcha_types` answer without `BROWSA_API_KEY`.
- Packaging: `manifest.json` (MCP Bundle) with `npm run bundle`; `SECURITY.md` and a "What leaves your machine" section; install snippets for more clients; `server.json` lists the new variables.

### Changed

- Optional variables given as empty strings (as install forms pass them) are read as unset.
- `report_captcha_result`: the description and the README now say that an incorrect report refunds that solve once, within the workspace's report limits (refunds are on at the API since 2026-11-21). The tool and its answer are unchanged: `refunded` says whether a refund was made.
- The bundled captcha type list is the catalogue of 2026-11-21 (23 types, 18 live).
- A server with a `captcha_page` tool listed fetches the public type list once at startup (`GET /types`, no key, no parameters, not waited for). The default server makes no request at startup, as before.

## 0.7.0 (2026-11-21)

All three packages. 0.6.0 of npm `browsa` and PyPI `browsa` and 0.6.1 of `@browsa/mcp` were prepared on 2026-11-19 and never published; everything they had ships here. `@browsa/mcp` still depends on `browsa` ^0.3.1: it calls the API itself and reads the new job fields from the raw job.

### Added

- **Secrets** (Python `client.secrets`, also on `AsyncClient`; TypeScript `client.secrets`): `list`, `list_page` / `listPage` (with the workspace limit), `get` (by id or name), `create` (`login`, `totp` or `value`, with `origins`), `update`, `delete` (`force`; a secret in use raises `APIError` code `SECRET_IN_USE` with `used_by` in the error body), `import_env` / `importEnv` (.env text, `on_conflict`), `usage` (`limit`, `cursor`) and `keypair`. Values are sent plain over TLS; sealed fields (`sealed_value`, `sealed_password`, ... with `keypair_id`) pass through for callers who seal with their own HPKE library. No crypto dependency is added.
- **`secret_ids` / `secretIds`** on create and run task, sessions (first task and `send_message` / `sendMessage`), `auto`, schedules and `run_recipe` / `runRecipe`. The task text refers to attached secrets as `secrets.NAME`, `secrets.NAME.username`, `secrets.NAME.password` or `secrets.NAME.totp`; a reference to a secret that is not attached is `400 SECRET_NOT_ATTACHED`. `{{secret:NAME}}` and `%NAME%` still work.
- **`save_secrets` / `saveSecrets`** on the same task-starting calls (not recipe runs): when a run creates a login, the runner saves it as a workspace secret. On by default on the server; the SDKs send it only when you set it, `false` opts out.
- **Saved secrets on jobs:** `job.saved_secrets` / `job.savedSecrets` (`name`, `id`, `type`, `origins`, `username_masked` on logins, `existing`) and `job.secrets_not_saved` / `job.secretsNotSaved` (`code`, `message`), from the job's result. Also `job.secrets_used` / `job.secretsUsed`.
- TypeScript `act`: `secret` (a placeholder such as `"NAME:password"`) instead of `text` for `type`; `ActResult.status` includes `secret_origin`. Python `act` already passed `secret=` through; it is now documented.
- **Captcha client: no poll timer.** `solve` (Python `CaptchaClient` / `AsyncCaptchaClient`, TypeScript `CaptchaClient`) asks the API to hold each call until the task ends (`waitSeconds`, 20 s a call), so the answer arrives when it exists. `create_task` / `createTask` and `get_task_result` / `getTaskResult` take `wait_seconds` / `waitSeconds`. `wait_seconds=0` / `waitSeconds: 0` on the client polls as before, and a server that does not hold calls is polled every `poll_interval`.
- **Cost and time on a solution:** `sol.cost` (`charged`, `amount`, `unit`, `note`) and `sol.solve_seconds` / `sol.solveSeconds`. The solution object itself is unchanged.
- **Reports:** `report_correct`, `report_incorrect`, `report(task_id, correct)` / `reportCorrect`, `reportIncorrect`, `report`: tell the API whether the site took a solution. A task can be reported once, within 15 minutes of the solve. Reports are recorded and used to improve solving. The drop-in shims `TwoCaptcha` and `TwoCaptchaSolver` gain `report(id, correct)` (Python) and `goodReport` / `badReport` (TypeScript).
- **Type catalogue:** `list_types()` / `listTypes()`: every task type with its status, parameters, price and measured pass rate. No key is sent.
- `CaptchaError.fix` and `.charged`. Builders `geetest_slide_v3`, `geetest_slide_v4`, `cloudflare_challenge` / `geetestSlideV3`, `geetestSlideV4`, `cloudflareChallenge`; `GeeTestSlide` and `AntiCloudflareTask` are in the type lists.
- Python: `examples/captcha/`, one runnable file per task type (standard library only).
- **MCP:** `run_task` takes `secret_ids` and `save_secrets`; `run_task` and `get_job` answers list `saved_secrets` and `secrets_not_saved` when the job has them.
- **MCP:** `list_captcha_types` and `report_captcha_result` in the `captcha` group; `solve_captcha_task` waits on the API instead of a timer and returns `cost`.

### Fixed

- **Robots: updating settings no longer drops `settings.secrets`.** `PATCH /v1/robots/{id}` replaces the whole `settings` object. Python `robots.update(settings=...)` sent only the parts given, and TypeScript `robots.update({ settings })` rebuilt settings from `model`, `proxy` and `browser` alone, so a proxy-only update removed the robot's secrets (and, in TypeScript, reset its model and browser to Auto). Both SDKs now read the robot and send its current settings with the given parts over them, one key at a time (one extra GET). A part given as `None` / `null` goes back to Auto; `settings=None` / `null` still resets everything, without the read.
- `Robot.settings` keeps `secrets` (names or ids, `[]` when none); `settings_warnings` / `settingsWarnings` are parsed.

### Changed

- **Browser connections have their own host, `cdp.browsa.io`.** The API returns `cdp_http` / `cdp_url` on that host, and the SDKs use the addresses the API returns as they are, on whichever host they name. The fallback addresses `connect()` builds when an agent carries a profile id but no `cdp_http` / `cdp_url` (Python `Client.connect`, TypeScript `client.connect`) are now `https://cdp.browsa.io/api/v1/cdp/<profile>` and `wss://cdp.browsa.io/api/v1/cdp/<profile>/ws/page/...`. Addresses on `browsa.io/api/v1/cdp/...` keep working.
- TypeScript `connect()`: an empty `cdp_http` / `cdp_url` now falls back the same way a missing one does (Python already did).
- `@browsa/mcp` builds no CDP address itself; no change.

### Docs

- Python and TypeScript READMEs: a Secrets section; the robots table lists `settings.secrets`; the captcha section covers held waits, cost, reports and the type catalogue.

## 0.6.0 (`@browsa/mcp` only, published 2026-11-19)

### Changed

- **Nine core tools on by default** (about 1.2k tokens of schemas, was 25 tools): `open`, `observe`, `act`, `read`, `screenshot`, `secrets`, `handoff`, `flow`, `close`. `browser_id` is optional everywhere and defaults to the last browser used.
- **The other 0.5 tools are optional groups**, turned on with `BROWSA_MCP_TOOLS` or `--tools=`: `tasks`, `robots`, `schedules`, `webhooks`, `cdp` (`start_browser`, `stop_browser`), `captcha`, `admin`, or `all` for every 0.5 tool. Names, arguments and answers of those tools are unchanged. A call to a tool whose group is off says which setting turns it on.
- `observe` and `act` answer in plain text. The first line of `act` is the status (`ok`, `failed`, `blocked`, `challenge`, `stale`, `dialog`, `secret_origin`) with the next step when something stopped; errors end with a `next:` line. `observe`'s default budget is 1500 tokens (was 2000), at most 6000; an `act` diff over 400 tokens comes back as a fresh view instead.
- Tool texts and the README name no other product.

### Added

- `open` (browser, navigation and first view in one call), `observe find` (only the matching lines, with their container), `act solve_captcha` and `press_and_hold`, `act secret` (a saved secret typed by Browsa by reference: the value never reaches the MCP server or the model), `read` (a container as text, a table as TSV, or links, with no model), `screenshot` (JPEG), `secrets` (names, kinds, sites, one-time-code flag, never values), `handoff` (a single-use live link; the next `observe` or `act` says when the page moved on), `flow` (`start` records `act` and `read` steps, `save` stores a recipe with parameters and secret references, `run` replays it with no model calls and answers `site_changed` with the failing step, `list`).
- Tokens in URLs (`token`, `key`, `session`, `code`, `signature` and similar parameters) are masked in every answer (`BROWSA_MCP_REDACT=off` to debug). The server writes no files.
- README: install one-liners and links for Claude Code, Claude Desktop, Cursor, VS Code and Windsurf, and an upgrade section.

### Needs the agents service release of 2026-11-19

`act secret`, `screenshot`, the CSS locators a flow records (`act record`, `observe selector`) and `flow run version` use API fields added to the agents service in the same change. Until it is deployed, `screenshot` says the server cannot take screenshots yet, `act secret` answers `failed` (nothing typed), flows record role-and-name locators without `read` steps, and `flow run version` runs the current version with a note.

## 0.5.0 (2026-11-19)

All three packages. 0.4.0 was prepared on 2026-11-17 and never published; everything it had ships here.

### Added

- **Robots** (TypeScript `client.robots` and `client.robotRuns`, Python `client.robots` and `client.robot_runs`, and the same on `AsyncClient`): `create` (from a task run recorded with `recordRecipe` / `record_recipe`, or from a recipe), `list`, `get`, `update`, `delete`, `run` (on the saved rows, or on rows for this run only), `pause`, `resume`, `runs`, `alerts`, `markAlertsRead` / `mark_alerts_read`; `robotRuns.get` (a row per input with its output, typed error, credits and changed fields), `wait` (polls until `completed`, `partial` or `failed`) and `export` (CSV text or JSON). Types `Robot`, `RobotRun`, `RobotRunRow`, `RobotAlert`, `RobotHealth`, `RobotSettings`, `RobotSchedule`, `RobotMonitor`, `RobotDestination`.
- **Robot settings:** `settings.model` (a hosted tier, or a model of a saved key; it records the robot and repairs it), `settings.proxy` (Browsa's proxy network, datacenter or residential with an optional country, or a saved proxy) and `settings.browser` (`os`, `screen`). Each part is optional; unset is Auto. `update` with `settings: null` / `settings=None` goes back to Auto.
- **Robot price:** a row costs the recipe's `price_credits` (`robot.health.priceCredits` / `price_credits`), the same credits as the agent task. Failed rows are free. `RobotRun.credits` is what a run charged.
- **MCP:** `list_robots`, `run_robot` (optional `wait_seconds`, up to 300) and `get_robot_run`.
- **Recipes (replays that pass bot walls):** `createRecipe` / `create_recipe` (from a task run with `fromJobId` / `from_job_id`, or an uploaded recipe JSON), `listRecipes`, `getRecipe`, `updateRecipe`, `listRecipeVersions`, `promoteRecipeVersion`, `rollbackRecipe`, `deleteRecipe`, `runRecipe` / `run_recipe` (with `wait` up to 60 seconds, `webhookUrl`, `proxy`, `profileId`, `allowMutations`), `getRecipeRun` / `get_recipe_run` (with `wait`) and `cancelRecipeRun`. Types `Recipe`, `RecipeVersion`, `RecipeRun`.
- **Recipe price:** `Recipe.priceCredits` / `price_credits` is what one successful run costs, the same credits as the job run as an agent task (the recorded task's charge, or for an uploaded recipe the hosted `browsa` task price). `RecipeRun.priceCredits` and `credits` (the price when it succeeded, 0 when it failed or was cancelled).
- **Tasks:** `recordRecipe` / `record_recipe` records the run as a recipe draft; the finished job has `recipeDraftId` / `recipe_draft_id`.
- **Captcha solving client** (Python `browsa.captcha`, TypeScript `CaptchaClient`): `createTask`, `getTaskResult`, `getBalance` and `solve` (create and wait) for Browsa's captcha API at `https://captcha.browsa.io`, typed task builders (image text, reCAPTCHA v2 and v3, Turnstile, reCAPTCHA grid), and the task type names of CapSolver, Anti-Captcha, CapMonster and 2Captcha mapped to Browsa's. Same key and credits as the browser API; charged only when solved.
- **Shims for libraries that cannot change their server:** a 2Captcha-shaped `TwoCaptcha` (Python) / `TwoCaptchaSolver` (TypeScript), and `use_with_anticaptcha` / `useWithAntiCaptcha` for Anti-Captcha's official clients.
- **MCP:** `solve_captcha_task`.

### Changed

- The captcha clients and the MCP server default to `https://captcha.browsa.io`, where the captcha API is live (the unpublished 0.4.0 pointed at `browsa.io/captcha-api`, which does not serve it). `BROWSA_CAPTCHA_URL` still overrides it. With a Browsa key, `getBalance` / `get_balance` is in credits.
- TypeScript: the error classes live in `errors.ts`; imports from `browsa` are unchanged.
- MCP: `run_task`'s description no longer lists captcha types; it points to the measured list at browsa.io/captcha.
- Release workflows for npm `browsa` and `@browsa/mcp` in the public repo: GitHub Actions with npm trusted publishing and provenance, on tags `browsa-ts-v<version>` and `browsa-mcp-v<version>`.

### Docs

- READMEs: a Robots section with a real example, captcha sections no longer say "not live yet", MCP tool table lists the robot tools.

## 0.3.3 (`@browsa/mcp` only, 2026-11-17)

### Changed

- Tool descriptions and the README name the browser Phantom, Browsa's own browser.

## 0.3.2 (`@browsa/mcp` only)

### Fixed

- **MCP, no key set:** the server starts and lists its tools when `BROWSA_API_KEY` is missing, and each tool call answers that the key is not set. 0.3.1 exited at once, so MCP directories such as Glama could not read its tools. With a key, nothing changes.

## 0.3.1 (2026-11-16)

Found by installing the published 0.3.0 packages in clean containers and running them against production.

### Fixed

- **TypeScript, CommonJS projects:** types now resolve under `moduleResolution: node16` or `nodenext`. 0.3.0 pointed `require` at the ESM declaration file, and `tsc` refused the import (TS1479). `require("browsa")` itself always worked.
- **TypeScript, `browsa/webhooks`:** types now resolve under the classic `node10` resolution, and the declarations no longer need `@types/node` (`verifySignature` takes `Uint8Array | string`; a `Buffer` is a `Uint8Array`).
- **Python, timeouts:** a request that times out raises `browsa.TimeoutError`. 0.3.0 let the built-in `TimeoutError` (or `socket.timeout` on Python 3.9) through, so `except BrowsaError` missed it. A connection dropped mid-response now raises `BrowsaError` too.
- **Python, typing:** the package ships `py.typed`. 0.3.0 did not, and `mypy --strict` rejected `import browsa` as untyped.
- **MCP, job results:** `run_task` and `get_job` return `outcome`, `outcome_message` and `signals`. 0.3.0 returned only `status`, so a run that ended `completed` without doing the task looked like a success.
- **MCP, `run_task` description:** tells the model to read `outcome`; no longer promises a noVNC link.
- **CLI:** `browsa run` shows the live link while the task runs and no longer prints `live: undefined` at the end; it prints the outcome when it differs from the status, and labels a hosted tier as such.

### Added

- `listDownloads` / `downloadFile` (Python: `list_downloads` / `download_file`): the files a running browser downloaded.
- `createLiveLink` (Python: `create_live_link`): a Phantom Live link to watch or take over a running browser.

### Docs

- The first sample in each README runs on the hosted model, so it works with only a Browsa key, and reads `outcome`.
- READMEs say when `liveUrl` exists (while the task runs) and that a link opens once.
- MCP README lists the `proxy_network` tool and no longer says Browsa supplies no proxies.

## 0.3.0 (2026-11-16)

Hosted tiers and `reasoning`, the models listing, token usage and cost on jobs, the built-in proxy network, the `bot_check_passed` signal, `observe` and `act`.
