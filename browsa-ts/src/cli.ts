#!/usr/bin/env node
/**
 * browsa CLI.
 *
 * One binary, no deps, drives the platform from the shell. Wraps the
 * SDK exactly — anything the SDK can do, the CLI can do.
 *
 *   browsa credits
 *   browsa keys
 *   browsa webhooks
 *   browsa run "Go to news.ycombinator.com and return the top story" \
 *             --llm-key sk-ant-...
 *   browsa job <uuid>
 *   browsa cancel <uuid>
 *
 * Env:
 *   BROWSA_API_KEY      required
 *   BROWSA_LLM_API_KEY  default LLM key for `run`
 *   BROWSA_LLM_KEY_ID   default saved LLM key id for `run`
 *   BROWSA_LLM          default LLM (claude-opus-5-5 with a per-task key;
 *                       otherwise the saved key's default model)
 *
 * Output is plain text for piping. Pass --json to get raw JSON envelopes
 * (then pipe to jq).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { Client, BrowsaError, type Job, type Reasoning, type PageAction, type CaptchaSolveType, type CaptchaSolveResult } from "./index.js";
import { VERSION } from "./version.js";
import { runDoctor } from "./doctor.js";

function formatBytes(n: number): string {
  if (n < 1_000) return `${n} B`;
  if (n < 1_000_000) return `${(n / 1_000).toFixed(1)} kB`;
  if (n < 1_000_000_000) return `${(n / 1_000_000).toFixed(1)} MB`;
  return `${(n / 1_000_000_000).toFixed(2)} GB`;
}

const HELP = `browsa: real browsers for AI agents

Usage:
  browsa credits                          Show balance + top-up packs
  browsa ledger [--limit N]               Per-job credit ledger
  browsa keys                             List API keys
  browsa webhooks                         List webhooks
  browsa identities                       List saved profiles (older name of: browsa profiles list)
  browsa llm-keys                         List saved LLM keys (masked)
  browsa models                           List hosted models and own-key providers
  browsa run "<task>"                     Run a browser task
        [--llm <model>]                  Default: $BROWSA_LLM, else the saved key's default model
                                         Hosted, no LLM key: browsa, browsa-fast, browsa-smart
        [--reasoning low|medium|high]    Default: the model's default
        [--llm-key <key>]                Default: $BROWSA_LLM_API_KEY
        [--llm-key-id <id>]              Saved LLM key. Default: $BROWSA_LLM_KEY_ID
                                         With no key or key id, the workspace's
                                         default saved key is used
        [--country US|GB|DE|...]
        [--max-steps N]
        [--initial-url <url>]
        [--ja3 macos_chrome_137]
        [--profile-id <profile id>]      A saved profile to run on (agt_...)
  browsa job <uuid>                       Fetch a job; with --wait N long-polls
        [--wait N]                       Block server-side up to N seconds (1-120)
  browsa cancel <uuid>                    Cancel a running job
  browsa respond <uuid> "<answer>"        Answer an input_required prompt
  browsa health                           Hit /v1/health (no auth)

Fetch a page:
  browsa fetch <url>                      Print the page as Markdown (stdout only, pipes cleanly)
        [--format markdown|html|text|data] Default: markdown; data: the JSON the page embeds
        [--wait-ms N]                    Wait N ms after load before reading
        [--wait-until fixed|load|stable|networkidle] Wait for the page to be ready (stable or networkidle: network and page quiet)
        [--wait-for SELECTOR]            Wait until a CSS selector matches before reading
        [--scroll N]                     Scroll N windows (0-20) before reading, for endless lists
        [--out FILE]                     Write the content to FILE instead of stdout
        [--profile-id <profile id>]      Read it in a saved profile's own browser (one automated job per profile)
  browsa scrape <url>                     Same as browsa fetch
  browsa extract <url> --prompt "<what>"  Pull structured data from a page; prints JSON
        [--schema FILE]                  JSON Schema file for the result
        [--profile-id <profile id>]      Read it in a saved profile's own browser (one automated job per profile)

Drive a Phantom browser:
  browsa browser create [--ttl SECONDS]   Start a browser; prints id, connect URL, live URL
  browsa browser list                     List your browsers
  browsa browser get <id>                 Show one browser
  browsa browser stop <id>                Stop a browser
  browsa browser observe <id>             Print the page as text, one element per line
  browsa browser act <id> '<json>'        Do one action, e.g. '{"action":"click","id":14}'
  browsa browser captcha <id> [--type T]  Solve the captcha on its page (charged when solved)

Saved profiles (keep cookies and logins between browsers):
  browsa profiles [list]                  List saved profiles
        [--tag T] [--favorite[ false]] [--limit N] [--include-deleted]
  browsa profiles create [--name N] [--notes T] [--tag T,T] [--favorite]   Create one and open its first browser ($1.00)
        [--timezone <IANA|auto>] [--languages en-US,en] [--startup start_page|restore] [--extensions id,id]
        [--match-exit]                    (timezone and languages follow the exit; not with --timezone or --languages)
  browsa profiles get <id>                Show one profile
  browsa profiles open <id> [--url <url>] [--restart]   Open a browser on it: $0.10 an hour, billed per minute,
                                          unused time refunded when it closes. If one is already open, that one is
                                          returned and nothing is charged (--restart opens a new one).
  browsa profiles close <id>              Stop its open browser (the profile stays)
  browsa profiles tags                    Every tag in use, with how many profiles carry it
  browsa profiles tag <id> <tag...>       Add tags
  browsa profiles untag <id> <tag...>     Remove tags
  browsa profiles favorite <id>           Star it (unfavorite removes the star)
  browsa profiles clone <id> [--name N] [--tag T,T] [--proxy-id <id> | --none]   Copy its settings into a new profile ($1.00)
  browsa profiles location <id> --network datacenter|residential --country cc   Where its next browser leaves from
  browsa profiles location <id> --proxy-id <id> | --none                         (needs no open browser)
  browsa profiles bulk <action> <id...>   close, delete, tag, untag, favorite or unfavorite (up to 50 ids;
                                          tag and untag take --tag T,T; delete takes --permanent)
  browsa profiles update <id> [--url U] [--resolution WxH] [--webrtc masked|real|disabled]
        [--geolocation-mode prompt|allow|block] [--geolocation lat,lng] [--media-devices masked|real]
        [--port-scan masked|real] [--captcha auto|off] [--timezone <IANA|auto>] [--languages de-DE,de,en|auto]
        [--startup start_page|restore] [--extensions id,id|none] [--match-exit | --reset-location]
                                          Change its settings (needs no open browser; applies from the next open)
  browsa profiles cookies export <id> [--domain d] [--out file]   Its open browser's cookies as JSON
  browsa profiles cookies import <id> <file>   Set cookies from a JSON file or a cookies.txt file (open browser needed)
  browsa profiles rename <id> "<name>"    Set the name ("" clears it)
  browsa profiles notes <id> "<text>"     Set the notes ("" clears them)
  browsa profiles delete <id> [--permanent]   Move it to the trash (where it is on; restore brings it back),
                                          or delete it for good with its cookies (--permanent)
  browsa profiles trash                   The profiles in the trash
  browsa profiles restore <id>            Take one out of the trash
  browsa profiles runs <id> [--limit N]   Its browser sessions, newest first
  browsa profiles live <id> [--control]   Phantom Live link to its open browser
  browsa profiles captcha <id> [--type T] Solve the captcha on its open browser (charged when solved)

Extensions (the workspace library; attach with profiles update --extensions):
  browsa extensions list                  List them
  browsa extensions add <chrome-web-store-url | file.zip>   Add one
  browsa extensions delete <id>           Remove it (and from every profile it was on)

Check your setup:
  browsa doctor [--browser]               Key, API, credits, free slots; --browser also opens one browser, checks
                                          the connection and closes it (costs a few credits). Exit 1 on any FAIL.

Global flags:
  --json                  Print raw JSON envelopes (pipe to jq)
  --api-key <key>         Override $BROWSA_API_KEY for this call
  --base <url>            Override https://browsa.io
  --help                  This message
  --version               Print the version (no key needed)
`;

interface ParsedArgs {
  positional: string[];
  flags: Record<string, string | true>;
}

function parse(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const name = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        flags[name] = true;
      } else {
        flags[name] = next;
        i++;
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

function printSolve(r: CaptchaSolveResult, json: boolean) {
  if (json) return out(r, true);
  console.log(r.ok ? `solved: ${r.kind} in ${r.seconds}s, charged $${r.charged_usd}` : `not solved: ${r.kind || "no captcha"}${r.reason ? ` (${r.reason})` : ""}${r.message ? `: ${r.message}` : ""}`);
}

function out(obj: unknown, json: boolean) {
  if (json) {
    console.log(JSON.stringify(obj, null, 2));
    return;
  }
  if (typeof obj === "string") return console.log(obj);
  console.log(JSON.stringify(obj, null, 2));
}

/** One line about the LLM side of a finished job; "" when the job has none of it. */
function llmSummary(job: Job): string {
  const parts: string[] = [];
  if (job.llmTier) parts.push(`tier=${job.llmTier}`);
  if (job.reasoning) parts.push(`reasoning=${job.reasoning}`);
  if (job.usage) {
    parts.push(`tokens in=${job.usage.inputTokens} out=${job.usage.outputTokens}`);
    parts.push(`requests=${job.usage.requests}`);
  }
  if (typeof job.llmCostUsd === "number") parts.push(`est. cost=$${job.llmCostUsd.toFixed(4)}`);
  return parts.length ? `llm: ${parts.join(" · ")}` : "";
}

/** The address to connect Playwright to: the browser-level HTTP endpoint (cdp_http); cdp_url is a page-level websocket. */
function connectAddress(r: Record<string, any>): string | undefined {
  return r.cdp_http ?? r.cdp_url;
}

/** Tags from `--tag a,b` plus any extra words. */
function tagList(flag: string | true | undefined, extra: string[] = []): string[] {
  const out: string[] = [];
  if (typeof flag === "string") out.push(...flag.split(","));
  out.push(...extra);
  return out.map((t) => t.trim()).filter(Boolean);
}

/** The timezone, languages, startup and extensions flags (and, for an update, the fingerprint settings) as client options. */
function launchSettings(flags: Record<string, string | true>, create = false): Record<string, any> {
  const o: Record<string, any> = {};
  const str = (k: string) => (typeof flags[k] === "string" ? (flags[k] as string) : undefined);
  const list = (v: string) => (v === "auto" || v === "none" || v === "" ? [] : v.split(",").map((x) => x.trim()).filter(Boolean));
  if (str("timezone") !== undefined) o.timezone = str("timezone");
  if (str("languages") !== undefined) o.languages = list(str("languages")!);
  if (str("startup") !== undefined) o.startup = str("startup");
  const ext = str("extensions");
  if (ext !== undefined) o.extensions = list(ext);
  if (flags["match-exit"] !== undefined) o.matchExit = flags["match-exit"] !== "false";
  if (create) return o;
  if (flags["reset-location"] !== undefined) o.resetLocation = flags["reset-location"] !== "false";
  const map: Record<string, string> = {
    url: "initialUrl", resolution: "screenResolution", webrtc: "webrtcMode", "geolocation-mode": "geolocationMode",
    geolocation: "geolocationData", "media-devices": "mediaDevicesMode", "port-scan": "portScanProtection", captcha: "captcha",
  };
  for (const [flag, key] of Object.entries(map)) if (str(flag) !== undefined) o[key] = str(flag);
  return o;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    console.log(HELP);
    return;
  }
  if (argv.includes("--version") || argv[0] === "-v" || argv[0] === "-V" || argv[0] === "version") {
    console.log(VERSION);
    return;
  }

  const args = parse(argv);
  const cmd = args.positional[0]!;
  const json = !!args.flags.json;
  const apiKey = (args.flags["api-key"] as string) || process.env.BROWSA_API_KEY;
  const baseUrl = (args.flags.base as string) || process.env.BROWSA_BASE_URL;

  if (cmd === "health") {
    const r = await fetch(`${baseUrl || "https://browsa.io"}/v1/health`);
    return out(await r.json(), json);
  }

  if (cmd === "doctor") {
    const r = await runDoctor({ apiKey, baseUrl, browser: !!args.flags.browser });
    console.log(r.lines.join("\n"));
    process.exitCode = r.failed ? 1 : 0;
    return;
  }

  if (!apiKey) {
    console.error("error: BROWSA_API_KEY is not set. Create a key at https://app.browsa.io/dashboard/keys");
    process.exit(2);
  }

  const c = new Client({ apiKey, ...(baseUrl ? { baseUrl } : {}) });

  try {
    switch (cmd) {
      case "credits": {
        const r = await c.credits();
        if (json) return out(r, true);
        console.log(`balance: ${r.balance}`);
        console.log(`packs:   ${(r.packs || []).map((p: any) => p.sku).join(", ")}`);
        return;
      }
      case "ledger": {
        const limit = args.flags.limit ? parseInt(args.flags.limit as string, 10) : 20;
        const r = await c.listLedger({ limit });
        if (json) return out(r, true);
        console.log(`balance: ${r.balance}  (${r.count} entries)\n`);
        for (const e of (r.entries || [])) {
          const sign = e.delta > 0 ? '+' : '';
          const ts = (e.created_at || '').slice(0, 19);
          console.log(`  ${ts}  ${sign}${String(e.delta).padStart(4)}  bal=${String(e.balance).padStart(5)}  ${e.reason || '-'}`);
        }
        return;
      }
      case "keys": {
        const r = await c.listKeys();
        if (json) return out(r, true);
        for (const k of r) {
          console.log(`${k.id?.slice(0, 8) ?? "-"}  ${k.name ?? "-"}  ${k.prefix ?? "-"}  ${k.revoked_at ? "[revoked]" : ""}`);
        }
        return;
      }
      case "webhooks": {
        const r = await c.listWebhooks();
        if (json) return out(r, true);
        if (!r.length) console.log("no webhooks");
        for (const h of r) {
          console.log(`${h.id.slice(0, 8)}  ${h.url}  ${(h.events || []).join(",") || "all"}`);
        }
        return;
      }
      case "llm-keys": {
        const r = await c.listLlmKeys();
        if (json) return out(r.map(({ raw, ...k }) => k), true);
        if (!r.length) console.log("no saved LLM keys (add one at https://app.browsa.io/dashboard/llm-keys)");
        for (const k of r) {
          console.log(`${k.id.slice(0, 8)}  ${k.provider}  ${k.masked}  ${k.status}${k.isDefault ? "  [default]" : ""}  ${k.name || ""}`);
        }
        return;
      }
      case "models": {
        const r = await c.models();
        if (json) return out(r.raw, true);
        if (!r.hosted.length) console.log("no hosted models");
        for (const h of r.hosted) {
          const credits = h.stepPriceUsd != null ? `$${h.stepPriceUsd}/step`
            : h.creditsPerTask != null ? `+${h.creditsPerTask} credits/task` : "-";
          console.log(`${h.id}  ${h.model || "-"}  reasoning=${h.reasoning ?? "default"}  ${credits}${h.default ? "  [default]" : ""}`);
        }
        if (r.ownKey.providers.length) {
          console.log("\nown key:");
          for (const p of r.ownKey.providers) {
            console.log(`  ${p}  ${r.ownKey.defaultModels[p] ?? "(name the model with --llm)"}`);
          }
        }
        return;
      }
      case "identities": {
        // GET /v1/agents also lists recent temporary browsers; saved profiles are the persistent ones.
        const r = (await c.listIdentities()).filter((a) => a.mode === "persistent");
        if (json) return out(r, true);
        if (!r.length) console.log("no saved profiles");
        for (const a of r) {
          console.log(`${a.id ?? "-"}  ${a.persona ?? a.options?.os_type ?? "-"}  ${a.status ?? "-"}  trust=${a.trust_score ?? "-"}`);
        }
        return;
      }
      case "profiles": {
        const sub = args.positional[1] ?? "list";
        const id = args.positional[2];
        const needId = (): string => {
          if (!id) { console.error(`error: usage: browsa profiles ${sub} <id>`); process.exit(2); }
          return id;
        };
        const label = (a: Record<string, any>) => `${a.id ?? "-"}  ${a.name || a.persona || "-"}  ${a.status ?? "-"}${a.open_session ? "  open" : ""}`;
        switch (sub) {
          case "list": {
            const fav = args.flags.favorite;
            const r = await c.listProfiles({
              includeDeleted: args.flags["include-deleted"] === true,
              ...(typeof args.flags.tag === "string" ? { tag: args.flags.tag } : {}),
              ...(fav !== undefined ? { favorite: fav !== "false" } : {}),
              ...(args.flags.limit !== undefined ? { limit: parseInt(String(args.flags.limit), 10) } : {}),
            });
            if (json) return out(r, true);
            if (!r.length) console.log("no saved profiles");
            for (const a of r) console.log(label(a));
            return;
          }
          case "create": {
            const opts: Record<string, any> = {};
            if (typeof args.flags.name === "string") opts.name = args.flags.name;
            if (typeof args.flags.notes === "string") opts.notes = args.flags.notes;
            const ctags = tagList(args.flags.tag);
            if (ctags.length) opts.tags = ctags;
            if (args.flags.favorite !== undefined) opts.favorite = args.flags.favorite !== "false";
            Object.assign(opts, launchSettings(args.flags, true));
            const r = await c.createProfile(opts);
            if (json) return out(r, true);
            console.log(`id: ${r.id ?? r.agent_id ?? "-"}`);
            const connect = connectAddress(r);
            if (connect) console.log(`connect: ${connect}`);
            if (r.live_url) console.log(`live: ${r.live_url}`);
            return;
          }
          case "get": {
            const r = await c.getProfile(needId());
            if (json) return out(r, true);
            console.log(label(r));
            if (r.notes) console.log(`notes: ${r.notes}`);
            if (r.state) console.log(`state: ${r.state}`);
            if (typeof r.storage_bytes === "number") {
              console.log(`size: ${formatBytes(r.storage_bytes)}${r.storage_over_limit ? " (over 5 GB)" : ""}`);
            }
            if (r.open_session) console.log(`open until: ${r.open_session.expires_at}`);
            return;
          }
          case "open": {
            const r = await c.openProfile(needId(), {
              ...(typeof args.flags.url === "string" ? { startUrl: args.flags.url } : {}),
              ...(args.flags.restart === true ? { restart: true } : {}),
            });
            if (json) return out(r, true);
            console.log(`id: ${r.id ?? id}`);
            const connect = connectAddress(r);
            if (connect) console.log(`connect: ${connect}`);
            if (r.live_url) console.log(`live: ${r.live_url}`);
            return;
          }
          case "close": {
            const r = await c.closeProfile(needId());
            if (json) return out(r, true);
            console.log(r.closed_sessions?.length ? `closed ${id}` : `nothing was open on ${id}`);
            return;
          }
          case "rename":
          case "notes": {
            const pid = needId();
            const value = args.positional[3];
            if (value === undefined) { console.error(`error: usage: browsa profiles ${sub} <id> "<text>"`); process.exit(2); }
            const r = await c.updateProfile(pid, sub === "rename" ? { name: value } : { notes: value });
            if (json) return out(r, true);
            console.log(label(r));
            return;
          }
          case "delete": {
            const d = await c.deleteProfile(needId(), { permanent: args.flags.permanent === true });
            const t = d?.state === "trashed" ? d : undefined;
            if (json) return out(t ? { ...t, deleted: true, trashed: true, id } : { deleted: true, id }, true);
            console.log(t ? `moved ${id} to the trash until ${t.purge_after} (profiles restore ${id} brings it back)` : `deleted ${id}`);
            return;
          }
          case "trash": {
            const r = await c.listTrashedProfiles();
            if (json) return out(r, true);
            if (!r.length) console.log("the trash is empty");
            for (const a of r) console.log(`${label(a)}  purge after ${a.purge_after ?? "-"}`);
            return;
          }
          case "restore": {
            const r = await c.restoreProfile(needId());
            if (json) return out(r, true);
            console.log(`restored ${id}`);
            return;
          }
          case "runs": {
            const limit = args.flags.limit !== undefined ? parseInt(String(args.flags.limit), 10) : undefined;
            const r = await c.profileRuns(needId(), limit ? { limit } : {});
            if (json) return out(r, true);
            if (!r.sessions.length) console.log("no sessions yet");
            for (const x of r.sessions) console.log(`${x.id}  ${x.status}  ${x.started_at}  ${x.seconds}s  $${x.cost_usd}`);
            return;
          }
          case "live": {
            const r = await c.profileLive(needId(), args.flags.control === true ? { scope: "control" } : {});
            if (json) return out(r, true);
            console.log(`live: ${r.live_url}`);
            if (r.expires_at) console.log(`expires: ${r.expires_at}`);
            return;
          }
          case "captcha": {
            const r = await c.solveProfileCaptcha(needId(), typeof args.flags.type === "string" ? { type: args.flags.type as CaptchaSolveType } : {});
            return printSolve(r, json);
          }
          case "tags": {
            const r = await c.profileTags();
            if (json) return out(r, true);
            if (!r.length) console.log("no tags");
            for (const t of r) console.log(`${t.tag}  ${t.count}`);
            return;
          }
          case "tag":
          case "untag": {
            const pid = needId();
            const tags = tagList(undefined, args.positional.slice(3));
            if (!tags.length) { console.error(`error: usage: browsa profiles ${sub} <id> <tag...>`); process.exit(2); }
            const r = await c.bulkProfiles([pid], sub, { tags });
            if (json) return out(r, true);
            console.log(r[0]?.ok ? `${sub === "tag" ? "tagged" : "untagged"} ${pid}: ${tags.join(", ")}` : `error: ${r[0]?.error?.code ?? "failed"}`);
            if (!r[0]?.ok) process.exit(1);
            return;
          }
          case "favorite":
          case "unfavorite": {
            const r = await c.updateProfile(needId(), { favorite: sub === "favorite" });
            if (json) return out(r, true);
            console.log(`${sub === "favorite" ? "starred" : "unstarred"} ${id}`);
            return;
          }
          case "clone": {
            const opts: Record<string, any> = {};
            if (typeof args.flags.name === "string") opts.name = args.flags.name;
            const ctags = tagList(args.flags.tag);
            if (ctags.length) opts.tags = ctags;
            if (typeof args.flags["proxy-id"] === "string") opts.proxyId = args.flags["proxy-id"];
            if (args.flags.none === true) opts.proxy = null;
            const r = await c.cloneProfile(needId(), opts);
            if (json) return out(r, true);
            console.log(`id: ${r.id ?? r.agent_id ?? "-"}`);
            const connect = connectAddress(r);
            if (connect) console.log(`connect: ${connect}`);
            if (r.live_url) console.log(`live: ${r.live_url}`);
            return;
          }
          case "location": {
            const pid = needId();
            const network = args.flags.network;
            const country = args.flags.country;
            const proxyId = args.flags["proxy-id"];
            const none = args.flags.none === true;
            const modes = [typeof network === "string", typeof proxyId === "string", none].filter(Boolean).length;
            if (modes !== 1 || (typeof network === "string" && typeof country !== "string")) {
              console.error("error: usage: browsa profiles location <id> --network <datacenter|residential> --country <cc> | --proxy-id <id> | --none");
              process.exit(2);
            }
            const opts: Record<string, any> = typeof network === "string"
              ? { proxy: { network, country } }
              : typeof proxyId === "string" ? { proxyId } : { proxy: null };
            const r = await c.updateProfile(pid, opts);
            if (json) return out(r, true);
            console.log(label(r));
            const x = r.exit_setting;
            if (x) console.log(`location: ${x.kind}${x.network ? ` ${x.network}` : ""}${x.country ? ` ${x.country}` : ""}${x.proxy_id ? ` ${x.proxy_id}` : ""} (applies from the next open)`);
            return;
          }
          case "update": {
            const pid = needId();
            const opts = launchSettings(args.flags);
            if (!Object.keys(opts).length) {
              console.error("error: usage: browsa profiles update <id> [--url U] [--resolution WxH] [--webrtc M] [--geolocation-mode M] [--geolocation lat,lng] [--media-devices M] [--port-scan M] [--captcha auto|off] [--timezone TZ] [--languages L,L] [--startup S] [--extensions id,id] [--match-exit | --reset-location]");
              process.exit(2);
            }
            const r = await c.updateProfile(pid, opts);
            if (json) return out(r, true);
            console.log(label(r));
            console.log(`changed: ${Object.keys(opts).join(", ")} (applies from the next open)`);
            return;
          }
          case "cookies": {
            const action = args.positional[2];
            const pid = args.positional[3];
            if ((action !== "export" && action !== "import") || !pid) {
              console.error("error: usage: browsa profiles cookies export <id> [--domain d] [--out file] | import <id> <file>");
              process.exit(2);
            }
            if (action === "export") {
              const r = await c.profileCookies(pid, typeof args.flags.domain === "string" ? { domain: args.flags.domain } : {});
              const text = JSON.stringify({ cookies: r.cookies }, null, 2);
              if (typeof args.flags.out === "string") {
                writeFileSync(args.flags.out, text + "\n", { mode: 0o600 });
                console.log(`${r.count} cookies written to ${args.flags.out}`);
              } else console.log(text);
              return;
            }
            const file = args.positional[4];
            if (!file) { console.error("error: usage: browsa profiles cookies import <id> <file>"); process.exit(2); }
            const raw = readFileSync(file, "utf8");
            let input: any;
            try { input = JSON.parse(raw); } catch { input = raw; }
            const r = await c.importProfileCookies(pid, typeof input === "string" ? input : Array.isArray(input) ? input : input.cookies);
            if (json) return out(r, true);
            console.log(`imported ${r.imported}, skipped ${r.skipped.length}`);
            for (const x of r.skipped) console.log(`  ${x.index}  ${x.name ?? "-"}  ${x.reason}`);
            return;
          }
          case "bulk": {
            const action = args.positional[2];
            const ids = args.positional.slice(3);
            if (!action || !ids.length) { console.error("error: usage: browsa profiles bulk <close|delete|tag|untag|favorite|unfavorite> <id...> [--tag T,T]"); process.exit(2); }
            const btags = tagList(args.flags.tag);
            const r = await c.bulkProfiles(ids, action as any, { ...(btags.length ? { tags: btags } : {}), ...(args.flags.permanent === true ? { permanent: true } : {}) });
            if (json) return out(r, true);
            for (const x of r) console.log(x.ok ? `${x.id}  ok` : `${x.id}  ${x.error?.code ?? "failed"}${x.error?.message ? `: ${x.error.message}` : ""}`);
            if (r.some((x) => !x.ok)) process.exit(1);
            return;
          }
          default:
            console.error("error: usage: browsa profiles list|create|get|open|close|rename|notes|delete|runs|live|captcha|tags|tag|untag|favorite|unfavorite|clone|location|update|cookies|bulk");
            process.exit(2);
        }
      }
      case "extensions": {
        const sub = args.positional[1] ?? "list";
        switch (sub) {
          case "list": {
            const r = await c.listExtensions();
            if (json) return out(r, true);
            if (!r.length) console.log("no extensions");
            for (const x of r) console.log(`${x.id}  ${x.name}  ${x.version ?? "-"}`);
            return;
          }
          case "add": {
            const src = args.positional[2];
            if (!src) { console.error("error: usage: browsa extensions add <chrome-web-store-url | file.zip>"); process.exit(2); }
            const r = /^https?:\/\//.test(src)
              ? await c.addExtension({ storeUrl: src })
              : await c.addExtension({ file: new Blob([readFileSync(src)]), filename: src.split("/").pop() || "extension.zip" });
            if (json) return out(r, true);
            console.log(`${r.id}  ${r.name}  ${r.version ?? "-"}`);
            return;
          }
          case "delete": {
            const eid = args.positional[2];
            if (!eid) { console.error("error: usage: browsa extensions delete <id>"); process.exit(2); }
            await c.deleteExtension(eid);
            if (json) return out({ deleted: true, id: eid }, true);
            console.log(`deleted ${eid}`);
            return;
          }
          default:
            console.error("error: usage: browsa extensions list|add|delete");
            process.exit(2);
        }
      }
      case "run": {
        const task = args.positional[1];
        if (!task) { console.error("error: missing task argument"); process.exit(2); }
        // Flags beat env; a per-task key beats a saved key id (server order).
        // With neither, the workspace's default saved key is used.
        const flagKey = args.flags["llm-key"] as string | undefined;
        const flagKeyId = args.flags["llm-key-id"] as string | undefined;
        let llmKey: string | undefined;
        let llmKeyId: string | undefined;
        if (typeof flagKey === "string") llmKey = flagKey;
        else if (typeof flagKeyId === "string") llmKeyId = flagKeyId;
        else if (process.env.BROWSA_LLM_API_KEY) llmKey = process.env.BROWSA_LLM_API_KEY;
        else if (process.env.BROWSA_LLM_KEY_ID) llmKeyId = process.env.BROWSA_LLM_KEY_ID;
        const llm = (args.flags.llm as string) || process.env.BROWSA_LLM || (llmKey ? "claude-opus-5-5" : undefined);
        // Sent as given; the API answers 400 for anything but low, medium or high.
        const reasoning = typeof args.flags.reasoning === "string" ? (args.flags.reasoning as Reasoning) : undefined;
        const hosted = llm === "browsa" || (llm ?? "").startsWith("browsa-");
        const via = hosted ? "hosted model, no key" : llmKey ? "per-task key" : llmKeyId ? `saved key ${llmKeyId}` : "workspace default key";
        let liveShown = false;
        process.stderr.write(`submitting task… (llm=${llm ?? "default"}, ${via}${reasoning ? `, reasoning=${reasoning}` : ""})\n`);
        const job = await c.runTask({
          task,
          llm,
          llmApiKey: llmKey,
          llmKeyId,
          reasoning,
          country: (args.flags.country as string) || undefined,
          maxSteps: args.flags["max-steps"] ? parseInt(args.flags["max-steps"] as string, 10) : undefined,
          initialUrl: (args.flags["initial-url"] as string) || undefined,
          ja3Profile: (args.flags.ja3 as string) || undefined,
          profileId: (args.flags["profile-id"] as string) || undefined,
          onProgress: (j) => {
            if (json) return;
            // The live link exists only while the browser runs, so show it once, early.
            if (!liveShown && j.liveUrl) { liveShown = true; process.stderr.write(`watch live: ${j.liveUrl}\n`); }
            process.stderr.write(`  step ${j.stepCount}/${j.progressTotal} · ${j.status}\r`);
          },
        });
        if (!json) process.stderr.write("\n");
        if (json) return out(job, true);
        console.log(`\n=== ${job.status} · ${job.stepCount}/${job.progressTotal} · credits_charged=${job.creditsCharged ?? "?"} ===`);
        if (job.outcome && job.outcome !== job.status) console.log(`outcome: ${job.outcome}${job.outcomeMessage ? " · " + job.outcomeMessage : ""}`);
        if (job.liveUrl) console.log(`live: ${job.liveUrl}`);
        const llmLine = llmSummary(job);
        if (llmLine) console.log(llmLine);
        if (job.finalResult) console.log("\n--- result ---\n" + job.finalResult);
        if (job.errorMessage) console.log("\n--- error ---\n" + job.errorMessage);
        return;
      }
      case "job": {
        const id = args.positional[1];
        if (!id) { console.error("error: missing job UUID"); process.exit(2); }
        const wait = args.flags.wait ? parseInt(args.flags.wait as string, 10) : 0;
        const job = await c.getJob(id, { wait });
        if (json) return out(job, true);
        console.log(`${job.id}  ${job.status}  ${job.stepCount}/${job.progressTotal}`);
        if (job.liveUrl) console.log(`live: ${job.liveUrl}`);
        const llmLine = llmSummary(job);
        if (llmLine) console.log(llmLine);
        if (job.finalResult) console.log("\n" + job.finalResult);
        if (job.errorMessage) console.log("\nerror: " + job.errorMessage);
        return;
      }
      case "cancel": {
        const id = args.positional[1];
        if (!id) { console.error("error: missing job UUID"); process.exit(2); }
        await c.cancelJob(id);
        console.log(`cancelled ${id}`);
        return;
      }
      case "respond": {
        const id = args.positional[1];
        const ans = args.positional[2];
        if (!id || !ans) { console.error("error: usage: browsa respond <uuid> \"<answer>\""); process.exit(2); }
        const job = await c.respondToJob(id, ans);
        if (json) return out(job, true);
        console.log(`${job.id}  ${job.status}`);
        return;
      }
      case "extract": {
        const url = args.positional[1];
        const prompt = args.flags.prompt;
        const schemaFile = args.flags.schema;
        if (!url || (typeof prompt !== "string" && typeof schemaFile !== "string")) {
          console.error('error: usage: browsa extract <url> --prompt "<what to extract>" [--schema FILE] [--profile-id <profile id>]'); process.exit(2);
        }
        const profileId = args.flags["profile-id"];
        if (profileId !== undefined && (profileId === true || profileId === "")) { console.error("error: --profile-id needs a saved profile's id"); process.exit(2); }
        let schema: unknown;
        if (typeof schemaFile === "string") {
          try { schema = JSON.parse(readFileSync(schemaFile, "utf8")); }
          catch (e: any) { console.error(`error: could not read --schema ${schemaFile}: ${e.message ?? e}`); process.exit(2); }
        }
        const r = await c.extract(url, {
          ...(typeof prompt === "string" ? { prompt } : {}),
          ...(schema !== undefined ? { schema } : {}),
          ...(profileId !== undefined ? { profileId: String(profileId) } : {}),
        });
        out(r, true);
        return;
      }
      case "scrape":
      case "fetch": {
        const url = args.positional[1];
        if (!url) { console.error("error: usage: browsa fetch <url> [--format markdown|html|text|data] [--wait-ms N] [--wait-until fixed|load|stable] [--wait-for SELECTOR] [--scroll N] [--out FILE] [--profile-id <profile id>]"); process.exit(2); }
        const fetchProfileId = args.flags["profile-id"];
        if (fetchProfileId !== undefined && (fetchProfileId === true || fetchProfileId === "")) { console.error("error: --profile-id needs a saved profile's id"); process.exit(2); }
        const format = args.flags.format === undefined ? "markdown" : args.flags.format;
        if (format !== "markdown" && format !== "html" && format !== "text" && format !== "data") {
          console.error("error: --format must be markdown, html, text or data"); process.exit(2);
        }
        let waitMs: number | undefined;
        if (args.flags["wait-ms"] !== undefined) {
          waitMs = Number(args.flags["wait-ms"]);
          if (!Number.isInteger(waitMs) || waitMs < 0) { console.error("error: --wait-ms must be a whole number of milliseconds"); process.exit(2); }
        }
        const waitUntil = args.flags["wait-until"];
        if (waitUntil !== undefined && waitUntil !== "fixed" && waitUntil !== "load" && waitUntil !== "stable" && waitUntil !== "networkidle") {
          console.error("error: --wait-until must be fixed, load, stable or networkidle (the same as stable)"); process.exit(2);
        }
        const waitFor = args.flags["wait-for"];
        if (waitFor !== undefined && (waitFor === true || waitFor === "")) { console.error("error: --wait-for needs a CSS selector"); process.exit(2); }
        let scroll: number | undefined;
        if (args.flags.scroll !== undefined) {
          scroll = typeof args.flags.scroll === "string" && args.flags.scroll !== "" ? Number(args.flags.scroll) : NaN;
          if (!Number.isInteger(scroll) || scroll < 0 || scroll > 20) { console.error("error: --scroll must be a whole number of windows from 0 to 20"); process.exit(2); }
        }
        const outFile = args.flags.out;
        if (outFile === true) { console.error("error: --out needs a file name"); process.exit(2); }
        const r = await c.scrape(url, {
          formats: [format],
          ...(waitMs !== undefined ? { wait_ms: waitMs } : {}),
          ...(waitUntil !== undefined ? { wait_until: waitUntil } : {}),
          ...(waitFor !== undefined ? { wait_for: waitFor } : {}),
          ...(scroll !== undefined ? { scroll } : {}),
          ...(fetchProfileId !== undefined ? { profileId: String(fetchProfileId) } : {}),
        });
        if (r.blocked || r.error_code) {
          console.error(`error: ${r.error_message || r.error_code || "the page could not be read"}${r.error_code ? ` (${r.error_code})` : ""}`);
          process.exit(1);
        }
        if (json) return out(r, true);
        if (r.data_truncated) console.error("warning: data was cut at 2 MB, the largest parts are left out");
        if (r.scrolled !== undefined) console.error(`scrolled: ${r.scrolled}`);
        const content = format === "data" ? JSON.stringify(r.data ?? {}, null, 2) : String(r[format] ?? "");
        if (outFile) { writeFileSync(outFile, content); return; }
        process.stdout.write(content.endsWith("\n") ? content : content + "\n");
        return;
      }
      case "browser": {
        const sub = args.positional[1];
        const id = args.positional[2];
        const needId = (): string => {
          if (!id) { console.error(`error: usage: browsa browser ${sub} <id>`); process.exit(2); }
          return id;
        };
        switch (sub) {
          case "create": {
            let ttl: string | undefined;
            if (args.flags.ttl !== undefined) {
              const n = Number(args.flags.ttl);
              if (!Number.isInteger(n) || n <= 0) { console.error("error: --ttl must be a whole number of seconds"); process.exit(2); }
              ttl = `${n}s`;
            }
            const r = await c.createAgent(ttl ? { ttl } : {});
            if (json) return out(r, true);
            console.log(`id: ${r.id ?? r.agent_id ?? "-"}`);
            const connect = r.cdp_url ?? r.cdp_http;
            if (connect) console.log(`connect: ${connect}`);
            if (r.live_url) console.log(`live: ${r.live_url}`);
            return;
          }
          case "list": {
            const r = await c.listIdentities();
            if (json) return out(r, true);
            if (!r.length) console.log("no browsers");
            for (const a of r) console.log(`${a.id ?? "-"}  ${a.status ?? "-"}  ${a.mode ?? "-"}  ${a.expires_at ?? "-"}`);
            return;
          }
          case "get": {
            const r = await c.getAgent(needId());
            if (json) return out(r, true);
            console.log(`id: ${r.id ?? id}`);
            console.log(`status: ${r.status ?? "-"}`);
            if (r.cdp_url) console.log(`connect: ${r.cdp_url}`);
            if (r.live_url) console.log(`live: ${r.live_url}`);
            if (r.expires_at) console.log(`expires: ${r.expires_at}`);
            return;
          }
          case "stop": {
            await c.destroyAgent(needId());
            if (json) return out({ stopped: true, id }, true);
            console.log(`stopped ${id}`);
            return;
          }
          case "observe": {
            const r = await c.observe(needId());
            if (json) return out(r, true);
            console.log(r.text);
            return;
          }
          case "act": {
            const aid = needId();
            const raw = args.positional[3];
            if (!raw) { console.error("error: usage: browsa browser act <id> '<json action>'"); process.exit(2); }
            let action: PageAction;
            try { action = JSON.parse(raw); } catch { console.error("error: the action is not valid JSON"); process.exit(2); }
            if (!action || typeof action !== "object" || Array.isArray(action)) { console.error("error: the action must be a JSON object"); process.exit(2); }
            const r = await c.act(aid, action);
            if (json) return out(r, true);
            console.log(`status: ${r.status}`);
            if (r.text) console.log(r.text);
            return;
          }
          case "captcha": {
            const r = await c.solveCaptcha(needId(), typeof args.flags.type === "string" ? { type: args.flags.type as CaptchaSolveType } : {});
            return printSolve(r, json);
          }
          default:
            console.error("error: usage: browsa browser create|list|get|stop|observe|act|captcha");
            process.exit(2);
        }
      }
      default:
        console.error(`unknown command: ${cmd}`);
        console.error(HELP);
        process.exit(2);
    }
  } catch (e) {
    if (e instanceof BrowsaError) {
      const body = { error: e.message, code: e.code, status: e.status, request_id: e.requestId };
      if (json) { console.log(JSON.stringify(body, null, 2)); process.exit(1); }
      console.error(`error: ${e.message}`);
      if (e.code)      console.error(`  code:       ${e.code}`);
      if (e.requestId) console.error(`  request_id: ${e.requestId}`);
      process.exit(1);
    }
    console.error("error:", (e as Error).message || e);
    process.exit(1);
  }
}

main();
