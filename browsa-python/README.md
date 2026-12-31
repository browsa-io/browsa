<p align="center">
  <a href="https://browsa.io"><img src="https://browsa.io/browsa-logo-lockup.png" alt="Browsa" width="340"></a>
</p>

# browsa (Python)

Real browsers for AI agents: the official Python SDK for [browsa.io](https://browsa.io).

[![PyPI version](https://img.shields.io/pypi/v/browsa.svg)](https://pypi.org/project/browsa/)
[![Python](https://img.shields.io/pypi/pyversions/browsa.svg)](https://pypi.org/project/browsa/)
[![CI](https://github.com/browsa-io/browsa/actions/workflows/ci.yml/badge.svg)](https://github.com/browsa-io/browsa/actions/workflows/ci.yml)

## Install

```bash
pip install browsa
```

Zero dependencies. Pure stdlib. Single-file wheel.

## Five-line hello world

You need a Browsa API key: create one at [app.browsa.io/dashboard/keys](https://app.browsa.io/dashboard/keys) and set it as `BROWSA_API_KEY`. New accounts get $1 of free credits after email verification, no card.

```python
from browsa import Client

c = Client()   # reads BROWSA_API_KEY; or Client(api_key="agt_live_...")
job = c.run_task(
    task="Go to news.ycombinator.com and return the top story title.",
    llm="browsa",
    on_progress=lambda j: j.live_url and print("watch live:", j.live_url),
)
print(job.outcome, job.final_result)
```

That runs Phantom, our own browser, in a temporary cloud browser, driven by Browsa's hosted model: no LLM key needed. To use your own model instead, pass `llm="anthropic:claude-sonnet-5-5"` with `llm_api_key`, or save the key once (below).

`job.status` says the run ended; `job.outcome` says how. `outcome == "failed"` with `status == "completed"` means the agent finished but could not do the task, and `final_result` says what stopped it.

`live_url` is a Phantom Live link to watch the browser. It exists only while the task runs (so read it in `on_progress` or from `create_task`), and each link opens once.

## Saved profiles

A saved profile is a browser that keeps its cookies, logins and fingerprint between sessions. Log in once, and every later browser on it starts logged in. Creating one costs $1.00 (10 credits) and the same again every 30 days; a browser on it is $0.10 an hour, billed per minute; unused time is refunded when it closes. Opening a profile that already has a browser open returns that browser and charges nothing (`restart=True` opens a new one).

```python
p = c.create_profile(name="shopper", notes="uses the work card")   # opens its first browser
print(p["id"], p["kind"], p["name"], p["open_session"])            # agt_...  profile  shopper  {...}

c.close_profile(p["id"])                       # saves the cookies; the profile stays
b = c.open_profile(p["id"], start_url="https://example.com/account")   # a new browser, already logged in
link = c.profile_live(p["id"], scope="view")   # Phantom Live link to watch it

c.update_profile(p["id"], name="shopper (EU)")   # name and/or notes; "" clears
c.update_profile(p["id"], tags=["shop", "eu"], favorite=True)   # tags replace the whole list
c.close_profile(p["id"])                         # a location change needs no open browser (else ProfileError SESSION_OPEN)
c.update_profile(p["id"], proxy={"network": "residential", "country": "de"})   # or proxy_id="px_...", or proxy=None for no proxy
copy = c.clone_profile(p["id"], name="shopper 2")   # same settings, new fingerprint, empty; 10 credits
print(c.profile_tags())                          # [{"tag": "shop", "count": 3}]
res = c.bulk_profiles([p["id"], copy["id"]], "tag", tags=["batch"])   # close, delete (permanent=True skips the trash), tag, untag, favorite, unfavorite
bad = [r for r in res if not r["ok"]]            # one result per id; check ok
shop = c.list_profiles(tag="shop", favorite=True, limit=20)
runs = c.profile_runs(p["id"])                   # {"sessions": [...], "total": n}, newest first
profiles = c.list_profiles(include_deleted=False)
c.close_profile(p["id"])                         # settings, like a location change, need no open browser
c.update_profile(p["id"], screen_resolution="1440x900", timezone="Europe/Berlin", languages=["de-DE", "de", "en"], startup="restore")   # applies from the next open; "auto" or [] follows the exit country
c.update_profile(p["id"], match_exit=True)   # clear the pinned timezone and languages so both follow the exit again (reset_location is the same); create_agent and create_profile take match_exit too
c.open_profile(p["id"])
cookies = c.profile_cookies(p["id"], domain="example.com")["cookies"]   # needs an open browser
res = c.import_profile_cookies(p["id"], cookies)                         # a list, a browser export, or cookies.txt text; res["imported"], res["skipped"]
ext = c.add_extension(store_url="https://chromewebstore.google.com/detail/<name>/<id>")   # or file="extension.zip"
c.update_profile(p["id"], extensions=[ext["id"]])   # loaded from the next open (up to 5); list_extensions(), delete_extension(id)
c.delete_profile(p["id"])                        # to the trash where it is on (answer has purge_after; restore_profile brings it back)
c.delete_profile(p["id"], permanent=True)        # for good, with its cookies
print(c.limits()["engine_features"])             # what each engine supports
```

`AsyncClient` has the same methods. Every browser dict has `kind` (`"profile"` or `"temporary"`); a saved profile also has `name`, `notes`, `tags`, `favorite`, `exit_setting` (`kind`, `network`, `country`, `proxy_id`, `changed_at`: where its next browser leaves from) and `open_session` (None when none is open). Conflicts raise `browsa.ProfileError` (an `APIError`) with `code` `SESSION_OPEN`, `EXIT_CHANGING` (retry in a few seconds), `PROXY_NOT_COPYABLE` (pass `proxy` or `proxy_id` to `clone_profile`), `NOT_A_SAVED_PROFILE` or `NO_OPEN_SESSION` (`open_profile` first), `SETTING_FIXED` (`os_type` can't be changed), `EXTENSION_NOT_FOUND`, `EXTENSION_LIMIT`, `PROFILE_TRASHED`, `PROFILE_NOT_TRASHED`, `TRASH_EXPIRED`, `TOO_MANY_PROFILES`, `PROXY_REQUIRED` or `PROFILE_IN_USE` (another automated job uses the profile: see [Use a profile](#use-a-profile)). A timezone or language that does not match the exit country can look unusual to a site: leave them on automatic unless you need them. An extension is visible to sites that look for it and can open its own welcome tab when the browser starts. `get_profile` also returns `last_tabs`, the tabs `startup="restore"` reopens. `list_identities()`, `create_agent(persona=...)` and `open_session()` are older names for the same thing and keep working.

| Method | Endpoint |
|---|---|
| `create_profile(*, name=None, notes=None, tags=None, favorite=None, timezone=None, languages=None, match_exit=None, startup=None, extensions=None, **create_agent options)` | `POST /v1/profiles` |
| `list_profiles(*, include_deleted=False, limit=None, status=None, tag=None, favorite=None)` | `GET /v1/profiles` |
| `profile_tags()` | `GET /v1/profiles/tags` |
| `bulk_profiles(ids, action, *, tags=None, permanent=False)` | `POST /v1/profiles/bulk` |
| `clone_profile(profile_id, *, name=None, tags=None, proxy=..., proxy_id=None)` | `POST /v1/profiles/{id}/clone` |
| `get_profile(profile_id, *, include_deleted=False)` | `GET /v1/profiles/{id}` |
| `limits()` | `GET /v1/limits` |
| `update_profile(profile_id, *, name=None, notes=None, tags=None, favorite=None, proxy=..., proxy_id=None, country=None, initial_url=None, screen_resolution=None, webrtc_mode=None, geolocation_mode=None, geolocation_data=None, media_devices_mode=None, port_scan_protection=None, captcha=None, timezone=None, languages=None, startup=None, extensions=None, match_exit=None, reset_location=None)` | `PATCH /v1/profiles/{id}` |
| `delete_profile(profile_id, *, permanent=False)` | `DELETE /v1/profiles/{id}` |
| `open_profile(profile_id, *, start_url=None, country=None, ttl=None, until_stopped=False, idle_timeout=None, restart=False)` | `POST /v1/profiles/{id}/sessions` |
| `close_profile(profile_id)` | `DELETE /v1/profiles/{id}/sessions` |
| `profile_runs(profile_id, *, limit=None)` | `GET /v1/profiles/{id}/sessions` |
| `profile_live(profile_id, *, scope=None, ttl_seconds=None, job_id=None)` | `POST /v1/profiles/{id}/live` |
| `solve_profile_captcha(profile_id, *, type=None)` | `POST /v1/profiles/{id}/captcha/solve` |
| `upgrade_profile_identity(profile_id)` | `POST /v1/profiles/{id}/identity/upgrade` |
| `fingerprint_checks()` | `GET /v1/fingerprints/checks` |
| `generate_fingerprints(*, os=None, timezone=None, languages=None, seed=None, count=None)` | `POST /v1/fingerprints/generate` |
| `verified_fingerprint(*, os=None, timezone=None, languages=None)` | `POST /v1/fingerprints/verified` |
| `profile_cookies(profile_id, *, domain=None)` | `GET /v1/profiles/{id}/cookies` |
| `import_profile_cookies(profile_id, cookies)` | `POST /v1/profiles/{id}/cookies` |
| `list_extensions()` | `GET /v1/extensions` |
| `add_extension(*, store_url=None, file=None, filename=None)` | `POST /v1/extensions` |
| `delete_extension(extension_id)` | `DELETE /v1/extensions/{id}` |

**Phone identity.** `create_agent(os_type="android")` and `create_profile(os_type="android")` give a browser that presents itself as Chrome on a real Android phone: one of 9 models drawn automatically (Android 13 to 15), touch input, phone screen. A saved profile keeps its phone. Chrome family only (the Firefox family answers 400), `screen_resolution` does not apply, the model cannot be chosen, and it is a phone browser: it does not run Android apps.

Real-device fingerprints are included with browser usage. Every new browser wears an identity that reads as a real device on Linux, Mac, Windows and Android (phone). A saved Windows profile made before 2026-12-25 21:57 UTC keeps its older identity until you call `upgrade_profile_identity(profile_id)` (close its browser first); the new identity applies at its next launch, and `identity_upgrade_available` on the profile says when the call would succeed. Refusals raise `ProfileError` with `NOT_WINDOWS`, `NOT_CHROME_FAMILY`, `ALREADY_CURRENT` or `SESSION_OPEN`. Pass `fingerprint_seed` to `create_agent()` or `create_profile()` and the same seed gives the same machine (a saved profile keeps it). On Linux, use a seed from `generate_fingerprints()` or `verified_fingerprint()` and the browser wears that fingerprint's graphics card, screen, CPU cores and memory; on Windows, macOS and Android any seed works. The Firefox family takes a seed on Linux only. Not with `screen_resolution`, `cores` or `device_memory` (400 `INVALID_FINGERPRINT_SEED`, `FINGERPRINT_SEED_UNSUPPORTED` or `FINGERPRINT_SEED_CONFLICT`). `fingerprint_checks()` shows what was measured on the live browser engine; `generate_fingerprints()` and `verified_fingerprint()` hand out Linux fingerprints (Windows, Mac and Android phone identities are applied at launch).

## Captcha hand-off

Opt in per task. If the solver gives up on a captcha still on the page, the task pauses (`input_required`) and the `task.needs_user` webhook carries a `live_url`. Solve it there and the task continues. It waits up to 10 minutes. `run_task` returns the paused job (status, `input_question`, `live_url`) instead of waiting it out.

```python
job = c.run_task(task="Log in and download the invoice", llm="browsa", captcha_handoff=True)
```

## Use a profile

Run a task, a page read or a robot on a saved profile and it works with the profile's cookies and logins.

```python
import browsa

c = browsa.Client()

# A task on the profile. A closed profile opens its browser for the task and closes it when the task ends
# (billed per minute). keep_open keeps it open; a profile that was already open is reused and left open.
job = c.run_task(task="Open my orders page and list the last three orders", llm="browsa", profile_id="agt_...")

# A page read in the profile's own browser (synchronous only; proxy, country and os are refused with it).
page = c.scrape("https://example.com/account", profile_id="agt_...", formats=["markdown"])
data = c.extract("https://example.com/account", prompt="the account name", profile_id="agt_...")

# A robot on the profile. A robot run needs the profile closed: with a browser open on it the row
# fails with `profile_in_use` and is not charged.
robot = c.robots.create(name="Orders", recipe_id="rcp_...", profile_id="agt_...")
c.robots.update(robot.id, profile_id="agt_other")   # None clears it

# One automated job per profile at a time: a task, a robot row or a page read.
try:
    c.scrape("https://example.com/account", profile_id="agt_...")
except browsa.ProfileError as e:
    if e.code == "PROFILE_IN_USE":
        pass  # 409, nothing charged: wait for the other run to end, then try again.
    else:
        raise
```

`update_schedule(id, enabled=, name=, interval_seconds=)` changes a schedule; fields left out stay as they are (`set_schedule_enabled` pauses or resumes). `AsyncClient` has it too.

`create_schedule(..., profile_id=...)` runs every scheduled task on the profile (a run that finds it busy is skipped until the next one); the schedule's `agent_id` is the profile. `get_profile` also returns the size of the profile's saved data (`storage_bytes`, `storage_measured_at`, `storage_included_bytes`, `storage_extra_usd_per_30d`, `storage_over_limit`) and, when the API sends them, `state` (`open`, `closed`, `creating`, `failed`, `deleted` or `trashed`) and `used_by` (its robots, its schedules and the job running on it). A session's `started_by` says what started it (a task, a robot row, a schedule). `AsyncClient` takes the same arguments.

## Saved LLM keys

Save your LLM provider key once in the workspace (dashboard: <https://app.browsa.io/dashboard/llm-keys>, or the API) and tasks use it without the secret in your code:

```python
import os

key = c.create_llm_key("anthropic", os.environ["ANTHROPIC_API_KEY"], name="Prod Anthropic")
print(key.id, key.masked, key.status)        # 3f6c...  sk-ant-…a1b2  valid

# The first key of a provider becomes its default, so this needs no key at all:
job = c.run_task(task="Return the title of example.com")

# Or pick a saved key by id (also on create_task, create_schedule and auto):
job = c.run_task(task="...", llm="anthropic:claude-sonnet-5-5", llm_key_id=key.id)
```

Which key a task uses, first match wins: `llm_api_key` (per task), then `llm_key_id`, then the workspace's default saved key for the provider of `llm` (with `llm` omitted: the first default in the order anthropic, openai, google), then a hosted tier such as `llm="browsa"` (see [Models](#models)).

| Method | Endpoint |
|---|---|
| `create_llm_key(provider, api_key, *, name=None, base_url=None, default=None)` | `POST /v1/llm-keys` |
| `list_llm_keys()` | `GET /v1/llm-keys` |
| `get_llm_key(llm_key_id)` | `GET /v1/llm-keys/{id}` |
| `validate_llm_key(llm_key_id)` | `POST /v1/llm-keys/{id}/validate` |
| `rotate_llm_key(llm_key_id, api_key, *, base_url=None)` | `POST /v1/llm-keys/{id}/rotate` |
| `update_llm_key(llm_key_id, *, name=None, default=None)` | `POST /v1/llm-keys/{id}` |
| `delete_llm_key(llm_key_id)` | `DELETE /v1/llm-keys/{id}` |

Providers: `anthropic`, `openai`, `google`, `openai_compatible` (needs `base_url`). Each returns an `LLMKey` (or nothing, for delete). The API never returns the secret, only `masked` (prefix + last 4). Keys are checked with a free model-list call when saved or rotated; an invalid key raises `APIError` with code `LLM_KEY_INVALID` and nothing changes. Rotating keeps the id, so schedules and queued runs pick up the new secret. Jobs show `llm_key_id`, `llm_key_masked` and `llm_key_source` (`"saved"` or `"default"`).

## Models

A task runs on one of Browsa's hosted tiers, or on any provider model with your own key.

| `llm` | What it is |
|---|---|
| `"browsa"` | The default hosted model |
| `"browsa-fast"` | Fastest and lightest |
| `"browsa-smart"` | For harder tasks |
| anything else, e.g. `"anthropic:claude-sonnet-5-5"` | A provider model, run with your own key (`llm_api_key`, `llm_key_id` or the workspace default) |

Hosted tiers need no LLM key and are billed per step taken, with no flat fee per task: $0.01 a step on `browsa` and `browsa-fast`, $0.03 on `browsa-smart`, $0.01 with your own key. Which model each tier runs on, and what it costs, are server settings that can change, so read them from `models()` (free, read-only) instead of hardcoding them:

```python
m = c.models()
for tier in m.hosted:
    print(tier.id, tier.model, tier.reasoning, tier.step_price_usd, tier.default)  # step_price_usd: "0.010"
print(m.own_key.providers, m.own_key.default_models)
```

`reasoning` sets how much the model reasons: `"low"`, `"medium"` or `"high"`. Leave it out for the tier's or the provider's default. It is accepted by `create_task`, `run_task`, `create_session`, `send_message`, `run_message` and `create_schedule`; the API answers 400 for any other value.

```python
job = c.run_task(
    task="Go to news.ycombinator.com and return the top story title.",
    llm="browsa-smart",
    reasoning="high",
)
print(job.final_result)
print(job.llm_tier, job.reasoning)          # browsa-smart high
if job.usage:
    print(job.usage.input_tokens, job.usage.output_tokens, job.usage.requests)
print(job.llm_cost_usd)                     # None for hosted runs
```

A finished job has `usage` (`input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, `requests`), `llm_cost_usd`, `llm_tier` and `reasoning` (the level that was applied). `llm_cost_usd` is an estimate from public list prices for runs with your own key; it is `None` when unknown and always `None` for hosted runs, which are paid in credits. All four are `None` on jobs that do not have them, such as jobs run before these fields existed.

## Robots

A robot is a browser job you set up once: record a task, then run it on rows of input, on demand, on a schedule or from the API. Runs replay the recording on Phantom with no model.

```python
BOOK = "https://books.toscrape.com/catalogue"

# 1. Record a task once
job = c.run_task(
    task="Open the product page and return title, price and in_stock",
    llm="browsa",
    initial_url=f"{BOOK}/sharp-objects_997/index.html",
    # Typed fields become the robot's columns (and what monitors can watch)
    output_schema={"type": "object", "required": ["title", "price", "in_stock"], "properties": {
        "title": {"type": "string"}, "price": {"type": "string"}, "in_stock": {"type": "boolean"}}},
    record_recipe=True,
)

# 2. Save it as a robot
robot = c.robots.create(
    name="Book prices",
    from_job_id=job.id,
    inputs=[{"url": f"{BOOK}/sharp-objects_997/index.html"}, {"url": f"{BOOK}/soumission_998/index.html"}],
    schedule={"interval_seconds": 86400, "at": "09:00", "tz": "UTC"},
    monitors=[{"field": "price", "op": "changed"}],
    settings={"proxy": {"network": "datacenter"}},
)

# 3. Run it and read the rows
run = c.robot_runs.wait(c.robots.run(robot.id).id)
for r in run.rows or []:
    print(r.row, r.status, r.output or r.error_code)
csv_text = c.robot_runs.export(run.id)          # or format="json"
```

| | |
|---|---|
| Price | `robot.health.price_credits` per successful row, the same as the agent task. Failed rows are free. |
| Settings | `model` (records and repairs), `proxy` (Browsa's network, data billed per GB at the dollar prices `proxy_network()` lists; or a saved `proxy_id`, free), `browser` (`os`, `screen`), `secrets` (names of workspace secrets every row may type). Unset is Auto. `update(settings=...)` changes only the parts you pass. |
| More | `list`, `get`, `update`, `delete`, `pause`, `resume`, `runs`, `alerts`, `mark_alerts_read`. `AsyncClient` has the same under `await`. Recipes alone: `create_recipe`, `run_recipe`, `get_recipe_run`. |

Guide: <https://browsa.io/guides/robots>.

## Secrets

One vault per workspace for what an agent types but must never read: logins (with an optional one-time-code seed), one-time-code seeds and plain values. Values are write-only, and a secret is typed only on its `origins`.

```python
c.secrets.create("GITHUB_LOGIN", "login", ["github.com"],
                 username="release-bot", password=os.environ["GH_PASSWORD"],
                 description="Bot account for the release checks")

job = c.run_task(
    task="Log in to github.com with secrets.GITHUB_LOGIN and list my open pull requests",
    llm="browsa",
    secret_ids=["GITHUB_LOGIN"],   # attachment is explicit
)
```

In the task text: `secrets.NAME`, `secrets.NAME.username`, `secrets.NAME.password`, `secrets.NAME.totp`. A reference to a secret that is not in `secret_ids` is 400 `SECRET_NOT_ATTACHED`. `secret_ids` also works on `auto`, `create_schedule`, `run_recipe` and `send_message`; `act(agent_id, "type", id=14, secret="GITHUB_LOGIN:password")` types one into a field.

When a run creates a login (a signup), it is saved as a secret: `job.saved_secrets` lists what was saved (`name`, `id`, `type`, `origins`, `username_masked`, `existing`) and `job.secrets_not_saved` says why not (`code`, `message`). Pass `save_secrets=False` to opt out.

More: `list`, `get`, `update`, `delete(force=True)`, `import_env`, `usage`, `keypair` (to seal values with your own HPKE library; plain values over TLS are accepted). Changing secrets needs a key with the `secrets:write` scope.

## Connect from code and survive a cut connection

New in 0.17.0.

`create_agent` and `create_profile` take `cores` (4, 6, 8, 12, 16, 20, 24 or 32) and `device_memory` (GB: 4, 8, 16 or 32), the CPU and memory a page reads. Other values are a 400; not for macOS or the Firefox family.

`client.connect_playwright(id)` attaches Playwright to a running Phantom browser (install `playwright` yourself; it is not a dependency of this package). `client.cdp_url(id)` fetches a fresh connect address; it retries network errors, 502/503/504 and 409 `AGENT_NOT_RUNNING` (a browser that is still starting) up to 5 times, and raises 401, 402, 404 and other 4xx at once. `AsyncClient` has the same three methods, awaitable.

A service restart closes the socket with code 1001, and networks blip. The browser keeps running, so `with_reconnect` fetches a fresh address, connects again and calls your function again, up to `max_reconnects` times (default 3):

```python
def work(browser):
    # Runs again from the top after a reconnect. The pages are still open in the
    # browser, so pick up the existing page instead of assuming a fresh one.
    context = browser.contexts[0]
    page = context.pages[0] if context.pages else context.new_page()
    if page.url == "about:blank":
        page.goto("https://example.com")
    return page.title()

title = client.with_reconnect(agent["id"], work, max_reconnects=3)
```

It does not reconnect a browser that was stopped, expired or ran out of credits: you get an `APIError` with `code` `AGENT_NOT_RUNNING` and `body["stop_reason"]` (`stopped`, `ttl_reached`, `out_of_credits`, `budget_reached`, `idle` or `max_runtime`), so you see why. Errors your own function raises while the connection is fine pass through unchanged. `connect()` still returns a paste-ready snippet.

Measured on 2026-12-12 against production (`sdks/examples/reconnect-live`): attach about 1 s, recovery after a cut connection about 2.5 s.

## Firefox family

A browser created with `engine="firefox"` has no CDP address; it answers `playwright_ws`. `connect_playwright` sees that and uses `firefox.connect`, which needs the Playwright version the API pins (`limits()["engine_features"]["firefox"]["playwright_version"]`, 1.62 now). Another version gives a warning, and a failed connect names it. `AsyncClient` works the same, awaitable.

```python
import browsa  # pip install "playwright==1.62.*"
client = browsa.Client(os.environ["BROWSA_API_KEY"])
agent = client.create_agent(ttl="5m", engine="firefox")
browser = client.connect_playwright(agent["id"])
page = browser.new_page(); page.goto("https://example.com")
print(page.title()); browser.close(); client.delete_agent(agent["id"])
```

## Timeouts and retries

Every call has a deadline: 30 seconds by default (`Client(timeout=30)`). Calls that create a browser can have their own: `Client(create_timeout=60)`, or `create_agent(timeout=60)` for one call.

GET and DELETE calls are repeated up to 2 times after a timeout, a reset connection, a 429 or a gateway 502/503/504, waiting a random time that grows (up to 8 seconds). Pass `retries=0` to the client to turn that off. The API's own errors (a JSON body with a `code`) are never repeated.

`create_agent` sends an `Idempotency-Key` (yours in `idempotency_key`, or a random one). If the create call gets no answer, it is sent again with the same key, so the server returns the first browser instead of making a second one. If there is still no answer you get a `CreateTimeoutError` (`code` `CREATE_TIMEOUT`): the browser may exist anyway. List your browsers (`client.list_identities()`) and stop any you did not get an id for. Other POST calls are never repeated.

For a raw CDP connection that survives a cut, use `client.with_reconnect(id, fn)` (see above). It gives up with `AGENT_NOT_RUNNING` when the browser is gone (closed or expired), and with `BROWSER_UNREACHABLE` when it is still running but cannot be reached after `attempts` tries.

This package has no command line, so there is no `doctor` here: use `browsa doctor` from the TypeScript package or `--doctor` from the MCP server.

## Embedded data

```python
page = c.scrape("https://example.com/product", formats=["data"])
print(page["data"].get("json_ld"))
```

`formats=["data"]` returns the JSON a page embeds (JSON-LD, Next.js, Nuxt, app state) as `page["data"]`, without a model; `data_truncated` says it was cut at 2 MB. A scrape costs $0.001 a page, or $0.005 when a browser on a residential address read it, data included (`proxy_data: "included"`). A sign-in page (`blocked`, `challenge.kind: "login_required"`) and a page with no content (`error_code: "EMPTY_PAGE"`) are free.

## Lists and named fields

```python
page = c.scrape("https://example.com/search?q=lamp", scroll=5, select={
    "items": {"selector": ".item", "all": True,
              "fields": {"name": "h2", "price": {"selector": ".price", "number": True}}},
})
print(page["selected"]["items"], page.get("scrolled"))
```

`scroll` (0 to 20) scrolls the page up to that many windows before it is read, for lists that load more on scroll; `scrolled` in the answer is the windows scrolled. A `select` rule can also take `regex`, `number` and `fields` (one level of nested rules).

## Computer actions, PDF and HAR

New in 0.17.0.

```python
import json
from browsa import Client, to_viewport_point
c = Client()

# Scrape as a PDF: "pdf" is the API's base64, "pdf_bytes" the decoded file (at most 20 MB).
page = c.scrape("https://example.com", formats=["pdf"])
open("page.pdf", "wb").write(page["pdf_bytes"])

# Pixel-coordinate actions for computer-use models (free, like act).
shot = c.computer(browser_id, "screenshot")   # {"ok", "width", "height", "screenshot": {"data", "scale", ...}}
# Models answer in screenshot pixels; the viewport is shot["width"] x shot["height"] CSS pixels.
x, y = to_viewport_point(320, 180, shot["screenshot"]["scale"])
c.computer(browser_id, "left_click", x=x, y=y, screenshot_after=True)
c.computer(browser_id, "type", text="hello")
c.computer(browser_id, "key", key="ctrl+a")

# The network log as a HAR 1.2 document (parsed). Records after observe() or act().
har = c.network_log_har(browser_id)
json.dump(har, open("net.har", "w"))
```

Actions: `screenshot`, `mouse_move`, `left_click`, `right_click`, `double_click`, `drag` (`to_x`, `to_y`), `scroll` (`delta_x`, `delta_y`), `key`, `type`, `wait` (`ms`). A point outside the viewport is a 400; `HELD_BY_HUMAN`, `DIALOG_OPEN` and `BROWSER_BUSY` are 409s as for `act()`. The HAR has no header values, bodies or cookies; the Firefox family has no network log. `AsyncClient` has `computer` and `network_log_har` too.

### Exit address (0.19.0)

On scrape, recipes, `auto` and tasks, a request with no `proxy` uses the automatic exit: it starts on Browsa's own address and moves to residential only when the site refuses it. `proxy={"network": "none"}` (also on `scrape()`) keeps Browsa's own address only and never uses residential.

### File upload and `space` (0.18.0)

New in 0.18.0.

```python
# Put files into a file input of the page: id from observe(), or role= and name=.
c.upload(browser_id, ["cv.pdf", ("note.txt", b"hi")], id=14)

# Send a point as the screenshot shows it; the server divides by the scale.
r = c.computer(browser_id, "left_click", x=320, y=180, space="screenshot")
# r["scale"], r["screenshot_width"], r["screenshot_height"] next to width and height.
```

`upload` takes paths, `(name, bytes)` pairs or open binary files; at most 10 files and 25 MB in all (413 `PAYLOAD_TOO_LARGE`), names must differ, and a browser-side failure is 422 `UPLOAD_FAILED` with the page untouched. A server with file bytes switched off answers 404; `act(id, "upload", files=[paths on the browser's machine])` still works. `AsyncClient.upload` is awaitable. `space` is `"viewport"` (default) or `"screenshot"`; the bounds are checked in the space you chose.

## Async

```python
import asyncio
from browsa import AsyncClient

async def main():
    async with AsyncClient(api_key="agt_live_...") as c:
        job = await c.run_task(
            task="Scrape the top 5 products on producthunt.com today.",
            llm="claude-opus-5-5",
            llm_api_key="sk-ant-...",
            country="US",
        )
        print(job.final_result)

asyncio.run(main())
```

## Webhooks

```python
from browsa import webhooks

# In your receiver (Flask/FastAPI/whatever):
ok = webhooks.verify_signature(
    body=raw_request_body,
    header=request.headers["X-Agents-Signature"],
    secret=os.environ["BROWSA_WEBHOOK_SECRET"],  # hex-encoded
)
if not ok:
    return 401
# Trust the payload only after this point.
```

## What you get

| Capability | Notes |
|---|---|
| Sync + async clients | `Client` + `AsyncClient`, same surface |
| Real `Job` envelope | Typed dataclass + `.raw` escape hatch |
| Hosted tiers + reasoning | `llm="browsa" / "browsa-fast" / "browsa-smart"`, `reasoning=`, `models()`, `job.usage` |
| Long-poll waits | `wait_for_job(timeout=...)` uses server-side `?wait=30` |
| Live step events | `for ev in client.stream_job_events(job_id, after=0)`; resume with `after=<last n>` |
| Webhook signature verify | HMAC-SHA256, constant-time compare, skew check |
| Canonical error envelope | `AuthError`, `InvalidIDError`, `RateLimitError`, `TimeoutError`, etc.; every one is a `BrowsaError` |
| Typed | Ships `py.typed`; works with `mypy --strict` and pyright |
| `X-Request-Id` propagation | Every error carries the server's request id |
| Zero deps | Single wheel, audit-friendly, no transitive surface |

## Advanced

### Long-running tasks with progress callback

```python
def show(job):
    print(f"  step {job.step_count}/{job.progress_total}  status={job.status}")

job = c.run_task(
    task="Open-ended research: scrape arxiv for papers on test-time compute, return top 10 by citation.",
    llm="claude-opus-5-5",
    llm_api_key="sk-ant-...",
    max_steps=80,
    on_progress=show,
)
```

### Interactive (input_required) tasks

If your task can pause for human input (captcha, decision point), watch for status `input_required` and respond. Hosted tasks solve reCAPTCHA v2 picture grids (3 x 3, 4 x 4 and reloading tiles) and its audio challenge, hCaptcha, image-text captchas, GeeTest v3 and v4 puzzles, Tencent, NetEase Yidun and Dingxiang puzzles, MTCaptcha, Cutcaptcha, CyberSiARA and AWS WAF captchas (reCAPTCHA v3, Turnstile and Cloudflare's page check pass in the Phantom session by themselves) in the browser's own session: 25 free solves to try (up to 10 a day), then included with any pack (fair use 300 an hour, 3,000 a day); the types and measured pass rates are at https://browsa.io/captcha. A type that is not supported yet, or a workspace whose free solves are used and that has no pack, may still need you here. Respond like this:

```python
job = c.create_task(task="...", llm="...", llm_api_key="...")
while not job.is_terminal:
    job = c.get_job(job.id, wait=30)
    if job.status == "input_required":
        answer = input(f"Agent asks: {job.input_question}\n> ")
        job = c.respond_to_job(job.id, answer)
```

### Sessions: follow-up messages on the same browser

Start a task with `create_session` and the browser stays up after it ends (15 minutes by default, `browser_ttl_seconds` up to 3600), so you can send follow-ups that continue on the same page. A follow-up pays no new browser, only the task's steps.

```python
s = c.create_session("Go to example.com and return the page title.", llm="browsa")
first = c.wait_for_job(s.id)
print(first.final_result)

turn = c.run_message(s.session_id, "Now open the Learn more link and tell me its URL and H1")
print(turn.final_result)

session = c.get_session(s.session_id)
print(session.status, session.browser.expires_in_seconds, [t.final_result for t in session.turns])
c.stop_session(s.session_id)
```

`send_message` returns the new turn's `Job` right away (use `run_message` to wait). Model fields you leave out reuse the previous turn's model, but a BYOK `llm_api_key` must be sent again on every message. A closed browser raises `APIError` with `code == "BROWSER_EXPIRED"`; a turn still running raises `code == "SESSION_BUSY"`.

### JA3-spoofed sessions

Some sites fingerprint TLS handshake shape. Set a profile to spoof macOS Chrome:

```python
job = c.run_task(
    task="Go to a TLS-fingerprint-fingerprinted site",
    llm="claude-opus-5-5", llm_api_key="sk-...",
    ja3_profile="macos_chrome_137",  # uses utls
)
```

### Observe and act (no Playwright)

Read a running browser's page as compact text with element ids, then act on the ids. Each `act` returns what changed, not the whole page.

```python
b = c.create_agent(ttl="10m")
c.act(b["id"], "navigate", url="https://example.com/login")
view = c.observe(b["id"])
print(view["text"])                        # [3] textbox "Email"  empty …
r = c.act(b["id"], "type", id=3, text="ada@example.com")
print(r["status"], r["text"])              # ok  ~ [3] textbox "Email"  value "ada@example.com"
c.act(b["id"], "click", role="button", name="Sign in")
```

`status` is `ok`, `failed`, `blocked`, `challenge` or `stale`; none of them raises. `stale` means the ids came from a view the server no longer has (`ids_reset` is true): nothing was done and `text` carries a new view. Both calls are free. Format and actions: <https://browsa.io/docs#agents-observe>.

A captcha Browsa solves in your browser (reCAPTCHA, hCaptcha, Turnstile) is charged per solve, and each one is listed in the browser's `captcha`. `create_agent(captcha="off")` keeps Browsa from touching the browser.

To ask for one solve yourself (on either engine), call `solve_captcha(id, type=None)`; for a saved profile's open browser, `solve_profile_captcha(profile_id, type=None)`. Without `type` Browsa looks for the captcha on the open pages. A solved captcha is charged (`charged_usd`); a miss comes back as `ok` false with a `reason`, it does not raise. A solve takes up to about 80 seconds; one at a time per browser (409 `CAPTCHA_BUSY`), and 409 `HELD_BY_HUMAN` (`HeldByHumanError`) while a person controls the browser in the live view. `AsyncClient` has both.

```python
r = c.solve_captcha(b["id"], type="turnstile")
if not r["ok"]:
    print(r.get("reason"), r.get("message"))
```

### Downloads and Phantom Live

Files a browser downloads are kept with the browser, not on your machine, so Playwright's `download.save_as()` cannot reach them. List and fetch them through the API before you stop the browser:

```python
files = c.list_downloads(b["id"])                   # [{"name", "size", "modified_at"}]
data = c.download_file(b["id"], files[0]["name"])   # bytes
```

With Playwright the name is the last part of `download.path()`.

`create_live_link` gives a link that shows a running browser in any web browser, to watch or to take over:

```python
link = c.create_live_link(b["id"], scope="control", ttl_seconds=600)
print(link["live_url"])                             # opens once; make one per person
```

`scope` is `"view"` (default) or `"control"`. Both calls are free.

## Captcha solving

`browsa.captcha` is a client for Browsa's captcha API: `createTask`, `getTaskResult` and `getBalance`, plus reports and callbacks, in the format CapSolver, Anti-Captcha, CapMonster and 2Captcha's v2 API share. Same key and credits as the browser API. Failed and unsolvable tasks are not charged. Measured pass rates per type: <https://browsa.io/captcha>.

```python
from browsa.captcha import CaptchaClient, CaptchaError, tasks

cap = CaptchaClient()                    # BROWSA_API_KEY; https://captcha.browsa.io (or BROWSA_CAPTCHA_URL)
sol = cap.solve(tasks.recaptcha_v3("https://example.com/login", "6Lc...", page_action="login"))
token = sol["gRecaptchaResponse"]        # sol.task_id is the task id

text = cap.solve(tasks.image_to_text(open("captcha.png", "rb").read()))["text"]
print(cap.get_balance())                 # credits
```

Builders: `image_to_text`, `recaptcha_v2`, `recaptcha_v3`, `turnstile`, `recaptcha_v2_classification` (and `aws_waf_classification`, `slider`). Each takes `proxy=` (a URL string or `{"type", "host", "port", "username", "password"}`); without one the proxyless type is used. `AsyncCaptchaClient` has the same methods.

A task copied from code for another service works as it is: `RecaptchaV2TaskProxyless`, `TurnstileTask`, `NoCaptchaTaskProxyless` and the like are sent under Browsa's names. Errors raise `CaptchaError` with the API's `code` (`ERROR_CAPTCHA_UNSOLVABLE`, `ERROR_ZERO_BALANCE`, ...).

`solve` does not poll on a timer: it asks the API to hold each call until the task ends, so a 7 s solve is answered at 7 s. The solution says what it cost and how long it took, and you can report whether the site took it:

```python
sol = cap.solve(tasks.turnstile("https://example.com", "0x4AAAA..."))
sol.cost            # {"charged": True, "amount": 0.008, "unit": "credits", "note": "Charged once, for this solve."}
sol.solve_seconds   # 6.42
cap.report_correct(sol.task_id)     # the site took it
# cap.report_incorrect(sol.task_id) # or: the site refused it (one report per task, within 15 minutes)

for t in cap.list_types():          # every type: status, parameters, price, measured pass rate (no key needed)
    print(t["type"], t["status"], t["price"]["creditsPerSolve"], [p["name"] for p in t["required"]])
```

More builders: `geetest_slide_v3`, `geetest_slide_v4`, `cloudflare_challenge`, and the question, drag and box types:

```python
text = cap.solve(tasks.text_question("If tomorrow is Saturday, what day is today?"))["text"]
places = cap.solve(tasks.drag_drop(background, [piece1, piece2]))["coordinates"]    # one {"x", "y"} per piece
boxes = cap.solve(tasks.bounding_box(picture, "the red car"))["bounding_boxes"]     # {"xMin", "yMin", "xMax", "yMax"}
```

A failed solve is free; `CaptchaError` carries `fix` (what to change) and `charged`. An incorrect report refunds that solve once, within the workspace's report limits: `refunded` in the answer says whether a refund was made. One runnable file per task type, with every parameter: [`examples/captcha/`](https://github.com/browsa-io/browsa/tree/main/browsa-python/examples/captcha).

### Callbacks

Pass `callback_url` and the API also POSTs the finished answer (the JSON `get_task_result` gives) to your public `https://` endpoint. `get_task_result` keeps working, and the result stays there for 10 minutes.

```python
sol = cap.solve(tasks.turnstile("https://example.com", "0x4AAAA..."), callback_url="https://hooks.example.com/captcha")
secret = cap.callback_secret()            # hex; cap.rotate_callback_secret() replaces it
```

Your endpoint does three things:

```python
import json
from browsa import webhooks

seen = set()

def handle(raw_body: bytes, headers) -> tuple:                 # (HTTP status, reply body)
    if not webhooks.verify_signature(raw_body, headers.get("X-Browsa-Signature", ""), secret):
        return 401, "bad signature"
    msg = json.loads(raw_body)
    if msg.get("type") == "callback.verify":                  # once per host: echo the challenge
        return 200, json.dumps({"challenge": msg["challenge"]})
    if msg["taskId"] in seen:                                 # a repeat
        return 200, "duplicate"
    seen.add(msg["taskId"])
    # use msg["solution"] (or msg["errorCode"]), msg["cost"], msg["solveSeconds"]
    return 200, "ok"
```

- **Host check, once per host.** Before the first callback to a host the API POSTs `{"type": "callback.verify", "challenge": "..."}`; answer 2xx with `{"challenge": "<the same value>"}` within 6 s. Until the host has answered, `create_task` raises `ERROR_INVALID_CALLBACK_URL` (no task, no charge). Send one task first and let it finish before a burst.
- **Signature on every delivery.** `X-Browsa-Signature: t=<unix seconds>, v1=<hex>` is HMAC-SHA256 with the secret's bytes as key over `"<t>.<raw body>"`; `verify_signature` checks it and refuses a delivery older than 5 minutes.
- **De-duplicate on `taskId`.** A delivery can arrive more than once.

One host receives at most 60 requests a minute. The URL must be `https://` on a public host name, port 443 or 8443.

Coming from a library that cannot be pointed at another server:

```python
from browsa.captcha.compat import TwoCaptcha            # instead of: from twocaptcha import TwoCaptcha
solver = TwoCaptcha("agt_live_...")
solver.recaptcha(sitekey="6Le-...", url="https://example.com")["code"]

from browsa.captcha.compat import use_with_anticaptcha  # anticaptchaofficial: its requests go to Browsa
use_with_anticaptcha()
```

CapSolver (`capsolver.api_base = ...`) and CapMonster (`ClientOptions(service_url=...)`) take a base URL as they are.

## Docs

- API reference: <https://browsa.io/docs>
- Docs: <https://browsa.io/docs>
- Support: <mailto:support@browsa.io>

## License

MIT.
