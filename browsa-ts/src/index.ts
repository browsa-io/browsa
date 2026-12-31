/**
 * browsa — real browsers for AI agents.
 *
 * Quickstart:
 *
 *     import { Client } from "browsa";
 *
 *     const c = new Client({ apiKey: "agt_live_..." });
 *     const job = await c.runTask({
 *         task: "Go to news.ycombinator.com and return the top story title.",
 *         llm: "browsa",
 *     });
 *     console.log(job.outcome, job.finalResult);
 *
 * Zero deps — pure Node 18+ fetch. The package ships as a small ESM+CJS
 * bundle with no transitive dependency surface, audit-friendly for
 * agencies running it inside locked-down LLM agent environments.
 */

export interface ClientOptions {
  /** An `agt_live_*` key. Default: process.env.BROWSA_API_KEY. Create a key at https://app.browsa.io/dashboard/keys */
  apiKey?: string;
  /** Another Browsa API (staging). Default: process.env.BROWSA_BASE_URL, else https://browsa.io */
  baseUrl?: string;
  /** Per-request timeout in milliseconds (default 30_000). */
  timeoutMs?: number;
  /** Custom fetch implementation; defaults to global fetch. */
  fetch?: typeof globalThis.fetch;
  /** Deadline in milliseconds for calls that create a browser (default: `timeoutMs`). A call can set its own `timeoutMs`. */
  createTimeoutMs?: number;
  /** Retries after the first try for calls that change nothing (GET, DELETE) and for creates sent with an Idempotency-Key (default 2, at most 2; 0 for none). */
  retries?: number;
  /** Replaces the wait between retries (for tests). */
  sleep?: (ms: number) => Promise<void>;
}

export type JobStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "input_required";

export const TERMINAL_STATUSES: JobStatus[] = ["completed", "failed", "cancelled"];

/** A downloadable output file a task agent wrote (incl. the session.gif recording). */
export interface JobFile {
  name: string;
  size: number;
  createdAt?: string;
}

export interface Job {
  id: string;
  status: JobStatus;
  kind: string;
  stepCount: number;
  progressDone: number;
  progressTotal: number;
  framework?: string;
  liveUrl?: string;
  agentId?: string;
  createdAt?: string;
  startedAt?: string;
  completedAt?: string;
  errorMessage?: string;
  errorCode?: string;
  creditsCharged?: number;
  /** `creditsCharged` in US dollars, 3 decimals, exact (price list v3). Unset when the API did not send it. */
  creditsChargedUsd?: string;
  finalResult?: string;
  inputQuestion?: string;
  resultUrl?: string;
  statusUrl?: string;
  /** Output files the agent wrote (download via downloadJobFile). */
  files?: JobFile[];
  /** Task secrets the job was given (domain + name). Never the values. */
  secretNames?: { domain: string; name: string }[];
  /** The task text (GET /v1/jobs/:id on a task job). */
  task?: string;
  /**
   * The session this task belongs to. Set on the 202 of a task created with
   * keepBrowser (with sessionUrl) and on the 202 of sendMessage (with turn,
   * the 1-based turn number). GET /v1/jobs/:id of a turn has sessionId but
   * no turn; runMessage keeps the turn from the 202.
   */
  sessionId?: string;
  sessionUrl?: string;
  turn?: number;
  /** The browser the task kept open (keepOpen / keepBrowser). Unset when it closed with the task. */
  browser?: KeptBrowser;
  /** keepOpen as the API accepted it ("15m", "until_stopped", "none"), on the 202. */
  keepOpen?: string;
  /** Saved LLM key the job used (never the secret). */
  llmKeyId?: string;
  /** Masked form of that key, e.g. "sk-ant-…a1b2". */
  llmKeyMasked?: string;
  /** "saved" when chosen by llmKeyId, "default" when the workspace default was used. */
  llmKeySource?: "saved" | "default" | string;
  /**
   * How the job ended: who or what ended it. Unset until the job is
   * finished. Sits beside status and errorCode and can say more: a task a
   * limit stopped that still returned a partial result is "completed" with
   * outcome "step_limit_reached".
   */
  outcome?: JobOutcome | string;
  /** One sentence that says how the job ended and, where there is one, what to try next. */
  outcomeMessage?: string;
  /** What was seen while the job ran, in the order it was first seen. Empty when nothing was. */
  signals: (JobSignal | string)[];
  /** started_at to completed_at in milliseconds. Unset until the job is finished. */
  durationMs?: number;
  /** The task's LLM token counts. Unset on jobs that have none (still running, or run before usage existed). */
  usage?: Usage;
  /**
   * Estimated LLM cost in USD from public list prices. null when unknown,
   * and always null for hosted runs, which are paid in credits. Unset when
   * the job has no such field.
   */
  llmCostUsd?: number | null;
  /** The hosted tier that ran the task ("browsa", "browsa-fast", "browsa-smart"). Unset with your own key. */
  llmTier?: string;
  /** The reasoning level that was applied. */
  reasoning?: Reasoning | string;
  /**
   * The tier of Browsa's built-in proxy network the job's browser went
   * through, null when it used your own proxy or none. Only where
   * proxyNetwork() reports enabled.
   */
  proxyNetwork: ProxyNetworkName | string | null;
  /** Bytes that went through the built-in proxy network. 0 without one. */
  proxyBytes: number;
  /** Credits charged for that data. 0 without one. */
  proxyCredits: number;
  /** True when the task was created with recordRecipe. */
  recordRecipe?: boolean;
  /** The recipe draft recorded from this run (recordRecipe), null until it is stored. */
  recipeDraftId?: string | null;
  /** What memory did for this run (task created with remember). Unset when remember was not used. */
  memory?: JobMemory;
  /**
   * Workspace secrets (secretIds) the job was given, value-free: id, name,
   * type, origins, description, placeholders. Unset when none.
   */
  secretsUsed?: Array<Record<string, unknown>>;
  /**
   * Logins the run created (a signup) and saved as workspace secrets, from
   * the job's result. Empty when none. See CreateTaskOptions.saveSecrets.
   */
  savedSecrets: SavedSecret[];
  /** Why a login the run created was not saved. Unset when nothing was refused. */
  secretsNotSaved?: SecretsNotSaved;
  /** Every captcha the run met, in order (at most 30). Unset when it met none. */
  captcha?: CaptchaAttempt[];
  /** One sentence, present when a captcha stayed unsolved: which one, whether it was tried and why it was not solved. */
  captchaMessage?: string;
  /** Untyped escape hatch for fields not yet promoted to typed surface. */
  raw: Record<string, unknown>;
}

/** The job's `result.memory`: "recorded" (remembered for next time), "replayed", "partial" (the page had changed and the agent did the rest) or "skipped". */
export interface JobMemory {
  state: "recorded" | "replayed" | "partial" | "skipped" | string;
  stepsReplayed: number;
  /** A short reason, present when the API gives one. */
  reason?: string;
}

/** Your own HTTP, HTTPS or SOCKS5 proxy. Give host and port, or server as "host:port" / "scheme://[user:pass@]host:port". */
/**
 * Optional page-ready waits for scrape() and extract(). Without them the page
 * is read after `waitMs`. `waitFor` or `waitForResponse` without `waitUntil`
 * means "load"; none combine with "fixed". The waits share one deadline
 * (`waitMs`, default 15000, at most 60000, with "load" or "stable") and run in
 * this order: waitUntil, waitForResponse, waitFor. A wait that misses the
 * deadline is a 408 WAIT_TIMEOUT and is charged like any page (the page was
 * loaded); only a request refused as invalid (400) is free.
 */
export interface QuickWaitOptions {
  /** "fixed" (default), "load" (the load event) or "stable" (load, then the network and page go quiet; "networkidle" is the same). */
  waitUntil?: "fixed" | "load" | "stable" | "networkidle";
  /** CSS selector that must match before the page is read. Not seen inside iframes or shadow DOM. */
  waitFor?: string;
  /** Wait until a response whose URL contains `url_contains` has completed; `status` is optional. */
  waitForResponse?: { url_contains: string; status?: number };
  /** Milliseconds: the wait after load, or the deadline for all the waits. */
  waitMs?: number;
}

/** Read the page in a saved profile's own browser (scrape, extract and auto). */
export interface QuickProfileOptions {
  /**
   * A saved profile's id (sent as `agent_id`): the page is read in that
   * profile's own Phantom browser, with its cookies, so a page behind a
   * login the profile is signed in to can be read. Synchronous calls only:
   * the API answers 400 with `async`, and on batch and crawl. `proxy`,
   * `country` and `os` conflict with the profile's own settings and are
   * refused (400). One automated job per profile at a time: while another
   * task, robot row or page read uses it, the call throws ProfileError
   * PROFILE_IN_USE (409, nothing charged); retry when that run ends.
   */
  profileId?: string;
}

/** A `select` rule: a value read with a CSS selector from the page's final HTML. A plain string in `select` is a selector (the first match's text). */
export interface SelectRule {
  selector: string;
  /** "text" (default), "html" or an attribute's name such as "href". */
  attr?: string;
  /** Every match, as a list. */
  all?: boolean;
  /** RE2 pattern run on the value: the first capture group, or the whole match. null when it does not match. */
  regex?: string;
  /** The first number in the value as a number ("74.7K" is 74700). Applied after `regex`. */
  number?: boolean;
  /** Rules read inside each matched element, one level deep. Not with `attr`, `regex` or `number`. */
  fields?: Record<string, string | Omit<SelectRule, "fields">>;
}

/** One value of `selected`. */
export type SelectedValue = string | number | null | { [name: string]: SelectedValue } | SelectedValue[];

/** The `ready` object on a quick response that used any wait field. */
export interface QuickReady {
  mode: string;
  waited_ms: number;
  deadline_hit: boolean;
  /** Requests still open that the `stable` wait chose to ignore. Only present for `stable`. */
  stale_requests?: number;
}

export interface ProxyConfig {
  type?: "http" | "https" | "socks5";
  host?: string;
  port?: number;
  server?: string;
  username?: string;
  password?: string;
  country?: string;
  /** Not part of the own-proxy form: see NetworkProxy. */
  network?: never;
}

/** The tiers of Browsa's built-in proxy network, and "none": Browsa's own address only, never residential (scrape, recipes, auto and tasks). */
export type ProxyNetworkName = "datacenter" | "residential" | "none";

/**
 * A tier of Browsa's built-in proxy network, billed per GB from credits:
 * `{ network: "datacenter" }` or `{ network: "residential", country: "us" }`.
 * Nothing else goes next to `network` (no host, port, server, username,
 * password or type), and no proxyId with it.
 *
 * Available only when `client.proxyNetwork()` reports `enabled`; its tiers
 * list the networks, their countries and the price per GB.
 */
export interface NetworkProxy {
  network: ProxyNetworkName;
  /** Lowercase ISO alpha-2 exit country, one of the tier's `countries`. Optional. */
  country?: string;
  type?: never; host?: never; port?: never; server?: never; username?: never; password?: never;
}

/** The `proxy` of a task, a schedule or a browser: your own proxy, or a built-in network tier. */
export type Proxy = ProxyConfig | NetworkProxy;

/** One tier of the built-in proxy network (GET /v1/proxy-network). */
export interface ProxyNetworkTier {
  network: ProxyNetworkName | string;
  /** Price: credits per GB of data through this tier. */
  creditsPerGb?: number;
  /** The same price the other way round: MB of data one credit pays for. */
  mbPerCredit?: number;
  /** Lowercase ISO alpha-2 exit countries this tier offers. */
  countries: string[];
}

/** GET /v1/proxy-network: whether the built-in network is on, and its tiers. */
export interface ProxyNetwork {
  enabled: boolean;
  tiers: ProxyNetworkTier[];
  raw: Record<string, unknown>;
}

/** How much the model reasons. Unset: the hosted tier's or the provider's default. */
export type Reasoning = "low" | "medium" | "high";

/** LLM token use of a finished task (Job.usage). Counts the server did not send are 0. */
export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Number of LLM requests the task made. */
  requests: number;
}

/**
 * One hosted tier from GET /v1/models. The model, fallbacks, default
 * reasoning and credits are server settings and can change.
 */
/** An amount of price list v3: mills (1 mill = $0.001, 100 mills = 1 credit) and the same in US dollars with 3 decimals. */
export interface PriceAmount {
  mills: number;
  usd: string;
}

/**
 * GET /v1/credits. `balance` is whole credits, rounded down; `balance_mills`
 * and `balance_usd` are exact. `prices.mills` is the whole price list under
 * price list v3 and is absent under older price lists. Fields not typed here
 * are still on the object.
 */
export interface Credits {
  workspace_id?: string;
  /** Whole credits, rounded down. */
  balance: number;
  /** Exact balance in mills (1 mill = $0.001; 1 credit = 100 mills). */
  balance_mills?: number;
  /** Exact balance in US dollars, 3 decimals (for example "59.400"). */
  balance_usd?: string;
  prices?: {
    /** Price list v3 only. */
    mills?: {
      mills_per_credit?: number;
      browser?: { per_hour?: PriceAmount; minimum?: PriceAmount; [k: string]: unknown };
      task_step?: PriceAmount;
      /** Price per step by model: browsa, browsa-fast, browsa-smart and own_key. */
      task_step_by_model?: Record<string, PriceAmount>;
      replay_step?: PriceAmount;
      scrape_page?: PriceAmount;
      scrape_protected_page?: PriceAmount;
      [k: string]: unknown;
    };
    [k: string]: unknown;
  };
  [k: string]: any;
}

/** One captcha a browser or task met (the `captcha` list on a browser or task result). */
export interface CaptchaAttempt {
  /** "turnstile", "recaptcha_v2", "recaptcha_v3", "hcaptcha", "image_text", "funcaptcha", "press_and_hold", "slider", ... */
  type: string;
  /** Whether Browsa tried to solve it. false: not tried, the reason is in `verdict`. */
  tried: boolean;
  /** "solved", or why not: "no_token", "timeout", "not_cleared", "kind_off", "not_supported", "not_entitled", "no_credits", "captcha_limit", "cap_reached", "handoff", ... */
  verdict: string;
  seconds?: number;
  /** What this captcha was charged, US dollars, 3 decimals ("0.000" when nothing was). */
  charged_usd?: string;
  /** When it happened (browser lists only). */
  at?: string;
}

/** Where a browser really leaves from (`exit` on a browser). */
export interface BrowserExit {
  /** "datacenter": no proxy. "proxy_network": Browsa's built-in network. "own_proxy": your proxy. */
  source: "datacenter" | "proxy_network" | "own_proxy";
  /** Upper-case ISO country of the exit; null for your own proxy. */
  country: string | null;
}

/** Does the exit match the location the browser or profile is pinned to (`exit_check`). */
export interface ExitCheck {
  /** "match": every pinned value agrees with the exit. "mismatch": `fields` names the ones that differ. "unchecked": nothing is known about the exit, or `fields` names the values that could not be compared. */
  status: "match" | "mismatch" | "unchecked";
  /** Any of "timezone", "languages", "country". Empty for "match". */
  fields: string[];
  /** What is known about the exit; null when nothing is. */
  exit: { country: string; city: string; timezone: string; listed: boolean } | null;
}

/**
 * Fields added to the browser object on 2026-12-02. All optional: each is
 * unset when the API does not send it (an older browser, or the create
 * response, which leaves out the settled amounts).
 */
export interface BrowserUsageFields {
  /** Where the browser really leaves from. null for a browser created before 2026-12-02 that used no proxy network. */
  exit?: BrowserExit | null;
  /** The data charge of the built-in proxy network in US dollars, 3 decimals (exact). */
  proxy_credits_usd?: string;
  /** What the browser kept once settled: credits_charged_usd less credits_refunded_usd, 3 decimals (exact). */
  net_charged_usd?: string;
  /** Refunds (unused time, a failed start or task) in US dollars, 3 decimals (exact). */
  credits_refunded_usd?: string;
  /** The captchas met in this browser, oldest first (latest 30). Unset when none. */
  captcha?: CaptchaAttempt[];
  /** On createAgent(), createProfile(), openProfile() and, when it changes the exit or the location, updateProfile(). Unset where the API does not send it. */
  exit_check?: ExitCheck;
  /** A running browser only: "human" while a person is controlling it in the live view (act() then throws HeldByHumanError), "agent" otherwise. Unset where the API does not send it. */
  control?: "human" | "agent";
  /** Only while `control` is "human": who is controlling. kind "user" (the dashboard), "link" (a control link) or "key" (an API key); `you` is true when it is your own key. */
  control_by?: ControlBy;
  /** A temporary browser started with a saved proxy only: that proxy's id. Never its address or password. */
  proxy_id?: string;
  /** "chrome" (the Chrome family) or "firefox" (the Firefox family). Fixed when a saved profile is created. */
  engine?: Engine;
  /** Firefox family browsers only, while running (a saved profile: while a browser is open on it). Connect with Playwright 1.62.x: `firefox.connect(playwright_ws, { headers: { "X-API-Key": apiKey } })`. */
  playwright_ws?: string;
}

/** Who holds a browser while `control` is "human". */
export interface ControlBy { kind: "user" | "link" | "key"; you: boolean }

/** `features` of GET /v1/limits: which optional features are on for the workspace. A name that is missing means false. */
export type LimitsFeatures = Partial<Record<"profile_bulk_create" | "profile_export" | "profile_trash" | "profile_status" | "profile_storage_mode" | "profile_bulk_update" | "profile_bulk_open" | "profile_data_used" | "network_log" | "require_proxy" | "proxy_rotate" | "cookie_formats" | "exit_check" | "human_hold" | "memory", boolean>>;

/** The browser engine: "chrome" (the default, the Chrome family, driven over CDP) or "firefox" (the Firefox family: no CDP, driven through `playwright_ws`). limits() lists `engines` and `engine_features`. */
export type Engine = "chrome" | "firefox";

/** The exact dollar amount that comes with a charge or a reservation (price list v3). */
/** `data` of a scrape with `formats: ["data"]`: only what the page has is present. */
export interface ScrapeData {
  json_ld?: unknown[];
  next_data?: unknown;
  nuxt?: unknown;
  state?: Record<string, unknown>;
  json_scripts?: { id?: string; data: unknown }[];
}

export interface ScrapeFields {
  /** Only with `select`: the same names. */
  selected?: Record<string, SelectedValue>;
  /** Only with `scroll`, when the page was scrolled: the windows scrolled. */
  scrolled?: number;
  data?: ScrapeData;
  /** The data was over 2 MB and the largest parts were left out. */
  data_truncated?: boolean;
  /** "included": the data of Browsa's proxy network is in `cost_usd`. A saved profile pays per GB ("billed_separately"). */
  proxy_data?: "included" | "billed_separately" | "waived" | (string & {});
  challenge?: { kind?: "login_required" | (string & {}); [k: string]: any };
  /** e.g. "BLOCKED" or "EMPTY_PAGE" (a 200 answer, nothing charged). */
  error_code?: string;
}

export interface WithCostUsd {
  /** Credits charged, whole credits. */
  cost_credits?: number;
  /** The same charge in US dollars, 3 decimals, exact (for example "0.003"). */
  cost_usd?: string;
}

export interface HostedModel {
  /** What to pass as `llm`: "browsa", "browsa-fast" or "browsa-smart". */
  id: string;
  /** The model the tier runs on now. */
  model: string;
  /** What it falls back to, in order. */
  fallbackModels: string[];
  /** The tier's default reasoning level; null means the model's own default. */
  reasoning: Reasoning | string | null;
  /** Flat credits a task on this tier added (price lists v1/v2). 0 under price list v3, which has no flat fee: see `stepPriceMills`. Unset if the server did not say. */
  creditsPerTask?: number;
  /** Price list v3: the price of one step on this tier, in mills (1 mill = $0.001), model included. Unset under older price lists. */
  stepPriceMills?: number;
  /** `stepPriceMills` in US dollars, 3 decimals (for example "0.030"). Unset under older price lists. */
  stepPriceUsd?: string;
  /** True for the default hosted model. */
  default: boolean;
}

/** GET /v1/models: the hosted tiers and what runs with your own key. */
export interface Models {
  hosted: HostedModel[];
  ownKey: {
    /** Providers you can bring a key for. */
    providers: (LLMKeyProvider | string)[];
    /** The model used for each provider when `llm` is omitted. */
    defaultModels: Record<string, string>;
    /** Price list v3: the price of one step on your own key, in mills. Unset under older price lists. */
    stepPriceMills?: number;
    /** `stepPriceMills` in US dollars, 3 decimals. Unset under older price lists. */
    stepPriceUsd?: string;
  };
  raw: Record<string, unknown>;
}

/** How a job ended (Job.outcome). */
export type JobOutcome =
  | "completed"
  | "failed"
  | "cancelled_by_user"
  | "timed_out"
  | "step_limit_reached"
  | "budget_reached"
  | "blocked_by_bot_check"
  | "never_started"
  | "stalled";

/** Something seen while a job ran (Job.signals). */
export type JobSignal =
  | "bot_check_seen"
  | "bot_check_passed"
  | "captcha_seen"
  | "captcha_solved"
  | "proxy_failed"
  | "navigation_failed"
  | "llm_error"
  | "llm_fallback_used"
  | "human_input_requested"
  | "captcha_handoff"
  | "file_produced"
  | "partial_result"
  | "step_error";

export type SessionStatus = "running" | "idle" | "closed";

/** One message in a session and the agent's answer. */
export interface SessionTurn {
  jobId: string;
  task: string;
  status: JobStatus;
  finalResult: string | null;
  errorCode?: string;
  errorMessage?: string;
  stepCount: number;
  durationSeconds: number | null;
  creditsCharged: number;
  /** `creditsCharged` in US dollars, 3 decimals, exact. Unset when the API did not send it. */
  creditsChargedUsd?: string;
  llm?: string;
  liveUrl?: string;
  createdAt?: string;
  startedAt?: string;
  completedAt?: string;
}

/** The session's browser right now. */
export interface SessionBrowser {
  status: "starting" | "live" | "closed";
  /** "burner" (a temporary browser) or "persistent" (a saved profile); the wire values, kept for compatibility. undefined until known. */
  mode?: "burner" | "persistent";
  liveUrl?: string;
  expiresAt?: string;
  expiresInSeconds?: number;
  /** Long browsers (keepOpen): no fixed end. Unset for a browser without a lifetime. */
  untilStopped?: boolean;
  /** The chosen end; unset when untilStopped. */
  endsAt?: string;
  /** Time paid so far (one hour is held at a time). */
  paidUntil?: string;
  idleTimeoutSeconds?: number;
  /** Credits paid for the browser: 5 for a temporary browser, 1 per saved-profile session. */
  credits: number;
}

/**
 * The browser a task kept open (keepOpen / keepBrowser), on the job: watch or
 * take it over (liveUrl), give it more time (extendAgent(agentId, ...)), or
 * send a follow-up task to it (sendMessage(sessionId, ...)).
 */
export interface KeptBrowser {
  agentId: string;
  sessionId: string;
  status: "starting" | "live" | "closed" | string;
  mode?: "burner" | "persistent" | string;
  expiresAt?: string;
  expiresInSeconds?: number;
  untilStopped?: boolean;
  endsAt?: string | null;
  paidUntil?: string;
  idleTimeoutSeconds?: number;
  liveUrl?: string;
  extendUrl?: string;
  stopUrl?: string;
  messagesUrl?: string;
}

/** GET /v1/sessions/:id: follow-up messages on the same browser. */
export interface Session {
  id: string;
  title: string;
  /** "running" while a turn is queued or running, "idle" when it takes a follow-up now, "closed" when its browser is gone. */
  status: SessionStatus;
  /** True when sendMessage would queue a turn now. */
  acceptsMessages: boolean;
  closedReason?: "expired" | "stopped" | "failed" | "single_task";
  keepBrowser: boolean;
  agentId?: string;
  browser: SessionBrowser;
  creditsCharged: number;
  /** `creditsCharged` in US dollars, 3 decimals, exact. Unset when the API did not send it. */
  creditsChargedUsd?: string;
  turnCount: number;
  turns: SessionTurn[];
  createdAt?: string;
  raw: Record<string, unknown>;
}

/** Body of POST /v1/sessions/:id/messages, besides the task. */
export interface SendMessageOptions {
  /** Left out: the previous turn's model. "browsa", "browsa-fast" and "browsa-smart" are the hosted tiers. */
  llm?: string;
  /** Reasoning level for this turn. See CreateTaskOptions.reasoning. */
  reasoning?: Reasoning;
  /** BYOK key. Send it again on every message: keys are deleted when a task ends. */
  llmApiKey?: string;
  llmBaseUrl?: string;
  /** A saved LLM key. Left out (same model): the previous turn's saved key, else the workspace default. */
  llmKeyId?: string;
  maxSteps?: number;
  /** Accepted and ignored by the API. Use maxCredits to cap what a turn may charge. */
  maxCostUsd?: number;
  /** Most credits this turn may charge. See CreateTaskOptions.maxCredits. */
  maxCredits?: number;
  /** Same shape as CreateTaskOptions.secrets. */
  secrets?: Record<string, Record<string, string>>;
  /** Workspace secrets this turn may type, as `secrets.NAME` in the task. See CreateTaskOptions.secretIds. */
  secretIds?: string[];
  /** false: do not save a login this turn creates. See CreateTaskOptions.saveSecrets. */
  saveSecrets?: boolean;
  /** Dedupes retries for 24h: a retried send returns the same turn. */
  idempotencyKey?: string;
}

/** A recurring scheduled task. */
export interface Schedule {
  id: string;
  name?: string;
  task?: string;
  llm?: string;
  intervalSeconds: number;
  enabled: boolean;
  nextRunAt?: string;
  lastRunAt?: string;
  lastJobId?: string;
  runCount: number;
  createdAt?: string;
  /** Saved LLM key the schedule runs with (the schedule stores no secret). */
  llmKeyId?: string;
  /** Reasoning level its runs use. Unset: the tier's or provider's default. */
  reasoning?: Reasoning | string;
  /** The saved profile the schedule's runs use (createSchedule({ profileId })); unset for a fresh browser. */
  agentId?: string;
  /** The browser engine its runs use ("chrome" or "firefox"). */
  engine?: Engine | string;
  raw: Record<string, unknown>;
}

export type LLMKeyProvider = "anthropic" | "openai" | "google" | "openai_compatible";

/**
 * A saved LLM provider key. The API never returns the secret: `masked` is
 * the known prefix plus the last 4 characters (e.g. "sk-ant-…a1b2").
 */
export interface LLMKey {
  id: string;
  /** "" when not set. */
  name: string;
  provider: LLMKeyProvider | string;
  masked: string;
  /** Set for openai_compatible (and optionally the others). */
  baseUrl: string | null;
  isDefault: boolean;
  status: "valid" | "invalid" | "unchecked" | string;
  statusDetail?:
    | "ok" | "invalid_key" | "insufficient_quota" | "rate_limited"
    | "provider_unreachable" | "unexpected_response" | "not_checked" | string;
  /** Plain-language text for statusDetail. */
  statusMessage?: string;
  lastValidatedAt: string | null;
  lastUsedAt: string | null;
  createdAt?: string;
  updatedAt?: string;
  raw: Record<string, unknown>;
}

export interface CreateLLMKeyOptions {
  provider: LLMKeyProvider;
  /** The provider secret. Sent once; never returned by the API. */
  apiKey: string;
  name?: string;
  /** Required for openai_compatible: a public http(s) URL. */
  baseUrl?: string;
  /**
   * true makes it the default for its provider (unsets the previous one).
   * Omitted: it becomes the default only if it is the first key of that provider.
   */
  default?: boolean;
}

export interface RotateLLMKeyOptions {
  apiKey: string;
  baseUrl?: string;
}

export interface UpdateLLMKeyOptions {
  name?: string;
  /** true sets the default flag; false removes it. */
  default?: boolean;
}

export interface Webhook {
  id: string;
  url: string;
  events: string[];
  createdAt?: string;
  lastSentAt?: string;
  lastError?: string;
  disabledAt?: string;
  raw: Record<string, unknown>;
}

export interface CreateTaskOptions {
  task: string;
  /**
   * Model id (e.g. "anthropic:claude-sonnet-5-5") to run with your own key,
   * or a hosted tier: "browsa" (the default hosted model), "browsa-fast"
   * (fastest and lightest) or "browsa-smart" (for harder tasks). Hosted
   * tiers need no LLM key and are billed per step taken (price list v3,
   * no flat fee; $0.01 a step on browsa and browsa-fast, $0.03 on
   * browsa-smart; $0.01 with your own key); models() lists the prices. May be omitted when the
   * workspace has a default saved key: the first default in the order
   * anthropic, openai, google is used with that provider's default model.
   */
  llm?: string;
  /**
   * How much the model reasons: "low", "medium" or "high". Omit for the
   * tier's or the provider's default. The API answers 400 for any other
   * value. The finished job has the level that was applied as `reasoning`.
   */
  reasoning?: Reasoning;
  /**
   * Per-task LLM key. Which key a task uses, first match wins: llmApiKey,
   * then llmKeyId, then the workspace's default saved key for the provider
   * of `llm`, then a hosted tier (llm "browsa", "browsa-fast", "browsa-smart").
   */
  llmApiKey?: string;
  /** Id of a saved LLM key of this workspace (see createLlmKey). */
  llmKeyId?: string;
  framework?: string;
  llmBaseUrl?: string;
  country?: string;
  /** Operating system the browser presents: "linux" (default), "macos", "windows" or "android" (Chrome on a real Android phone: one of 9 models drawn automatically, Android 13 to 15, touch, phone screen; a saved profile keeps its phone). "android" needs the Chrome family (the Firefox family answers 400), ignores screenResolution, and is a phone browser: it does not run Android apps. */
  osType?: string;
  maxSteps?: number;
  /**
   * Most credits this task may charge (its browser, base and step credits,
   * and the hosted-model surcharge). The task stops before the step that
   * would go over it: with a partial result it completes with `partial`,
   * otherwise it fails with error_code MAX_CREDITS_REACHED and keeps its
   * browser charge. At least 7 on a new browser (3 with profileId), plus
   * the hosted tier's creditsPerTask (see models()) when llm is a hosted
   * tier; at most 10000. Omit for no cap.
   */
  maxCredits?: number;
  ja3Profile?: string;
  initialUrl?: string;
  /**
   * The engine of the task's own browser: "chrome" (default) or "firefox"
   * (the Firefox family). A task on profileId runs on that profile's engine.
   * On the Firefox family recordRecipe, keepBrowser, keepOpen, the
   * fingerprint options and an osType other than linux or android are 400
   * ENGINE_UNSUPPORTED, before anything is charged.
   */
  engine?: Engine;
  /**
   * Run on this saved profile (its cookies, logins and settings). A task on
   * a closed profile opens its browser and closes it when the task ends
   * (cookies and tabs saved), billed per minute; keepBrowser or keepOpen
   * keeps that browser open. A profile that was already open is reused and
   * left open. One automated job per profile at a time: while another task,
   * robot row or page read uses it, the call throws ProfileError
   * PROFILE_IN_USE (409, nothing charged); retry when the other run ends.
   * On createSchedule the schedule's runs use the profile (a run that finds
   * it busy is skipped until the next one).
   */
  profileId?: string;
  webhookUrl?: string;
  /**
   * Credentials the agent can type by name without the model reading them:
   * `{ "<domain>": { "<name>": "<value>" } }`, e.g.
   * `{ "*.example.com": { x_password: process.env.EXAMPLE_PASSWORD! } }`.
   * Refer to a secret in the task by its name ("log in with x_password").
   * The model is given only the names; a value is typed only on pages whose
   * URL matches its domain ("example.com" = https://example.com,
   * "*.example.com" = it and its subdomains). Up to 20 secrets; names are
   * a-z, 0-9 and _ (max 40); values are 3 to 512 characters. Encrypted at
   * rest and deleted when the task ends; the job shows only `secretNames`.
   */
  secrets?: Record<string, Record<string, string>>;
  /**
   * Start a session: the browser stays up after the task ends, until
   * browserTtlSeconds after it launched, so sendMessage can run follow-ups
   * on it. The job then has sessionId (equal to its id) and sessionUrl.
   * Same price as a normal task browser. See createSession.
   */
  keepBrowser?: boolean;
  /** How long a kept browser lives from launch: 300 to 3600, default 900. Only with keepBrowser. */
  browserTtlSeconds?: number;
  /**
   * Keep the browser open for this long AFTER the task ends: "15m", "1h",
   * "4h", "8h", "24h", any duration, a number of seconds, or "until_stopped"
   * (until destroyAgent, idleTimeout, or the credits run out). "none" closes
   * it when the task ends. Starts a session like keepBrowser, and the job's
   * `browser` says where it is (agent id, expiresAt, live link). Billed per
   * minute like any browser; over 1h and "until_stopped" need a workspace
   * that has bought credits (else it is cut to 1h, or a 402). Don't combine
   * with browserTtlSeconds.
   */
  keepOpen?: string | number;
  /** With keepOpen: stop after this long with nothing connected ("10m"; "off" = never). */
  idleTimeout?: string;
  /**
   * The proxy of the task's browser: your own (`{ type, host, port, ... }`)
   * or a tier of Browsa's built-in network (`{ network: "datacenter",
   * country: "us" }`, only when proxyNetwork() reports enabled).
   */
  proxy?: Proxy;
  /** A saved proxy instead of `proxy` (not both, and not with a network). */
  proxyId?: string;
  /**
   * Record the run as a recipe draft (replays). When the task has finished,
   * the job has recipeDraftId; createRecipe({ fromJobId }) turns it into a
   * recipe you can run with runRecipe.
   */
  recordRecipe?: boolean;
  /**
   * Remember the steps of a successful run and repeat them the next time the
   * same task runs. It costs the same as the task; the finished job has
   * `memory`. Chrome family only; not with recordRecipe, secrets or a saved
   * profile (400 MEMORY_CONFLICT; 400 MEMORY_UNAVAILABLE when
   * limits().features.memory is off).
   */
  remember?: boolean;
  /**
   * Opt in to a captcha hand-off. When the solver gives up on a captcha still
   * on the page, the task pauses (status "input_required") and the
   * `task.needs_user` webhook carries a `live_url`. Solve it there and the
   * task continues. It waits up to 10 minutes. Off by default.
   */
  captchaHandoff?: boolean;
  /**
   * Workspace secrets (client.secrets) the task may type, by name or id, at
   * most 20. Refer to them in the task text as `secrets.NAME`,
   * `secrets.NAME.username`, `secrets.NAME.password` or `secrets.NAME.totp`
   * (a one-time code), e.g. "log in with secrets.GITHUB_LOGIN". Attachment
   * is explicit: a reference to a secret not listed here is 400
   * SECRET_NOT_ATTACHED, an unknown name 400 SECRET_NOT_FOUND. The older
   * `{{secret:NAME}}` and `%NAME%` forms still work.
   */
  secretIds?: string[];
  /**
   * When the run creates a login (a signup), the runner saves it as a
   * workspace secret and the finished job lists it in `savedSecrets` (or
   * says why not in `secretsNotSaved`). On by default on the server; pass
   * false to opt out. Sent only when set.
   */
  saveSecrets?: boolean;
  /** Pass-through for fields we haven't typed yet. */
  [extra: string]: unknown;
}

/** Create a recurring schedule: a task payload + name + interval. */
export interface CreateScheduleOptions extends CreateTaskOptions {
  name?: string;
  /** Run interval in seconds. Must be 3600 (1h) – 2592000 (30d). */
  intervalSeconds: number;
}

export interface WaitOptions {
  /** Total wall-clock ms to wait for the job to reach a terminal state. */
  timeoutMs?: number;
  /** Backoff between polls (ms). Default 2000. */
  pollMs?: number;
  /** Called after every poll — great for progress bars. */
  onProgress?: (job: Job) => void;
  /** Also return when the job is input_required (paused for you), as it is. runTask sets it with captchaHandoff. */
  returnOnInputRequired?: boolean;
}

/** One agent step from GET /v1/jobs/:id/events (snake_case, as the API sends it). */
export interface JobStepEvent {
  type: "step";
  /** Step number; the resume cursor. */
  n: number;
  /** Unix seconds when the step ended. */
  t?: number;
  action?: string;
  url?: string;
  goal?: string;
  result?: string;
  [k: string]: unknown;
}

/** The last event of a stream, sent once the job is completed or failed. */
export interface JobStatusEvent {
  type: "status";
  status: JobStatus;
  error_code: string | null;
  /** How the job ended (see JobOutcome). */
  outcome?: JobOutcome | string | null;
}

export type JobEvent = JobStepEvent | JobStatusEvent;

export interface StreamJobEventsOptions {
  /** Only yield steps with n > after. Default 0 (from the start). */
  after?: number;
  /** Seconds each long-poll request may be held open (server max 30). Default 25. */
  wait?: number;
  /** Stop early. Checked before each request and each yielded event, so an
   * in-flight long-poll still finishes (up to `wait` seconds). Breaking out
   * of the `for await` loop also stops it. */
  signal?: AbortSignal;
}

export { BrowsaError, APIError, AuthError, RateLimitError, InvalidIDError, NotFoundError, TimeoutError, ProfileError, HeldByHumanError, PROFILE_ERROR_CODES } from "./errors";
export type { ProfileErrorCode } from "./errors";
export type { ErrorEnvelope } from "./errors";
export {
  CaptchaClient, CaptchaError, CaptchaTimeoutError, captchaTasks, normalizeCaptchaTask, captchaProxyString,
  TwoCaptchaSolver, useWithAntiCaptcha, DEFAULT_CAPTCHA_URL, CAPTCHA_TASK_TYPES,
} from "./captcha";
export type {
  CaptchaClientOptions, CaptchaAnswer, CaptchaTask, CaptchaTaskType, RecognitionTaskType, TokenTaskType, CaptchaProxy,
  Solved, TokenSolution, TurnstileSolution, TextSolution, GridSolution, AwsWafSolution, SliderSolution, TwoCaptchaAnswer,
  GeeTestSlideSolution, CloudflareSolution, TextQuestionSolution, DragDropSolution, BoundingBoxSolution,
  CaptchaCost, CaptchaReport, CaptchaTypeInfo,
} from "./captcha";
import { BrowsaError, APIError, AuthError, RateLimitError, InvalidIDError, NotFoundError, TimeoutError, ProfileError, HeldByHumanError, PROFILE_ERROR_CODES } from "./errors";
import { MAX_RETRIES, MAX_RETRY_AFTER_MS, backoffMs, retryAfterMs } from "./retry";
import type { ErrorEnvelope } from "./errors";

const DEFAULT_BASE_URL = "https://browsa.io";

/** An Idempotency-Key for the calls the API refuses without one. */
const randomKey = (): string => globalThis.crypto?.randomUUID?.() ?? `sdk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
/** Browser connections (CDP over WebSocket) have a host of their own that no
 *  CDN sits in front of. The API's cdp_http / cdp_url always win; this is
 *  only the fallback connect() builds when an agent carries no CDP address.
 *  wss://browsa.io/api/v1/cdp/... keeps working. */
const DEFAULT_CDP_BASE_URL = "https://cdp.browsa.io";
const DEFAULT_TIMEOUT = 30_000;
/** Why a Phantom browser stopped, in plain words (`stop_reason` of GET /v1/agents/{id}). */
const STOP_REASON_TEXT: Record<string, string> = {
  stopped: "it was stopped",
  ttl_reached: "it reached the end of its time",
  out_of_credits: "the workspace ran out of credits",
  budget_reached: "it reached its spending limit",
  idle: "it sat idle for too long",
  max_runtime: "it reached the longest run time allowed",
};

/** Options of `cdpUrl`, `connectPlaywright`, `connectPuppeteer` and `withReconnect`. */
export interface CdpUrlOptions {
  /** Tries before giving up (default 5; waits 0.5 s, 1 s, 2 s ... up to 8 s between them, about 30 s in all). */
  attempts?: number;
  /** Replaces the wait between tries (for tests). */
  sleep?: (ms: number) => Promise<void>;
}
export interface WithReconnectOptions extends CdpUrlOptions {
  /** Reconnects allowed after the first connection (default 3). */
  maxReconnects?: number;
  /** "playwright" (default) or "puppeteer". */
  framework?: "playwright" | "puppeteer";
  /** Replaces the Playwright or Puppeteer connect step. Gets the CDP address and the auth headers; returns an object with `on("disconnected", cb)` and `isConnected()`. */
  connector?: (cdpHttp: string, headers: Record<string, string>) => Promise<any>;
}

// Playwright and Puppeteer are optional: loaded when first used, with a clear error if missing.
async function loadOptional(names: string[], install: string): Promise<any> {
  for (const n of names) {
    try { return await import(/* @vite-ignore */ n); } catch { /* try the next name */ }
  }
  throw new Error(`${names[0]} is not installed. Install it with: ${install}`);
}

const majorMinor = (v: unknown) => String(v).split(".").slice(0, 2).join(".");

// The version of the installed playwright package, or undefined when it cannot be read.
async function installedPlaywrightVersion(): Promise<string | undefined> {
  for (const n of ["playwright", "playwright-core"]) {
    try { const m: any = await import(/* @vite-ignore */ `${n}/package.json`, { with: { type: "json" } }); return (m.default ?? m).version; } catch { /* try the next name */ }
  }
  return undefined;
}

const DEFAULT_POLL_MS = 2000;
import { VERSION } from "./version";
export { VERSION };
export { backoffMs, retryAfterMs } from "./retry";
export { runDoctor } from "./doctor";
export type { DoctorOptions, DoctorResult } from "./doctor";
const USER_AGENT = `browsa-ts/${VERSION}`;

// Convert the TOP-LEVEL keys of a request body from camelCase to the
// snake_case the API expects (e.g. llmApiKey -> llm_api_key, maxChars ->
// max_chars). Idempotent for already-snake keys. Values are left untouched,
// so a user-supplied `schema` (with arbitrary property names) is preserved.
// Without this, idiomatic camelCase options spread into the body were sent
// verbatim and silently ignored by the server (e.g. extract returned no
// `data` because llmApiKey never reached it).
function snakeCaseTopLevelKeys(body: unknown): unknown {
  if (body == null || typeof body !== "object" || Array.isArray(body)) return body;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    out[k.replace(/[A-Z]/g, (m) => "_" + m.toLowerCase())] = v;
  }
  return out;
}

/** Builds the snake_case task body shared by createTask + createSchedule.
 * request() snake-cases any remaining camelCase keys + drops undefined, so
 * omitting llmApiKey (e.g. with llm:"browsa") sends no key. */
function buildTaskBody(opts: CreateTaskOptions): Record<string, unknown> {
  const body: Record<string, unknown> = {
    task: opts.task,
    llm: opts.llm,
    llm_api_key: opts.llmApiKey,
    framework: opts.framework ?? "browser-use",
  };
  const map: Record<string, string> = {
    llmKeyId: "llm_key_id",
    llmBaseUrl: "llm_base_url",
    country: "country",
    osType: "os_type",
    maxSteps: "max_steps",
    reasoning: "reasoning",
    maxCredits: "max_credits",
    ja3Profile: "ja3_profile",
    initialUrl: "initial_url",
    profileId: "profile_id",
    webhookUrl: "webhook_url",
    secrets: "secrets",
    keepBrowser: "keep_browser",
    browserTtlSeconds: "browser_ttl_seconds",
    keepOpen: "keep_open",
    idleTimeout: "idle_timeout",
    proxy: "proxy",
    proxyId: "proxy_id",
    recordRecipe: "record_recipe",
    remember: "remember",
    captchaHandoff: "captcha_handoff",
    secretIds: "secret_ids",
    saveSecrets: "save_secrets",
  };
  for (const [src, dst] of Object.entries(map)) {
    const v = (opts as any)[src];
    if (v != null) body[dst] = v;
  }
  for (const [k, v] of Object.entries(opts)) {
    if (["task", "llm", "llmApiKey", "framework", ...Object.keys(map)].includes(k)) continue;
    if (v != null) body[k] = v;
  }
  return body;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

function snakeToUsage(u: unknown): Usage | undefined {
  if (u == null || typeof u !== "object" || Array.isArray(u)) return undefined;
  const r = u as Record<string, unknown>;
  return {
    inputTokens: num(r.input_tokens),
    outputTokens: num(r.output_tokens),
    cacheReadTokens: num(r.cache_read_tokens),
    cacheWriteTokens: num(r.cache_write_tokens),
    requests: num(r.requests),
  };
}

function snakeToModels(body: Record<string, any>): Models {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, any>;
  const own = (b.own_key && typeof b.own_key === "object" ? b.own_key : {}) as Record<string, any>;
  return {
    hosted: (Array.isArray(b.hosted) ? b.hosted : []).map((h: any) => ({
      id: h?.id || "",
      model: h?.model || "",
      fallbackModels: Array.isArray(h?.fallback_models) ? h.fallback_models : [],
      reasoning: typeof h?.reasoning === "string" ? h.reasoning : null,
      creditsPerTask: typeof h?.credits_per_task === "number" ? h.credits_per_task : undefined,
      ...(typeof h?.step_price_mills === "number" ? { stepPriceMills: h.step_price_mills } : {}),
      ...(typeof h?.step_price_usd === "string" ? { stepPriceUsd: h.step_price_usd } : {}),
      default: !!h?.default,
    })),
    ownKey: {
      providers: Array.isArray(own.providers) ? own.providers : [],
      defaultModels: own.default_models && typeof own.default_models === "object" ? own.default_models : {},
      ...(typeof own.step_price_mills === "number" ? { stepPriceMills: own.step_price_mills } : {}),
      ...(typeof own.step_price_usd === "string" ? { stepPriceUsd: own.step_price_usd } : {}),
    },
    raw: b,
  };
}

function snakeToJob(body: Record<string, any>): Job {
  const result = (body.result && typeof body.result === "object" ? body.result : {}) as Record<string, any>;
  return {
    id: body.id || body.job_id || "",
    status: body.status as JobStatus,
    kind: body.kind || "",
    stepCount: Number(body.step_count || 0),
    progressDone: Number(body.progress_done || 0),
    progressTotal: Number(body.progress_total || 0),
    framework: body.framework,
    liveUrl: body.live_url,
    agentId: body.agent_id,
    createdAt: body.created_at,
    startedAt: body.started_at,
    completedAt: body.completed_at,
    errorMessage: body.error_message,
    errorCode: body.error_code,
    creditsCharged: body.credits_charged,
    creditsChargedUsd: typeof body.credits_charged_usd === "string" ? body.credits_charged_usd : undefined,
    finalResult: typeof result?.final_result === "string" ? result.final_result : undefined,
    inputQuestion: body.input_question,
    resultUrl: body.result_url,
    statusUrl: body.status_url,
    files: Array.isArray(result?.files)
      ? result.files.map((f: any) => ({ name: f.name, size: f.size, createdAt: f.created_at }))
      : undefined,
    secretNames: Array.isArray(body.secret_names) ? body.secret_names : undefined,
    task: typeof body.task === "string" ? body.task : undefined,
    sessionId: body.session_id,
    sessionUrl: body.session_url,
    turn: typeof body.turn === "number" ? body.turn : undefined,
    browser: snakeToKeptBrowser(body.browser),
    keepOpen: typeof body.keep_open === "string" ? body.keep_open : undefined,
    llmKeyId: body.llm_key_id ?? undefined,
    llmKeyMasked: body.llm_key_masked ?? undefined,
    llmKeySource: body.llm_key_source ?? undefined,
    outcome: typeof body.outcome === "string" ? body.outcome : undefined,
    outcomeMessage: typeof body.outcome_message === "string" ? body.outcome_message : undefined,
    signals: Array.isArray(body.signals) ? body.signals : [],
    durationMs: typeof body.duration_ms === "number" ? body.duration_ms : undefined,
    usage: snakeToUsage(result.usage),
    llmCostUsd: typeof result.llm_cost_usd === "number" ? result.llm_cost_usd
      : result.llm_cost_usd === null ? null : undefined,
    llmTier: typeof result.llm_tier === "string" && result.llm_tier ? result.llm_tier : undefined,
    reasoning: typeof result.reasoning === "string" && result.reasoning ? result.reasoning : undefined,
    proxyNetwork: typeof body.proxy_network === "string" && body.proxy_network ? body.proxy_network : null,
    proxyBytes: Number(body.proxy_bytes || 0),
    proxyCredits: Number(body.proxy_credits || 0),
    recordRecipe: body.record_recipe === true ? true : undefined,
    recipeDraftId: typeof body.recipe_draft_id === "string" ? body.recipe_draft_id
      : body.record_recipe === true ? null : undefined,
    memory: result?.memory && typeof result.memory === "object"
      ? { state: String(result.memory.state ?? ""), stepsReplayed: Number(result.memory.steps_replayed || 0),
          reason: typeof result.memory.reason === "string" ? result.memory.reason : undefined }
      : undefined,
    secretsUsed: Array.isArray(body.secrets_used)
      ? body.secrets_used.filter((s: unknown) => s && typeof s === "object") : undefined,
    savedSecrets: savedSecretsFromResult(result),
    secretsNotSaved: secretsNotSavedFromResult(result),
    captcha: Array.isArray(result?.captcha) ? result.captcha : undefined,
    captchaMessage: typeof result?.captcha_message === "string" ? result.captcha_message : undefined,
    raw: body,
  };
}

function snakeToKeptBrowser(b: any): KeptBrowser | undefined {
  if (!b || typeof b !== "object" || !b.agent_id) return undefined;
  return {
    agentId: b.agent_id,
    sessionId: b.session_id || "",
    status: b.status,
    mode: b.mode,
    expiresAt: b.expires_at,
    expiresInSeconds: typeof b.expires_in_seconds === "number" ? b.expires_in_seconds : undefined,
    untilStopped: typeof b.until_stopped === "boolean" ? b.until_stopped : undefined,
    endsAt: b.ends_at,
    paidUntil: b.paid_until,
    idleTimeoutSeconds: typeof b.idle_timeout_seconds === "number" ? b.idle_timeout_seconds : undefined,
    liveUrl: b.live_url,
    extendUrl: b.extend_url,
    stopUrl: b.stop_url,
    messagesUrl: b.messages_url,
  };
}

function snakeToProxyNetwork(body: Record<string, any> | null | undefined): ProxyNetwork {
  const tiers = body && Array.isArray(body.tiers) ? body.tiers : [];
  return {
    enabled: !!body && body.enabled === true,
    tiers: tiers.filter((t: any) => t && typeof t === "object").map((t: any) => ({
      network: String(t.network || ""),
      creditsPerGb: typeof t.credits_per_gb === "number" ? t.credits_per_gb : undefined,
      mbPerCredit: typeof t.mb_per_credit === "number" ? t.mb_per_credit : undefined,
      countries: Array.isArray(t.countries) ? t.countries.map(String) : [],
    })),
    raw: (body || {}) as Record<string, unknown>,
  };
}

function snakeToSession(body: Record<string, any>): Session {
  const b = (body.browser || {}) as Record<string, any>;
  return {
    id: body.id || "",
    title: body.title || "",
    status: body.status as SessionStatus,
    acceptsMessages: !!body.accepts_messages,
    closedReason: body.closed_reason,
    keepBrowser: !!body.keep_browser,
    agentId: body.agent_id,
    browser: {
      status: b.status,
      mode: b.mode,
      liveUrl: b.live_url,
      expiresAt: b.expires_at,
      expiresInSeconds: b.expires_in_seconds,
      untilStopped: typeof b.until_stopped === "boolean" ? b.until_stopped : undefined,
      endsAt: b.ends_at ?? undefined,
      paidUntil: b.paid_until,
      idleTimeoutSeconds: typeof b.idle_timeout_seconds === "number" ? b.idle_timeout_seconds : undefined,
      credits: Number(b.credits || 0),
    },
    creditsCharged: Number(body.credits_charged || 0),
    creditsChargedUsd: typeof body.credits_charged_usd === "string" ? body.credits_charged_usd : undefined,
    turnCount: Number(body.turn_count || 0),
    turns: (Array.isArray(body.turns) ? body.turns : []).map((t: any) => ({
      jobId: t.job_id || "",
      task: t.task || "",
      status: t.status as JobStatus,
      finalResult: typeof t.final_result === "string" ? t.final_result : null,
      errorCode: t.error_code,
      errorMessage: t.error_message,
      stepCount: Number(t.step_count || 0),
      durationSeconds: typeof t.duration_seconds === "number" ? t.duration_seconds : null,
      creditsCharged: Number(t.credits_charged || 0),
      creditsChargedUsd: typeof t.credits_charged_usd === "string" ? t.credits_charged_usd : undefined,
      llm: t.llm,
      liveUrl: t.live_url,
      createdAt: t.created_at,
      startedAt: t.started_at,
      completedAt: t.completed_at,
    })),
    createdAt: body.created_at,
    raw: body,
  };
}

function snakeToSchedule(body: Record<string, any>): Schedule {
  return {
    id: body.id || "",
    name: body.name,
    task: body.task,
    llm: body.llm,
    intervalSeconds: Number(body.interval_seconds || 0),
    enabled: !!body.enabled,
    nextRunAt: body.next_run_at,
    lastRunAt: body.last_run_at,
    lastJobId: body.last_job_id,
    runCount: Number(body.run_count || 0),
    createdAt: body.created_at,
    llmKeyId: body.llm_key_id ?? undefined,
    reasoning: typeof body.reasoning === "string" && body.reasoning ? body.reasoning : undefined,
    agentId: typeof body.agent_id === "string" && body.agent_id ? body.agent_id : undefined,
    engine: typeof body.engine === "string" && body.engine ? body.engine : undefined,
    raw: body,
  };
}

function snakeToLLMKey(body: Record<string, any>): LLMKey {
  return {
    id: body.id || "",
    name: body.name || "",
    provider: body.provider || "",
    masked: body.masked || "",
    baseUrl: body.base_url ?? null,
    isDefault: !!body.is_default,
    status: body.status || "",
    statusDetail: body.status_detail,
    statusMessage: body.status_message,
    lastValidatedAt: body.last_validated_at ?? null,
    lastUsedAt: body.last_used_at ?? null,
    createdAt: body.created_at,
    updatedAt: body.updated_at,
    raw: body,
  };
}

const llmKeyPath = (id: string) => `/v1/llm-keys/${encodeURIComponent(id)}`;

function snakeToWebhook(body: Record<string, any>): Webhook {
  return {
    id: body.id || "",
    url: body.url || "",
    events: body.events || [],
    createdAt: body.created_at,
    lastSentAt: body.last_sent_at,
    lastError: body.last_error,
    disabledAt: body.disabled_at,
    raw: body,
  };
}

function throwForStatus(status: number, body: ErrorEnvelope, retryAfter?: number): never {
  const code = body?.code;
  const msg = body?.error || body?.message || `HTTP ${status}`;
  const requestId = body?.request_id;
  if (status === 401 || code === "UNAUTHORIZED" || code === "INVALID_API_KEY") {
    throw new AuthError(msg, { code, requestId, status, body });
  }
  if (status === 429 || code === "RATE_LIMIT") {
    throw new RateLimitError(msg, { code, requestId, status, body, retryAfter });
  }
  if (status === 400 && code === "INVALID_ID") {
    throw new InvalidIDError(msg, { code, requestId, status, body });
  }
  if (code === "HELD_BY_HUMAN") {
    throw new HeldByHumanError(msg, { code, requestId, status, body, retryAfterS: (body as any)?.retry_after_s });
  }
  if (code && (PROFILE_ERROR_CODES as readonly string[]).includes(code)) {
    throw new ProfileError(msg, { code, requestId, status, body });
  }
  if (status === 404 || code === "NOT_FOUND") {
    throw new NotFoundError(msg, { code, requestId, status, body });
  }
  throw new APIError(msg, { code, requestId, status, body });
}

// ── Page view: observe and act without CDP ─────────────────────────────

/** One file a running browser downloaded (listDownloads()). */
export interface DownloadedFile {
  /** The site's file name, or the download id when the client asked for
   *  files named by id (Playwright does: the last part of download.path()). */
  name: string;
  /** Bytes. */
  size: number;
  modified_at?: string;
}

/** Whether a browser object is a saved profile or a temporary browser. */
export type BrowserKind = "profile" | "temporary";

/** The browser session a saved profile has open now (`open_session` on a saved profile; null when none). */
export interface OpenSession {
  id: string;
  started_at: string;
  expires_at: string;
  /** What started the session, when Browsa knows it; left out otherwise. */
  started_by?: SessionStartedBy;
}

/** What ran in a saved profile's session (`started_by`), when known. */
export interface SessionStartedBy {
  /** "task", "robot" (one row of a robot run), "schedule", "api" or "dashboard". */
  kind: "task" | "robot" | "schedule" | "api" | "dashboard" | string;
  /** The job that ran (getJob). */
  job_id?: string;
  /** kind "robot" only. */
  robot_id?: string;
  /** The task text (cut to 80 characters) or the robot's / schedule's name. */
  title?: string;
}

/** A saved profile's state: "open" (a browser is open), "closed", "creating", "failed", "deleted" or "trashed". */
export type ProfileState = "open" | "closed" | "creating" | "failed" | "deleted" | "trashed";

/** What deleteProfile() answers when the profile went to the trash. */
export interface ProfileTrashed {
  id: string;
  state: "trashed";
  trashed_at: string;
  /** Until then restoreProfile() brings it back; after it the profile is deleted for good. */
  purge_after: string;
}

/** What restoreProfile() answers. `renewal_usd` and `storage_usd` are what the restore charged. */
export interface ProfileRestored {
  restored: boolean;
  renewal_usd: string;
  storage_usd: string;
  profile: Profile;
}

/** One finished request of networkLog(). Header values, bodies and cookies are never in it; `url` is masked. */
export interface NetworkEntry {
  method: string;
  url: string;
  status: number;
  resource_type: string;
  started_at: string;
  duration_ms: number;
  request_header_names: string[];
  response_header_names: string[];
  from_cache: boolean;
  failed: boolean;
  failure_reason?: string;
}

/** What networkLog() answers. Pass `next_cursor` as `since` on the next call. */
export interface NetworkLog {
  entries: NetworkEntry[];
  next_cursor: string;
  has_more: boolean;
  /** Entries after `since` that are no longer kept. */
  dropped: number;
  /** true: `since` was not a cursor of the current log; the answer starts again from the oldest entry kept. */
  cursor_reset: boolean;
  /** A page-view session (observe() or act()) is attached to the browser now. */
  recording: boolean;
  capacity: number;
}

/** A HAR 1.2 document from networkLogHar(): one entry per log entry; header values, bodies and cookies are not recorded. */
export interface HarLog {
  log: { version: string; creator: { name: string; version: string }; entries: Array<Record<string, any>>; [k: string]: any };
}

/** The actions of computer(). Coordinates are viewport CSS pixels (see toViewportPoint). */
export type ComputerActionName =
  | "screenshot" | "mouse_move" | "left_click" | "right_click" | "double_click"
  | "drag" | "scroll" | "key" | "type" | "wait";

/** Options of computer(). Keys are the API's own (snake_case). */
export interface ComputerOptions {
  /** mouse_move, the clicks, the start of a drag, the position of a scroll. */
  x?: number;
  y?: number;
  /** drag: where it ends. */
  to_x?: number;
  to_y?: number;
  /** scroll: wheel delta in pixels; at least one is not 0. */
  delta_x?: number;
  delta_y?: number;
  /** key: a key or chord, "Enter", "ctrl+a", "Tab Tab Enter". */
  key?: string;
  /** type: the text. */
  text?: string;
  /** wait: milliseconds, at most 30000. */
  ms?: number;
  /** Also return a screenshot. */
  screenshot_after?: boolean;
  /** What x, y, to_x, to_y mean: "viewport" (default, CSS pixels) or "screenshot" (pixels of the screenshot the API returns; the server divides by `scale`). Any other value is a 400. */
  space?: "viewport" | "screenshot";
  tab?: string;
}

/** The screenshot object of computer(). `data` is base64; divide a point read off the image by `scale`. */
export interface ComputerScreenshot {
  mime: string;
  data: string;
  width: number;
  height: number;
  scale: number;
}

/** What computer() returns. `width` and `height` are the viewport in CSS pixels. */
export interface ComputerResult {
  ok: boolean;
  width: number;
  height: number;
  /** Screenshot size over viewport size, and the screenshot's size in pixels. */
  scale: number;
  screenshot_width: number;
  screenshot_height: number;
  screenshot?: ComputerScreenshot;
}

/** A point read off a screenshot (pixels of the image) to viewport CSS pixels: divide by the screenshot's `scale`. */
export function toViewportPoint(point: { x: number; y: number }, scale: number): { x: number; y: number } {
  if (!(scale > 0)) throw new RangeError("scale must be a positive number");
  return { x: Math.round(point.x / scale), y: Math.round(point.y / scale) };
}

/** What uses a saved profile (getProfile()): the robots and schedules that run on it, and the job running now. */
export interface ProfileUsedBy {
  robots: Array<{ id: string; name: string }>;
  schedules: Array<{ id: string; title: string }>;
  /** The automated job running on the profile now (a task, a robot row or a page read), or null. */
  running_job?: Record<string, any> | null;
}

/** Where a saved profile's next browser leaves from (`exit_setting`). Never holds a proxy login. */
export interface ExitSetting {
  /** "direct": no proxy; "network": Browsa's proxy network; "saved_proxy"; "own_proxy": your own proxy (not shown). */
  kind: "direct" | "network" | "saved_proxy" | "own_proxy" | string;
  /** kind "network" only. */
  network?: "datacenter" | "residential" | string;
  /** Lower-case ISO-2, when known. */
  country?: string;
  /** kind "saved_proxy" only. */
  proxy_id?: string;
  /** RFC 3339; absent when not known. A browser opened after it already uses the setting. */
  changed_at?: string;
}

/** One row of profileTags(). */
export interface ProfileTag { tag: string; count: number }

/** One result of bulkProfiles(), in the order the ids were sent. `error` is set when `ok` is false. */
export interface ProfileBulkResult {
  id: string;
  ok: boolean;
  error?: { code: string; message?: string };
}

/** What bulkOpenProfiles() answers. */
export interface ProfileBulkOpenResult {
  /** Browsers this call opened. */
  opened: number;
  /** Profiles whose browser was already open (nothing charged). */
  already_open: number;
  failed: number;
  /** One per id, in the order sent. `opened` false: a browser was already open. `browser` is what openProfile() answers. An id the call had no time left for has error code NOT_STARTED. */
  results: Array<ProfileBulkResult & { opened?: boolean; browser?: Profile }>;
}

/** Options for bulkCreateProfiles(). Pass exactly one of `fromProfileId` and `settings`. */
export interface BulkCreateProfilesOptions {
  /** 1 to 50. */
  count: number;
  /** A saved profile whose settings are copied, as cloneProfile() copies them. */
  fromProfileId?: string;
  /** The body of a single create as the API names it (snake_case), without name; {} for the defaults. */
  settings?: Record<string, any>;
  /** Saved proxies, one per profile, in order: at least `count` ids, none twice. */
  proxyIds?: string[];
  /** Default "profile-{n}". Must contain {n} when count is above 1. */
  namePattern?: string;
  /** The first value of {n}. Default 1. */
  start?: number;
  /** The API needs an Idempotency-Key. Pass one to make a retry safe; a random one is sent when you leave it out. */
  idempotencyKey?: string;
}

/** What bulkCreateProfiles() answers. `complete` false: the run stopped early; `next_start` is the `start` for a follow-up call. */
export interface ProfileBulkCreateResult {
  requested: number;
  created: number;
  failed: number;
  not_started: number;
  complete: boolean;
  charged_usd: string;
  next_start?: number;
  results: Array<{ index: number; name: string; proxy_id?: string; ok: boolean; id?: string; cost_usd?: string; warning?: string; error?: { code: string; message?: string } }>;
}

/** `data_used` on a saved profile: the lifetime total of the data it moved through Browsa's proxy network. Only `metered: false` for a profile on its own proxy or none that never used the network. */
export interface ProfileDataUsed {
  metered: boolean;
  bytes?: number;
  /** What that data was charged, US dollars. */
  usd?: string;
  /** Sessions that used the network. */
  sessions?: number;
  since?: string | null;
}

/** "keep" (default): cookies and logins are kept between browsers. "clear_on_close": the profile keeps its fingerprint, settings and exit, and every browser starts with empty storage. */
export type ProfileStorageMode = "keep" | "clear_on_close";

/**
 * A saved profile as a file (exportProfile()). Its cookies are live sign-ins:
 * whoever holds the document can use the accounts the profile is signed in
 * to, so store it like a password.
 */
export interface ProfileDocument {
  format: "browsa.profile";
  version: number;
  exported_at?: string;
  name?: string;
  settings?: Record<string, any>;
  exit?: { kind: "none" | "network" | "saved_proxy" | "own_proxy" | "unknown"; network?: string; country?: string };
  tags?: string[];
  notes?: string;
  favorite?: boolean;
  status_label?: string;
  /** null when they were not read (`cookies_reason`: "profile_closed" or "skipped"). */
  cookies?: Cookie[] | null;
  cookies_reason?: string;
}

/** Options for importProfile(). */
export interface ImportProfileOptions {
  /** Wins over the document's name. */
  name?: string;
  /** The new profile's exit, for a document that does not carry one; null for none. */
  proxy?: Proxy | Record<string, any> | null;
  proxyId?: string;
  /** true keeps the document's cookies without an expiry for 30 days. */
  persistSession?: boolean;
  idempotencyKey?: string;
}

/** The workspace's settings (workspaceSettings()). */
export interface WorkspaceSettings {
  /** true: every browser must leave through a proxy (your own or Browsa's proxy network); a create or open without one is 409 PROXY_REQUIRED. */
  require_proxy: boolean;
}

/** What rotateProxy() answers. `rotated` true means the link answered 2xx; compare `check.exit.ip` with the address before. */
export interface ProxyRotation {
  id: string;
  rotated: boolean;
  /** The HTTP status the link answered. */
  status: number;
  elapsed_ms: number;
  /** A fresh check of the proxy; null when it could not run (`check_error` says why). */
  check: Record<string, any> | null;
  check_error?: { code: string; message: string };
}

/** The action of bulkProfiles(). For the newer actions see setProfileStatus(), bulkUpdateProfiles() and bulkOpenProfiles(). */
/** What GET /v1/limits answers. Only the parts the SDK documents are typed; the rest is passed through. */
export interface Limits {
  /** The engines this API runs: "chrome" and "firefox". */
  engines?: string[];
  /** Per engine: what it supports now (operating systems in `os_types`, `extensions`, live view, downloads, recording). */
  engine_features?: Record<string, Record<string, any>>;
  features?: LimitsFeatures;
  credits?: { balance?: number; [k: string]: any };
  [k: string]: any;
}

export type ProfileBulkAction = "close" | "delete" | "tag" | "untag" | "favorite" | "unfavorite";

/** How a new browser on a saved profile starts: "start_page" (default) or "restore" (reopen the tabs of the last session). */
export type ProfileStartup = "start_page" | "restore";

/** An extension a saved profile loads (`extensions` on a profile). */
export interface ExtensionRef { id: string; name?: string; version?: string }

/** An extension in the workspace library (listExtensions()). */
export interface Extension {
  id: string;
  name: string;
  version?: string;
  size_bytes?: number;
  created_at?: string;
}

/** One cookie, as profileCookies() returns it and importProfileCookies() takes it. `expires` is Unix seconds; 0 is a session cookie. */
export interface Cookie {
  name: string;
  value: string;
  domain: string;
  path?: string;
  expires?: number;
  http_only?: boolean;
  secure?: boolean;
  same_site?: "strict" | "lax" | "none" | "unspecified";
  [k: string]: any;
}

/** What importProfileCookies() answers. Skipped cookies are listed with the reason; the others are set. */
export interface CookieImportResult {
  imported: number;
  skipped: Array<{ index: number; name?: string; reason: string }>;
  /** Cookies that were set after a change, when the API reports any (one entry each). */
  adjusted?: Array<Record<string, any>>;
  /** Where the API reads any common format: what was fixed so a cookie could be set. */
  repaired?: Array<{ index: number; name: string; domain: string; reason: string }>;
  /** Where the API reads any common format: the format the body was read as. */
  format?: "json" | "storage_state" | "netscape" | "header" | string;
  /** For a storageState: what was not used. */
  ignored?: { origins?: number };
}

/** The fields a saved profile adds to a browser object. */
export interface ProfileFields {
  /** "profile" for a saved profile, "temporary" for every other browser. */
  kind?: BrowserKind;
  /** The profile's name; empty when none. */
  name?: string;
  /** Free text; empty when none. */
  notes?: string;
  /** Up to 10 labels, sorted. */
  tags?: string[];
  /** Starred. */
  favorite?: boolean;
  /** Where the next browser leaves from; null for a profile made before the setting existed. */
  exit_setting?: ExitSetting | null;
  /** The session open now, or null. */
  open_session?: OpenSession | null;
  /** The browser's own timezone; "auto" follows the exit country. */
  timezone?: string;
  /** The browser's own languages; [] follows the exit country. */
  languages?: string[];
  /** What a new browser opens. */
  startup?: ProfileStartup;
  /** The library extensions its browsers load. */
  extensions?: ExtensionRef[];
  /** getProfile() only: the http(s) addresses of the tabs open when its browser was last stopped (up to 10). What startup "restore" reopens. */
  last_tabs?: string[];
  /** The profile's saved data in bytes (cookies, logins, history, site storage, extension data), measured when its browser last closed. null until the first close after measuring began. 1 MB = 1,000,000 bytes. */
  storage_bytes?: number | null;
  /** When storage_bytes was measured; null when never. */
  storage_measured_at?: string | null;
  /** The saved data included in the profile's price per 30 days (500 MB). */
  storage_included_bytes?: number;
  /** What the saved data above storage_included_bytes adds at the next renewal, as a decimal string ("0.000" within the allowance). */
  storage_extra_usd_per_30d?: string;
  /** true when storage_bytes is above 5 GB. A warning; nothing is blocked. */
  storage_over_limit?: boolean;
  /** "open", "closed" or "deleted". Not on every API version yet, so optional. */
  state?: ProfileState;
  /** A profile in the trash: when it was deleted, and until when restoreProfile() brings it back. */
  trashed_at?: string;
  purge_after?: string;
  /** getProfile() only, and not on every API version yet: the robots and schedules that use the profile and the job running on it. */
  used_by?: ProfileUsedBy;
  /** A label of your own ("active", "warming_up", "banned"); null when unset. Unset where the API does not send it. */
  status_label?: string | null;
  /** Unset where the API does not send it. */
  storage_mode?: ProfileStorageMode;
  /** From getProfile(); from listProfiles() only with `includeDataUsed`. Unset where the API does not send it. */
  data_used?: ProfileDataUsed;
  /** true when upgradeProfileIdentity() would succeed: a Windows Chrome family profile made before 2026-12-25 21:57 UTC, not upgraded yet. Unset where the API does not send it. */
  identity_upgrade_available?: boolean;
}

/** A saved profile as the API returns it. */
export type Profile = Record<string, any> & WithCostUsd & BrowserUsageFields & ProfileFields;

/** One browser session of a saved profile (profileRuns()). */
export interface ProfileRun {
  id: string;
  started_at: string;
  /** null while the session is open. */
  closed_at: string | null;
  /** Runs up to now while the session is open. */
  seconds: number;
  /** What the session was charged in the end, US dollars, 3 decimals. Proxy data is billed apart. */
  cost_usd: string;
  status: "running" | "closed" | "failed" | string;
}

/** What closeProfile() answers. Closing when nothing is open is not an error: `closed_sessions` is empty. */
export interface ProfileClosed {
  id: string;
  status: "closed";
  closed_sessions: string[];
  closed_at?: string;
  browser_was_running?: boolean;
}

/** Options for createProfile(): the name and notes, plus the options a saved profile takes at creation (the same as createAgent()). */
export interface CreateProfileOptions {
  /** The profile's name, up to 80 characters. */
  name?: string;
  /** Free text, up to 1500 characters. */
  notes?: string;
  /** Up to 10 labels, each 1 to 24 characters. */
  tags?: string[];
  /** Star the profile. */
  favorite?: boolean;
  country?: string; idleTimeout?: string;
  /** The page the first browser opens on (sent as `initial_url`). */
  initialUrl?: string;
  /** How long to keep the first browser, e.g. "30m" (up to 24h). */
  ttl?: string;
  /** true: the first browser runs until closeProfile(). */
  untilStopped?: boolean;
  /** true: record the first session's screen (Chrome family). */
  record?: boolean;
  /** Operating system the browser presents: "linux" (default), "macos", "windows" or "android" (Chrome on a real Android phone: one of 9 models drawn automatically, Android 13 to 15, touch, phone screen; a saved profile keeps its phone). "android" needs the Chrome family (the Firefox family answers 400), ignores screenResolution, and is a phone browser: it does not run Android apps. */
  osType?: string; ja3Profile?: string;
  screenResolution?: string; webrtcMode?: string;
  /** CPU cores a page reads: 4, 6, 8, 12, 16, 20, 24 or 32. Not for macOS or the Firefox family. */
  cores?: number;
  /** Memory in GB a page reads: 4, 8, 16 or 32. */
  deviceMemory?: number;
  /** The same as `deviceMemory`, under the API name. */
  device_memory?: number;
  /** 1 to 2^53: the same seed gives the same machine, and a saved profile keeps it. On Linux, a number from `generateFingerprints()` or `verifiedFingerprint()`; on Windows, macOS and Android any seed works. The Firefox family takes it on Linux only. Cannot be combined with `screenResolution`, `cores` or `deviceMemory`. 400 INVALID_FINGERPRINT_SEED, FINGERPRINT_SEED_UNSUPPORTED or FINGERPRINT_SEED_CONFLICT. */
  fingerprintSeed?: number;
  geolocationMode?: string; geolocationData?: string;
  mediaDevicesMode?: string; portScanProtection?: string;
  proxy?: Proxy; proxyId?: string;
  captcha?: "auto" | "off";
  /** An IANA timezone name, or "auto" (default) to follow the exit country. A timezone that does not match the exit country can look unusual to a site. */
  timezone?: string;
  /** 1 to 6 language tags, most preferred first; [] or "auto" (default) follows the exit country. */
  languages?: string[] | "auto";
  /** "start_page" (default) or "restore". */
  startup?: ProfileStartup;
  /** Up to 5 ids from listExtensions(), loaded by the profile's browsers. */
  extensions?: string[];
  /** A label of your own: a lower-case slug of at most 32 characters ("active", "warming_up", "banned"). */
  statusLabel?: string;
  /** "clear_on_close": every browser on the profile starts with empty storage. Default "keep". */
  storageMode?: ProfileStorageMode;
  /** "chrome" (default) or "firefox" (the Firefox family, see createAgent()). Fixed when the profile is created. */
  engine?: Engine;
  /** true: the timezone and languages stay automatic, so they follow the exit at every launch. Together with a pinned `timezone` or `languages` the API answers 400. Read only where the exit check is switched on. */
  matchExit?: boolean;
  /** Sent as the Idempotency-Key header: a retry with the same key does not charge twice. */
  idempotencyKey?: string;
  [k: string]: any;
}

/** Options for openProfile(). */
export interface OpenProfileOptions {
  /** The page the browser opens on (sent as `initial_url`). */
  startUrl?: string;
  country?: string;
  ttl?: string;
  untilStopped?: boolean;
  idleTimeout?: string;
  /** Close the browser already open on the profile and open (and pay for) a new one. Without it, an already-open profile answers that browser (nothing charged). */
  restart?: boolean;
  idempotencyKey?: string;
}

/** Options for listProfiles(). */
export interface ListProfilesOptions {
  /** Add deleted profiles and ones whose creation failed. */
  includeDeleted?: boolean;
  /** The newest N matching profiles: 1 to 200, default 50. */
  limit?: number;
  status?: string;
  /** "trashed": the trash (listTrashedProfiles() does the same). */
  state?: "trashed";
  /** Only profiles carrying this tag (case-insensitive). */
  tag?: string;
  /** true: only favorites; false: only the others. */
  favorite?: boolean;
  /** Only profiles with this status label (`status` is the record's own status, not the label). */
  statusLabel?: string;
  /** Search, at most 200 characters: free words (name or notes), `tag:x`, `status:x` (the label), `state:x` (open, closed, creating, deleted, failed). */
  q?: string;
  /** Add `data_used` to each profile. */
  includeDataUsed?: boolean;
}

/** Options for updateProfile(). A field left out stays as it is. */
export interface UpdateProfileOptions {
  name?: string;
  notes?: string;
  /** Replaces the whole list; [] clears it. */
  tags?: string[];
  favorite?: boolean;
  /** The new exit: Browsa's proxy network ({ network, country }), your own proxy, or null for no proxy. */
  proxy?: Proxy | Record<string, any> | null;
  /** A saved proxy as the new exit (not with `proxy`). */
  proxyId?: string;
  /** Alone: a new country on the profile's proxy network. */
  country?: string;
  /** The start page; "" clears it. */
  initialUrl?: string;
  /** WIDTHxHEIGHT, mobile-iphone or mobile-android-pixel; "" for the default. */
  screenResolution?: string;
  webrtcMode?: "masked" | "real" | "disabled" | "";
  geolocationMode?: "prompt" | "allow" | "block" | "";
  /** "lat,lng"; "" for the default. */
  geolocationData?: string;
  mediaDevicesMode?: "masked" | "real" | "";
  portScanProtection?: "masked" | "real" | "";
  /** CPU cores a page reads (as at creation); 0 = automatic. */
  cores?: number;
  /** Memory in GB a page reads (as at creation); 0 = automatic. */
  deviceMemory?: number;
  captcha?: "auto" | "off";
  /** An IANA timezone name, or "auto" to follow the exit country. A timezone that does not match the exit country can look unusual to a site. */
  timezone?: string;
  /** 1 to 6 language tags, most preferred first; [] or "auto" follows the exit country. */
  languages?: string[] | "auto";
  startup?: ProfileStartup;
  /** Replaces the list with up to 5 ids from listExtensions(); [] removes them all. */
  extensions?: string[];
  /** The profile's status label; null clears it. */
  statusLabel?: string | null;
  /** Takes effect at the next open. */
  storageMode?: ProfileStorageMode;
  /** true: clear the pinned timezone and languages, so both become automatic and follow the exit. Together with a pinned `timezone` or `languages` in the same call the API answers 400. Read only where the exit check is switched on. */
  matchExit?: boolean;
  /** The same as `matchExit` on an update. */
  resetLocation?: boolean;
}

/** Options for cloneProfile(). */
export interface CloneProfileOptions {
  /** Default: the source's name plus " (copy)". */
  name?: string;
  /** Default: the source's tags. */
  tags?: string[];
  /** Only for a source whose exit cannot be copied: the clone's proxy; null for none. */
  proxy?: Proxy | Record<string, any> | null;
  /** Only for a source whose exit cannot be copied: a saved proxy. */
  proxyId?: string;
  idempotencyKey?: string;
}

/** Options for createLiveLink(). */
export interface LiveLinkOptions {
  /** "view" watches only (default); "control" can click and type. */
  scope?: "view" | "control";
  /** 60 to 86400. Default: one hour. */
  ttlSeconds?: number;
  /** Tie the link to one task on this browser and show its steps. */
  jobId?: string;
}

/** A Phantom Live link (createLiveLink()). It opens once. */
export interface LiveLink {
  live_url: string;
  expires_at?: string;
  scope?: "view" | "control" | string;
  agent_id?: string;
  job_id?: string;
}

/** Options of observe(). */
export interface ObserveOptions {
  /** "viewport" (default) lists what is in the viewport and counts the rest; "page" lists the whole page. */
  scope?: "viewport" | "page";
  /** Approximate tokens (characters / 4). Default 2000; -1 for none. */
  budget?: number;
  /** Id of a container, table, list or select to list in full. */
  expand?: number;
  /** A tab id from `tabs`. Default: the tab used last. */
  tab?: string;
  /** Also return the view as a structure under `view`. */
  json?: boolean;
  /** The view session to check against. Default: the last one this client saw; "" sends none. */
  session?: string;
}

/** One group of fingerprintChecks(): what was measured on the live engine for one system, detector and exit. */
export interface FingerprintCheck {
  os: "linux" | "windows" | "macos" | "android";
  /** The detection vendor, e.g. "fingerprint". */
  detector: string;
  /** "home" (a residential address) or "datacenter". */
  exit: "home" | "datacenter";
  runs: number;
  /** Runs read as a real device (not tampered, not a virtual machine). */
  passed: number;
  /** Highest over the runs; absent when no run reported one. */
  virtual_machine_score_max?: number;
  tampering_score_max?: number;
  last_checked_at: string;
}

/** What fingerprintChecks() returns. */
export interface FingerprintChecks {
  /** The browser engine the checks were run on, e.g. "159-v27". */
  engine: string;
  /** Empty when nothing was measured on this engine yet. */
  checks: FingerprintCheck[];
}

/** Options of generateFingerprints() and verifiedFingerprint(). Windows, Mac and Android phone identities are applied at launch, so os is "linux" only. */
export interface FingerprintOptions {
  os?: "linux";
  /** IANA name, e.g. "Europe/Berlin". */
  timezone?: string;
  /** At most 8, e.g. ["de-DE", "de"]. */
  languages?: string[];
}

/** A generated fingerprint in its public form; the same seed gives the same fingerprint. */
export interface GeneratedFingerprint {
  seed: number;
  fingerprint: Record<string, any>;
}

/** What verifiedFingerprint() returns: a fingerprint that passed in a real browser on the live engine. */
export interface VerifiedFingerprint extends GeneratedFingerprint {
  verified: {
    engine: string;
    generator_version: number;
    checks: { detector: string; passes: number; last_judged_at: string }[];
  };
}

/** What upgradeProfileIdentity() returns. */
export interface IdentityUpgrade {
  id: string;
  identity: "windows-laptop";
  applies: "next_launch";
}

/** The captcha kinds solveCaptcha() can be told to solve. */
export type CaptchaSolveType = "recaptcha_v2" | "hcaptcha" | "turnstile" | "image_text" | "press_and_hold" | "slider" | "aws_waf";

/** The attempt solveCaptcha() / solveProfileCaptcha() answers. `ok` false says why in `reason` and `message`. */
export interface CaptchaSolveResult {
  ok: boolean;
  /** The captcha met; empty when the page showed none. */
  kind: string;
  /** Set when ok is false: "not_supported", "no_widget", "not_entitled", "no_credits", "spend_limit", "captcha_limit", "captcha_unavailable", "timeout", "rejected", "refused", ... */
  reason?: string;
  message?: string;
  rounds: number;
  seconds: number;
  puzzle: boolean;
  /** US dollars, 3 decimals ("0.000" when nothing was charged). */
  charged_usd: string;
  trial?: boolean;
  trial_left?: number;
  trial_message?: string;
}

/** A tab of the browser, as observe() lists it. */
export interface PageTab {
  id: string;
  url?: string;
  title?: string;
  /** The tab the answer is about. */
  active: boolean;
}

/** What observe() returns. Keys are the API's own (snake_case). */
export interface PageView {
  /** The view for a model: one element per line, `[id] role "name"  state`. */
  text: string;
  /** "challenge": a full-page bot check, nothing is read. "dialog": a JavaScript dialog is open. */
  state: "ok" | "challenge" | "dialog";
  url: string;
  title: string;
  scope?: string;
  scroll_y?: number;
  page_h?: number;
  viewport_w?: number;
  viewport_h?: number;
  /** Approximate size of `text` (characters / 4). */
  tokens?: number;
  total?: number;
  total_interactive?: number;
  degraded?: number;
  truncated?: boolean;
  loading?: boolean;
  dialog?: Record<string, any>;
  challenge?: Record<string, any>;
  tab: string;
  tabs?: PageTab[];
  /** The view session. Ids are valid while it stays the same. */
  session: string;
  /** True when this call started a new view session: ids from earlier answers are not valid. */
  ids_reset: boolean;
  /** With `json: true`: the view as a structure. */
  view?: Record<string, any>;
}

/** One action for act(): the engine's action object. */
export interface PageAction {
  action:
    | "click" | "type" | "press" | "select" | "check" | "uncheck" | "hover" | "scroll"
    | "navigate" | "back" | "forward" | "reload" | "wait" | "upload" | "dialog";
  /** Target element, from a view. Or `role` + `name`, or `x` + `y` for a click. */
  id?: number;
  role?: string;
  name?: string;
  x?: number;
  y?: number;
  /** type: the text. wait for text: the text. dialog: the prompt answer. */
  text?: string;
  /**
   * type, instead of `text`: a workspace secret typed by reference, e.g.
   * "GITHUB_LOGIN:password" (`NAME`, `NAME:username`, `NAME:password` or
   * `TOTP:NAME`). The value never reaches you; it is typed only when the
   * page's origin is one of the secret's origins (status "secret_origin"
   * and nothing typed otherwise).
   */
  secret?: string;
  clear?: boolean;
  submit?: boolean;
  /** press: "Enter", "Control+A", "Tab Tab Enter". */
  keys?: string;
  /** select: option text or value. */
  option?: string;
  double?: boolean;
  right?: boolean;
  modifiers?: Array<"Control" | "Shift" | "Alt" | "Meta">;
  /** scroll: pixels, positive is down. */
  dy?: number;
  to?: "top" | "bottom";
  url?: string;
  /** wait: a fixed time, at most 30000. */
  ms?: number;
  for?: "text" | "id-gone" | "url-change";
  /** wait: milliseconds, default 10000, at most 30000. */
  timeout?: number;
  /** upload: paths on the browser's machine. */
  files?: string[];
  /** dialog: accept (true) or dismiss. */
  accept?: boolean;
  tab?: string;
  json?: boolean;
  session?: string;
}

/** A file for upload(): a path (Node only), a Blob or File, or bytes (Buffer, Uint8Array, Blob) with a name. */
export type UploadFileInput = string | Blob | { name: string; data: Blob | Uint8Array };

/** The target element of upload(): `id` from a view, or `role` + `name`; `tab` and `session` as for act(). */
export interface UploadOptions {
  id?: number;
  role?: string;
  name?: string;
  tab?: string;
  session?: string;
}

/** What act() returns. Keys are the API's own (snake_case). */
export interface ActResult {
  /** What happened, for a model: the changes, how the page settled, a new view after a navigation. */
  text: string;
  /** "stale": the id is from a view the server no longer has; nothing was done, `text` carries a new view. */
  status: "ok" | "failed" | "blocked" | "challenge" | "stale" | "secret_origin" | (string & {});
  reason?: string;
  action: string;
  url?: string;
  navigation?: { url: string; same_document: boolean };
  fresh_view?: string;
  settle?: Record<string, any>;
  new_tabs?: string[];
  downloads?: string[];
  dialog?: Record<string, any>;
  challenge?: Record<string, any>;
  tab: string;
  session: string;
  ids_reset: boolean;
  /** With `json: true`: the result as a structure. */
  result?: Record<string, any>;
}

// ── Recipes (replays) ─────────────────────────────────────────────────────

/** How a repaired version is handled: "auto" promotes it once its run passed, "review" keeps it a draft until promoteRecipeVersion, "off" keeps it a draft too. */
export type RepairMode = "auto" | "review" | "off";

/** A recipe: a versioned JSON program recorded from a task run or uploaded. */
export interface Recipe {
  id: string;
  name: string;
  /** "draft" (recorded, not created yet) or "active". */
  status: "draft" | "active" | string;
  /** The version runRecipe uses; null for a draft. */
  currentVersion: number | null;
  repairMode: RepairMode | string;
  /**
   * Credits one successful run costs: the same as the job run as an agent
   * task (the recorded task's charge, or the hosted-tier task price for an
   * uploaded recipe). Fixed; failed runs cost nothing.
   */
  priceCredits: number;
  /** The task run it was recorded from. */
  sourceJobId?: string;
  createdAt?: string;
  updatedAt?: string;
  /** The body of the current version (getRecipe, createRecipe). */
  recipe?: Record<string, unknown>;
  raw: Record<string, unknown>;
}

export interface RecipeVersion {
  version: number;
  /** "draft", "active" or "retired". */
  status: string;
  /** When the version passed a run end to end; only verified versions can be promoted. */
  verifiedAt: string | null;
  promotedAt: string | null;
  createdAt?: string;
  createdFromJob?: string;
  createdFromRun?: string;
  recipe?: Record<string, unknown>;
  raw: Record<string, unknown>;
}

/** Typed failures of a run. */
export type RecipeRunErrorCode =
  | "blocked" | "needs_login" | "site_changed" | "invalid_output" | "params_invalid" | "timeout" | "failed" | "cancelled";

export interface RecipeRun {
  id: string;
  /** The agents job behind the run (same id); cancelJob works on it. */
  jobId: string;
  recipeId: string | null;
  version: number;
  /** "queued", "running", "ok", "failed" or "cancelled". */
  status: "queued" | "running" | "ok" | "failed" | "cancelled" | string;
  params: Record<string, unknown> | null;
  /** The output, checked against the recipe's output schema. */
  output: unknown;
  errorCode: RecipeRunErrorCode | string | null;
  errorMessage: string | null;
  /** The per step trace the replay worker reported. */
  layers: unknown;
  /** Step id to the layer it ran on (1 in-page network, 2 DOM, 3 repair), when the trace says. */
  layerUsed: Record<string, number> | null;
  repaired: boolean;
  repairedSteps: string[];
  /** The version a repair stored, null when none. */
  newVersion: number | null;
  durationMs: number | null;
  /** The recipe's price when the run was queued. */
  priceCredits: number;
  /** What the run charged: priceCredits when it succeeded, 0 when it failed or was cancelled. */
  credits: number;
  /** The same charge in US dollars, 3 decimals (exact). Unset when the API does not send it. */
  creditsUsd?: string;
  createdAt?: string;
  finishedAt: string | null;
  raw: Record<string, unknown>;
}

export interface CreateRecipeOptions {
  /** A task run made with recordRecipe: true. */
  fromJobId?: string;
  /** A recipe JSON to upload (services/replay/recipe.schema.json). */
  recipe?: Record<string, unknown>;
  /** Lowercase letters, digits and dashes. */
  name?: string;
  /** JSON Schema of the run params; replaces the recorded one. */
  params?: Record<string, unknown>;
  /** JSON Schema of the output; replaces the recorded one. */
  output?: Record<string, unknown>;
  repairMode?: RepairMode;
}

export interface RunRecipeOptions {
  /** Checked against the recipe's params schema (400 PARAMS_INVALID). */
  params?: Record<string, unknown>;
  /** Seconds (up to 60) to wait for the run to finish before answering. */
  wait?: number;
  /** An https URL that gets recipe.run.completed or recipe.failed for this run. */
  webhookUrl?: string;
  /** Where the browser leaves from; the recipe's exit when omitted. "none": Browsa's own address only. */
  proxy?: { network?: "auto" | "datacenter" | "residential" | "none" | "default"; country?: string };
  /** Run on a saved profile of this workspace. */
  profileId?: string;
  /** Let steps marked mutation (add to cart, submit) run. Off by default. */
  allowMutations?: boolean;
  /**
   * Workspace secrets (names or ids) the recipe's `{{secret:NAME}}` steps
   * may type. A recipe never attaches a secret itself: a step whose secret
   * is not listed is 400 SECRET_NOT_ATTACHED.
   */
  secretIds?: string[];
}

function snakeToRecipe(b: Record<string, any>): Recipe {
  return {
    id: b.id || "",
    name: b.name || "",
    status: b.status || "",
    currentVersion: typeof b.current_version === "number" ? b.current_version : null,
    repairMode: b.repair_mode || "",
    priceCredits: num(b.price_credits),
    sourceJobId: typeof b.source_job_id === "string" ? b.source_job_id : undefined,
    createdAt: b.created_at,
    updatedAt: b.updated_at,
    recipe: b.recipe && typeof b.recipe === "object" ? b.recipe : undefined,
    raw: b,
  };
}

function snakeToRecipeVersion(b: Record<string, any>): RecipeVersion {
  return {
    version: Number(b.version || 0),
    status: b.status || "",
    verifiedAt: b.verified_at ?? null,
    promotedAt: b.promoted_at ?? null,
    createdAt: b.created_at,
    createdFromJob: b.created_from_job,
    createdFromRun: b.created_from_run,
    recipe: b.recipe && typeof b.recipe === "object" ? b.recipe : undefined,
    raw: b,
  };
}

function snakeToRecipeRun(b: Record<string, any>): RecipeRun {
  return {
    id: b.id || "",
    jobId: b.job_id || b.id || "",
    recipeId: typeof b.recipe_id === "string" ? b.recipe_id : null,
    version: Number(b.version || 0),
    status: b.status || "",
    params: b.params && typeof b.params === "object" ? b.params : null,
    output: b.output ?? null,
    errorCode: b.error_code ?? null,
    errorMessage: b.error_message ?? null,
    layers: b.layers ?? null,
    layerUsed: b.layer_used && typeof b.layer_used === "object" ? b.layer_used : null,
    repaired: !!b.repaired,
    repairedSteps: Array.isArray(b.repaired_steps) ? b.repaired_steps : [],
    newVersion: typeof b.new_version === "number" ? b.new_version : null,
    durationMs: typeof b.duration_ms === "number" ? b.duration_ms : null,
    priceCredits: num(b.price_credits),
    credits: num(b.credits),
    creditsUsd: typeof b.credits_usd === "string" ? b.credits_usd : undefined,
    createdAt: b.created_at,
    finishedAt: b.finished_at ?? null,
    raw: b,
  };
}

// ── Robots ────────────────────────────────────────────────────────────────

/**
 * Robot settings. Each part is optional; a missing or null part is Auto.
 * Replays use no model: `model` records the robot (and re-records it when
 * the site changed). Language and timezone follow the exit.
 */
export interface RobotSettings {
  /** A hosted tier ("browsa", "browsa-fast", "browsa-smart"), or a model of a saved key (llmKeyId). */
  model?: { llm: string; llmKeyId?: string } | null;
  /**
   * Browsa's proxy network ("datacenter" 5 credits/GB, "residential" 50
   * credits/GB, optional country), or a saved proxy of yours (proxyId, free).
   */
  proxy?: { network?: "datacenter" | "residential"; country?: string; proxyId?: string } | null;
  /** Phantom's operating system and a desktop screen size such as "1920x1080". */
  browser?: { os?: "mac" | "windows" | "linux"; screen?: string } | null;
  /**
   * Workspace secrets every row may type: names (or ids), at most 20. Each
   * row passes them to its recipe run as secretIds. `[]` (or null) is none.
   */
  secrets?: string[] | null;
}

/** Something that may stop a robot's rows from typing a secret (GET /v1/robots). */
export interface RobotSettingsWarning {
  /** SECRET_NOT_FOUND, SECRET_ORIGIN_MISMATCH, SECRET_NO_ORIGINS or SECRETS_UNAVAILABLE. */
  code: string;
  secret?: string;
  message: string;
}

/** When a robot runs on its own. `at` ("09:00"), `weekday` (0 Sunday) and `tz` apply to daily and weekly intervals. */
export interface RobotSchedule {
  intervalSeconds: number;
  at?: string;
  weekday?: number;
  tz?: string;
}

/** Where results go after a run. Webhooks are signed with X-Agents-Signature. */
export type RobotDestination =
  | { type: "webhook"; url: string; secretRef?: string }
  | { type: "email"; to: string };

/** Watch one output field on every row. `lt`, `gt` and `eq` take a value. */
export interface RobotMonitor {
  field: string;
  op: "changed" | "lt" | "gt" | "eq" | "in_stock_changed";
  value?: unknown;
}

export interface RobotHealth {
  /** Share of rows that passed over the last 20 runs, 0 to 1; null before any run. */
  passRate: number | null;
  rowsCounted: number;
  lastFailure: string | null;
  lastFailureAt: string | null;
  recipeVersion: number | null;
  versions: number;
  repairs: number;
  /** Credits one successful row costs (the recipe's price). Failed rows are free. */
  priceCredits: number;
  nextRunAt: string | null;
  scheduleActive: boolean;
  site: string | null;
  raw: Record<string, unknown>;
}

/** "queued", "running", "completed", "partial", "failed" or "skipped" (a scheduled run while the robot waits for a sign-in; free). */
export type RobotRunStatus = "queued" | "running" | "completed" | "partial" | "failed" | "skipped";

export const ROBOT_RUN_TERMINAL: string[] = ["completed", "partial", "failed", "skipped"];

export interface RobotRunRow {
  row: number;
  input: Record<string, unknown> | null;
  /** "ok", "failed" or a pending state. */
  status: string;
  output: unknown;
  errorCode: string | null;
  errorMessage: string | null;
  credits: number;
  /** The row's charge in US dollars, 3 decimals (exact). Unset when the API does not send it. */
  creditsUsd?: string;
  recipeRunId: string | null;
  durationMs: number | null;
  alerts: RobotAlert[];
  changedFields: string[];
}

export interface RobotRun {
  id: string;
  robotId: string;
  /** "manual", "schedule" or "api". */
  trigger: string;
  status: RobotRunStatus | string;
  rowsTotal: number;
  rowsOk: number;
  rowsFailed: number;
  rowsPending: number;
  /** What the run charged: the recipe's price per successful row. */
  credits: number;
  /** The same charge in US dollars, 3 decimals (exact). Unset when the API does not send it. */
  creditsUsd?: string;
  site: string | null;
  stopReason: string | null;
  createdAt?: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** Rows with output (robotRuns.get only). */
  rows?: RobotRunRow[];
  raw: Record<string, unknown>;
}

export interface RobotAlert {
  id: string;
  robotId: string;
  robotRunId: string;
  row: number;
  field: string;
  rule: string;
  old: unknown;
  new: unknown;
  createdAt?: string;
  raw: Record<string, unknown>;
}

export interface Robot {
  id: string;
  name: string;
  description: string;
  recipeId: string | null;
  /** "active" or "paused". */
  status: "active" | "paused" | string;
  pausedReason: string | null;
  /** "sign_in" while the site has signed the robot's saved profile out (see robots.signIn()), else null. */
  waitingFor: "sign_in" | string | null;
  /** When the wait for a sign-in started, else null. */
  waitingSince: string | null;
  profileId: string | null;
  inputs: Record<string, unknown>[];
  destinations: RobotDestination[];
  monitors: RobotMonitor[];
  schedule: (RobotSchedule & { id: string; enabled: boolean; nextRunAt: string | null }) | null;
  /** model, proxy and browser (each null when Auto) and secrets (names or ids, [] when none). */
  settings: RobotSettings & { secrets: string[] };
  /** What may stop a row from typing one of settings.secrets. [] when nothing. */
  settingsWarnings: RobotSettingsWarning[];
  sourceJobId: string | null;
  health: RobotHealth | null;
  alertsUnread: number;
  lastRun: RobotRun | null;
  createdAt?: string;
  updatedAt?: string;
  raw: Record<string, unknown>;
}

/** What robots.resume() returns: the robot, plus the run of the rows a sign-in had stopped (null when none was started). */
export interface RobotResumed extends Robot {
  run: RobotRun | null;
}

export interface CreateRobotOptions {
  name: string;
  /** A finished task run made with recordRecipe: true. */
  fromJobId?: string;
  /** Or an existing recipe. */
  recipeId?: string;
  description?: string;
  /** One object per row, up to 500. One run covers every row. */
  inputs?: Record<string, unknown>[];
  schedule?: RobotSchedule;
  destinations?: RobotDestination[];
  monitors?: RobotMonitor[];
  /**
   * Run on a saved profile of this workspace. A robot run needs the profile
   * closed: with a browser open on it, or another automated job using it,
   * the row fails with `profile_in_use` and is not charged.
   */
  profileId?: string;
  settings?: RobotSettings;
}

/** Fields left out stay as they are; null clears schedule, profileId and settings (Auto). */
export interface UpdateRobotOptions {
  name?: string;
  description?: string;
  inputs?: Record<string, unknown>[];
  schedule?: RobotSchedule | null;
  destinations?: RobotDestination[];
  monitors?: RobotMonitor[];
  /** A saved profile of this workspace (it must be closed when a run starts, else the row fails with `profile_in_use`); null clears it. */
  profileId?: string | null;
  /**
   * Changes only the parts you pass: `{ proxy: { network: "residential" } }`
   * keeps the robot's model, browser and secrets. The API replaces the
   * whole settings object, so update() reads the robot first and sends its
   * current settings with your parts over them (one extra GET). A part set
   * to null goes back to Auto; `secrets: []` removes every secret. `null`
   * for the whole object resets every part to Auto and removes the secrets.
   */
  settings?: RobotSettings | null;
  /** Re-record from a new task run. */
  fromJobId?: string;
  /** Switch to another recipe (for example back to the previous one). */
  recipeId?: string;
}

type RequestFn = <T = unknown>(
  method: string,
  path: string,
  opts?: { body?: unknown; query?: Record<string, unknown>; timeoutMs?: number },
) => Promise<T>;

const strOrNull = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

function robotSettingsToWire(s: RobotSettings | null | undefined): Record<string, unknown> | null | undefined {
  if (s === undefined) return undefined;
  if (s === null) return null;
  // A part given as null is sent as null (Auto); a part left out is not sent.
  const out: Record<string, unknown> = {};
  if (s.model !== undefined) out.model = s.model ? { llm: s.model.llm, llm_key_id: s.model.llmKeyId } : null;
  if (s.proxy !== undefined) {
    out.proxy = s.proxy ? { network: s.proxy.network, country: s.proxy.country, proxy_id: s.proxy.proxyId } : null;
  }
  if (s.browser !== undefined) out.browser = s.browser ? { os: s.browser.os, screen: s.browser.screen } : null;
  if (s.secrets !== undefined) out.secrets = s.secrets ? [...s.secrets] : [];
  return out;
}

function robotSettingsFromWire(b: any): RobotSettings & { secrets: string[] } {
  const out: RobotSettings & { secrets: string[] } = { model: null, proxy: null, browser: null, secrets: [] };
  if (!b || typeof b !== "object") return out;
  if (Array.isArray(b.secrets)) out.secrets = b.secrets.filter((x: unknown) => typeof x === "string");
  if (b.model) out.model = { llm: b.model.llm || "", ...(b.model.llm_key_id ? { llmKeyId: b.model.llm_key_id } : {}) };
  if (b.proxy) {
    out.proxy = {
      ...(b.proxy.network ? { network: b.proxy.network } : {}),
      ...(b.proxy.country ? { country: b.proxy.country } : {}),
      ...(b.proxy.proxy_id ? { proxyId: b.proxy.proxy_id } : {}),
    };
  }
  if (b.browser) {
    out.browser = { ...(b.browser.os ? { os: b.browser.os } : {}), ...(b.browser.screen ? { screen: b.browser.screen } : {}) };
  }
  return out;
}

function scheduleToWire(s: RobotSchedule | null | undefined): Record<string, unknown> | null | undefined {
  if (s === undefined || s === null) return s;
  return { interval_seconds: s.intervalSeconds, at: s.at, weekday: s.weekday, tz: s.tz };
}

function destinationsToWire(d: RobotDestination[] | undefined): unknown {
  if (d === undefined) return undefined;
  return d.map((x: any) => (x.type === "webhook" ? { type: "webhook", url: x.url, secret_ref: x.secretRef } : x));
}

function snakeToRobotAlert(b: Record<string, any>): RobotAlert {
  return {
    id: b.id || "",
    robotId: b.robot_id || "",
    robotRunId: b.robot_run_id || "",
    row: num(b.row),
    field: b.field || "",
    rule: b.rule || "",
    old: b.old ?? null,
    new: b.new ?? null,
    createdAt: b.created_at,
    raw: b,
  };
}

function snakeToRobotRun(b: Record<string, any>): RobotRun {
  const run: RobotRun = {
    id: b.id || "",
    robotId: b.robot_id || "",
    trigger: b.trigger || "",
    status: b.status || "",
    rowsTotal: num(b.rows_total),
    rowsOk: num(b.rows_ok),
    rowsFailed: num(b.rows_failed),
    rowsPending: num(b.rows_pending),
    credits: num(b.credits),
    creditsUsd: typeof b.credits_usd === "string" ? b.credits_usd : undefined,
    site: strOrNull(b.site),
    stopReason: strOrNull(b.stop_reason),
    createdAt: b.created_at,
    startedAt: b.started_at ?? null,
    finishedAt: b.finished_at ?? null,
    raw: b,
  };
  if (Array.isArray(b.rows)) {
    run.rows = b.rows.map((r: Record<string, any>) => ({
      row: num(r.row),
      input: r.input && typeof r.input === "object" ? r.input : null,
      status: r.status || "",
      output: r.output ?? null,
      errorCode: r.error_code ?? null,
      errorMessage: r.error_message ?? null,
      credits: num(r.credits),
      creditsUsd: typeof r.credits_usd === "string" ? r.credits_usd : undefined,
      recipeRunId: strOrNull(r.recipe_run_id),
      durationMs: typeof r.duration_ms === "number" ? r.duration_ms : null,
      alerts: Array.isArray(r.alerts) ? r.alerts.map(snakeToRobotAlert) : [],
      changedFields: Array.isArray(r.changed_fields) ? r.changed_fields : [],
    }));
  }
  return run;
}

function snakeToRobot(b: Record<string, any>): Robot {
  const h = b.health && typeof b.health === "object" ? b.health : null;
  const s = b.schedule && typeof b.schedule === "object" ? b.schedule : null;
  return {
    id: b.id || "",
    name: b.name || "",
    description: b.description || "",
    recipeId: strOrNull(b.recipe_id),
    status: b.status || "",
    pausedReason: strOrNull(b.paused_reason),
    waitingFor: strOrNull(b.waiting_for),
    waitingSince: strOrNull(b.waiting_since),
    profileId: strOrNull(b.profile_id),
    inputs: Array.isArray(b.inputs) ? b.inputs : [],
    destinations: Array.isArray(b.destinations)
      ? b.destinations.map((d: any) => (d && d.secret_ref ? { ...d, secretRef: d.secret_ref } : d))
      : [],
    monitors: Array.isArray(b.monitors) ? b.monitors : [],
    schedule: s
      ? {
          id: s.id || "",
          intervalSeconds: num(s.interval_seconds),
          enabled: !!s.enabled,
          nextRunAt: s.next_run_at ?? null,
          ...(s.at ? { at: s.at } : {}),
          ...(typeof s.weekday === "number" ? { weekday: s.weekday } : {}),
          ...(s.tz ? { tz: s.tz } : {}),
        }
      : null,
    settings: robotSettingsFromWire(b.settings),
    settingsWarnings: Array.isArray(b.settings_warnings)
      ? b.settings_warnings.filter((w: any) => w && typeof w === "object").map((w: any) => ({
          code: String(w.code || ""),
          ...(typeof w.secret === "string" ? { secret: w.secret } : {}),
          message: String(w.message || ""),
        }))
      : [],
    sourceJobId: strOrNull(b.source_job_id),
    health: h
      ? {
          passRate: typeof h.pass_rate === "number" ? h.pass_rate : null,
          rowsCounted: num(h.rows_counted),
          lastFailure: strOrNull(h.last_failure),
          lastFailureAt: h.last_failure_at ?? null,
          recipeVersion: typeof h.recipe_version === "number" ? h.recipe_version : null,
          versions: num(h.versions),
          repairs: num(h.repairs),
          priceCredits: num(h.price_credits),
          nextRunAt: h.next_run_at ?? null,
          scheduleActive: !!h.schedule_active,
          site: strOrNull(h.site),
          raw: h,
        }
      : null,
    alertsUnread: num(b.alerts_unread),
    lastRun: b.last_run && typeof b.last_run === "object" ? snakeToRobotRun(b.last_run) : null,
    createdAt: b.created_at,
    updatedAt: b.updated_at,
    raw: b,
  };
}

/** client.robots: saved browser jobs over recipes. A row costs the recipe's priceCredits; failed rows are free. */
export class Robots {
  constructor(private readonly req: RequestFn) {}

  private path(id: string, rest = ""): string {
    return `/v1/robots/${encodeURIComponent(id)}${rest}`;
  }

  /** POST /v1/robots from a recorded task run (fromJobId) or a recipe (recipeId). */
  async create(opts: CreateRobotOptions): Promise<Robot> {
    const body = {
      name: opts.name,
      from_job_id: opts.fromJobId,
      recipe_id: opts.recipeId,
      description: opts.description,
      inputs: opts.inputs,
      schedule: scheduleToWire(opts.schedule),
      destinations: destinationsToWire(opts.destinations),
      monitors: opts.monitors,
      profile_id: opts.profileId,
      settings: robotSettingsToWire(opts.settings),
    };
    return snakeToRobot(await this.req<Record<string, any>>("POST", "/v1/robots", { body }));
  }

  /** GET /v1/robots, newest first. */
  async list(opts: { limit?: number } = {}): Promise<Robot[]> {
    const r = await this.req<{ robots?: any[] }>("GET", "/v1/robots", { query: { limit: opts.limit } });
    return (r.robots ?? []).map(snakeToRobot);
  }

  /** GET /v1/robots/:id with health and the last run. */
  async get(id: string): Promise<Robot> {
    return snakeToRobot(await this.req<Record<string, any>>("GET", this.path(id)));
  }

  /**
   * PATCH /v1/robots/:id. Only the fields you pass change, and only the
   * settings parts you pass change (see UpdateRobotOptions.settings).
   */
  async update(id: string, opts: UpdateRobotOptions): Promise<Robot> {
    const body: Record<string, unknown> = {};
    const set = (k: string, v: unknown) => { if (v !== undefined) body[k] = v; };
    set("name", opts.name);
    set("description", opts.description);
    set("inputs", opts.inputs);
    set("schedule", scheduleToWire(opts.schedule));
    set("destinations", destinationsToWire(opts.destinations));
    set("monitors", opts.monitors);
    set("profile_id", opts.profileId);
    const settings = robotSettingsToWire(opts.settings);
    set("settings", settings ? await this.mergedSettings(id, settings) : settings);
    set("from_job_id", opts.fromJobId);
    set("recipe_id", opts.recipeId);
    return snakeToRobot(await this.req<Record<string, any>>("PATCH", this.path(id), { body }));
  }

  /**
   * The robot's current settings (as the API returns them) with `parts`
   * over them, key by key. PATCH /v1/robots/:id replaces settings whole, so
   * sending only the given parts would drop the others (secrets among them).
   */
  private async mergedSettings(id: string, parts: Record<string, unknown>): Promise<Record<string, unknown>> {
    const current = await this.req<Record<string, any>>("GET", this.path(id));
    const cur = current && typeof current.settings === "object" && current.settings ? current.settings : {};
    return { ...cur, ...parts };
  }

  /** DELETE /v1/robots/:id. Past runs stay billed history. */
  async delete(id: string): Promise<void> {
    await this.req("DELETE", this.path(id));
  }

  /** POST /v1/robots/:id/run. `inputs` replaces the saved rows for this run only. Returns the queued run. */
  async run(id: string, opts: { inputs?: Record<string, unknown>[] } = {}): Promise<RobotRun> {
    const body = opts.inputs ? { inputs: opts.inputs } : {};
    return snakeToRobotRun(await this.req<Record<string, any>>("POST", this.path(id, "/run"), { body }));
  }

  async pause(id: string): Promise<Robot> {
    return snakeToRobot(await this.req<Record<string, any>>("POST", this.path(id, "/pause")));
  }

  /**
   * POST /v1/robots/:id/resume. A robot waiting for a sign-in (`waitingFor: "sign_in"`)
   * also runs again the rows the sign-out stopped, at the normal price: that run is in `run`.
   * Any other robot is only resumed (`run: null`).
   */
  async resume(id: string): Promise<RobotResumed> {
    const b = await this.req<Record<string, any>>("POST", this.path(id, "/resume"));
    return { ...snakeToRobot(b), run: b.run && typeof b.run === "object" ? snakeToRobotRun(b.run) : null };
  }

  /**
   * POST /v1/robots/:id/sign-in: open the robot's saved profile so a person can sign in again.
   * Same rules and charge as opening a session on the profile; a browser already open is
   * answered as it is. `live_url` in the answer is a single-use live link; sign in there,
   * then call resume(). ProfileError ROBOT_NO_PROFILE (409) when the robot has no saved profile.
   */
  async signIn(id: string, opts: { initialUrl?: string } = {}): Promise<Record<string, any>> {
    const body = opts.initialUrl ? { initial_url: opts.initialUrl } : {};
    return this.req<Record<string, any>>("POST", this.path(id, "/sign-in"), { body });
  }

  /** GET /v1/robots/:id/runs, newest first (no rows; robotRuns.get has them). */
  async runs(id: string, opts: { limit?: number } = {}): Promise<RobotRun[]> {
    const r = await this.req<{ runs?: any[] }>("GET", this.path(id, "/runs"), { query: { limit: opts.limit } });
    return (r.runs ?? []).map(snakeToRobotRun);
  }

  /** GET /v1/robots/:id/alerts: what the monitors caught, newest first. */
  async alerts(id: string, opts: { limit?: number } = {}): Promise<RobotAlert[]> {
    const r = await this.req<{ alerts?: any[] }>("GET", this.path(id, "/alerts"), { query: { limit: opts.limit } });
    return (r.alerts ?? []).map(snakeToRobotAlert);
  }

  /** POST /v1/robots/:id/alerts/read: alertsUnread goes to 0. */
  async markAlertsRead(id: string): Promise<void> {
    await this.req("POST", this.path(id, "/alerts/read"));
  }
}

/** client.robotRuns: one run of a robot, with a row per input. */
export class RobotRuns {
  constructor(private readonly req: RequestFn) {}

  /** GET /v1/robot-runs/:id with rows. */
  async get(id: string): Promise<RobotRun> {
    return snakeToRobotRun(await this.req<Record<string, any>>("GET", `/v1/robot-runs/${encodeURIComponent(id)}`));
  }

  /** Polls get() until the run is completed, partial or failed. */
  async wait(id: string, opts: { timeoutMs?: number; pollMs?: number } = {}): Promise<RobotRun> {
    const deadline = Date.now() + (opts.timeoutMs ?? 600_000);
    const poll = opts.pollMs ?? 3_000;
    for (;;) {
      const run = await this.get(id);
      if (ROBOT_RUN_TERMINAL.includes(run.status)) return run;
      if (Date.now() + poll > deadline) {
        throw new TimeoutError(`robot run ${id} still ${run.status} after ${opts.timeoutMs ?? 600_000}ms`);
      }
      await new Promise((r) => setTimeout(r, poll));
    }
  }

  /**
   * GET /v1/robot-runs/:id/export. CSV (default) comes back as text, one
   * line per row; JSON as an object with `rows`. `items` caps list items per
   * CSV cell (default 5, up to 50).
   */
  async export(id: string, opts: { format: "json"; items?: number }): Promise<Record<string, any>>;
  async export(id: string, opts?: { format?: "csv"; items?: number }): Promise<string>;
  async export(id: string, opts: { format?: "csv" | "json"; items?: number } = {}): Promise<string | Record<string, any>> {
    const format = opts.format ?? "csv";
    const r = await this.req<unknown>("GET", `/v1/robot-runs/${encodeURIComponent(id)}/export`, {
      query: { format, items: opts.items },
    });
    if (format === "json" && typeof r === "string") return JSON.parse(r);
    return r as string | Record<string, any>;
  }
}

// ── Secrets ───────────────────────────────────────────────────────────────

export type SecretType = "login" | "totp" | "value";

/** A robot or schedule that names a secret (`Secret.usedBy`). */
export interface SecretUser {
  kind: "robot" | "schedule" | string;
  id: string;
  name: string;
}

/**
 * A workspace secret. Values are write-only: nothing returns a value, a seed
 * or anything derived from one except `usernameMasked`.
 */
export interface Secret {
  id: string;
  /** `[A-Z0-9_]`, unique in the workspace. Fixed after create. */
  name: string;
  type: SecretType | string;
  /** Shown to the model: what the secret is for, never the value. */
  description: string;
  /** Where it may be typed, e.g. ["https://*.github.com"]; ["*"] with anyOrigin. */
  origins: string[];
  /** Logins only, e.g. "al…@example.com". */
  usernameMasked?: string;
  hasValue: boolean;
  hasTotp: boolean;
  /** Present when the secret has a one-time-code seed. */
  totp?: { digits: number; algorithm: string; period: number };
  /** References act({ secret }) takes: "NAME:username", "NAME:password", "TOTP:NAME". */
  placeholders: string[];
  /** Typed on any https site (origins ["*"]). Not recommended. */
  anyOrigin: boolean;
  /** Saved before origins were required: typed nowhere until origins are set. */
  needsOrigins: boolean;
  warning?: string;
  /** The HPKE keypair the last sealed write used, null for a plain write. */
  keypairId: string | null;
  createdBy?: { type: "key" | "user" | string; id: string };
  /** list() and get() only: the robots and schedules that name it. */
  usedBy: SecretUser[];
  lastUsedAt: string | null;
  createdAt?: string;
  updatedAt?: string;
  raw: Record<string, unknown>;
}

/** Fields of a secret's value, plain or sealed (see Secrets.keypair). */
export interface SecretValueFields {
  /** Logins. */
  username?: string;
  password?: string;
  /** `value` secrets (one line, 3 to 4096 characters), or a `totp` secret's seed. */
  value?: string;
  /** A base32 seed or an otpauth://totp/ URI. On update, "" removes a login's seed. */
  totpSecret?: string;
  /** 6 to 8, default 6. */
  digits?: number;
  /** "SHA1" (default), "SHA256" or "SHA512". */
  algorithm?: "SHA1" | "SHA256" | "SHA512" | string;
  /** 15 to 120 seconds, default 30. */
  period?: number;
  /** The code your authenticator shows now; checked before anything is saved. */
  totpCode?: string;
  /** Sealed forms (base64 HPKE, RFC 9180 base mode), with keypairId. Send a field plain or sealed, not both. */
  sealedUsername?: string;
  sealedPassword?: string;
  sealedValue?: string;
  sealedTotpSecret?: string;
  keypairId?: string;
}

export interface CreateSecretOptions extends SecretValueFields {
  /** `[A-Z0-9_]{1,64}`; lower case is upper-cased. */
  name: string;
  type: SecretType;
  /**
   * Where it may be typed: "example.com" (it and its subdomains),
   * "app.example.com" or "https://app.example.com" (that host only),
   * "*.example.com". ["*"] (any https site) only with allowAnyOrigin.
   */
  origins: string[];
  description?: string;
  allowAnyOrigin?: boolean;
}

export interface UpdateSecretOptions extends SecretValueFields {
  description?: string;
  origins?: string[];
  allowAnyOrigin?: boolean;
}

/** What importEnv returns. */
export interface SecretImportResult {
  secrets: Secret[];
  created: number;
  updated: number;
  /** Names left alone (onConflict "skip"). */
  skipped: string[];
  raw: Record<string, unknown>;
}

/** One use of a secret (Secrets.usage). */
export interface SecretUse {
  jobId: string | null;
  origin: string;
  /** "typed", "totp" (a one-time code was typed) or "blocked" (wrong origin, nothing typed). */
  action: "typed" | "totp" | "blocked" | string;
  /** "task" (the agent), "replay" (a recipe run) or "session" (act). */
  source: string;
  at: string;
  robotId?: string;
  robotName?: string;
}

export interface SecretUsagePage {
  usage: SecretUse[];
  /** Pass back as `cursor` for older rows; null on the last page. */
  nextCursor: string | null;
  limit: number;
  raw: Record<string, unknown>;
}

/** The server's HPKE public key for sealing values on your side. */
export interface SecretKeypair {
  id: string;
  /** base64, 32 bytes (X25519). */
  publicKey: string;
  /** kem, kdf, aead names and ids, mode "base". */
  suite: Record<string, unknown>;
  /** info = infoPrefix + the field name ("value", "username", "password", "totp_secret", "env"). */
  infoPrefix: string;
  format?: string;
  createdAt?: string;
  useUntil?: string;
  raw: Record<string, unknown>;
}

/**
 * A login a run created and saved as a workspace secret (`job.savedSecrets`).
 * Never carries a value.
 */
export interface SavedSecret {
  name: string;
  id?: string;
  type?: "login" | "value" | string;
  origins: string[];
  /** Logins only. */
  usernameMasked?: string;
  /** True when an existing secret was updated rather than created. */
  existing: boolean;
}

/** Why a run did not save the login it created (`job.secretsNotSaved`). */
export interface SecretsNotSaved {
  /**
   * KEY_SCOPE_REQUIRED (the API key lacks secrets:write), SECRET_ROLE_REQUIRED,
   * OUTPUT_SECRETS_OFF, SECRETS_UNAVAILABLE, SECRET_LIMIT, NO_USERNAME or SAVE_FAILED.
   */
  code: string;
  message: string;
}

const secretPath = (idOrName: string, rest = "") => `/v1/secrets/${encodeURIComponent(idOrName)}${rest}`;

function snakeToSecret(b: Record<string, any>): Secret {
  const t = b.totp && typeof b.totp === "object" ? b.totp : null;
  const cb = b.created_by && typeof b.created_by === "object" ? b.created_by : null;
  return {
    id: b.id || "",
    name: b.name || "",
    type: b.type || "",
    description: b.description || "",
    origins: Array.isArray(b.origins) ? b.origins : [],
    ...(typeof b.username_masked === "string" && b.username_masked ? { usernameMasked: b.username_masked } : {}),
    hasValue: b.has_value === true,
    hasTotp: b.has_totp === true,
    ...(t ? { totp: { digits: num(t.digits), algorithm: String(t.algorithm || ""), period: num(t.period) } } : {}),
    placeholders: Array.isArray(b.placeholders) ? b.placeholders : [],
    anyOrigin: b.any_origin === true,
    needsOrigins: b.needs_origins === true,
    ...(typeof b.warning === "string" && b.warning ? { warning: b.warning } : {}),
    keypairId: strOrNull(b.keypair_id),
    ...(cb ? { createdBy: { type: String(cb.type || ""), id: String(cb.id || "") } } : {}),
    usedBy: Array.isArray(b.used_by)
      ? b.used_by.filter((u: any) => u && typeof u === "object")
          .map((u: any) => ({ kind: String(u.kind || ""), id: String(u.id || ""), name: String(u.name || "") }))
      : [],
    lastUsedAt: strOrNull(b.last_used_at),
    createdAt: b.created_at,
    updatedAt: b.updated_at,
    raw: b,
  };
}

function secretFieldsToWire(o: SecretValueFields & { description?: string; origins?: string[]; allowAnyOrigin?: boolean }): Record<string, unknown> {
  const map: Record<string, string> = {
    description: "description", origins: "origins", allowAnyOrigin: "allow_any_origin",
    username: "username", password: "password", value: "value", totpSecret: "totp_secret",
    digits: "digits", algorithm: "algorithm", period: "period", totpCode: "totp_code",
    sealedUsername: "sealed_username", sealedPassword: "sealed_password", sealedValue: "sealed_value",
    sealedTotpSecret: "sealed_totp_secret", keypairId: "keypair_id",
  };
  const out: Record<string, unknown> = {};
  for (const [src, dst] of Object.entries(map)) {
    const v = (o as any)[src];
    if (v !== undefined && v !== null) out[dst] = v;
  }
  return out;
}

function savedSecretsFromResult(result: Record<string, any>): SavedSecret[] {
  if (!Array.isArray(result.saved_secrets)) return [];
  return result.saved_secrets
    .filter((s: any) => s && typeof s === "object")
    .map((s: any) => ({
      name: String(s.name || ""),
      ...(typeof s.id === "string" && s.id ? { id: s.id } : {}),
      ...(typeof s.type === "string" && s.type ? { type: s.type } : {}),
      origins: Array.isArray(s.origins) ? s.origins.filter((o: unknown) => typeof o === "string") : [],
      ...(typeof s.username_masked === "string" && s.username_masked ? { usernameMasked: s.username_masked } : {}),
      existing: s.existing === true,
    }));
}

function secretsNotSavedFromResult(result: Record<string, any>): SecretsNotSaved | undefined {
  const n = result.secrets_not_saved;
  if (!n || typeof n !== "object" || !n.code) return undefined;
  return { code: String(n.code), message: String(n.message || "") };
}

/**
 * client.secrets: the workspace vault for what an agent may type but must
 * never read: site logins (username, password, optional one-time-code
 * seed), one-time-code seeds and plain values such as API keys. Values are
 * write-only.
 *
 * Use a secret by attaching it, by name or id, in `secretIds` on
 * createTask / runTask / auto / createSchedule / runRecipe / sendMessage
 * (or a robot's `settings.secrets`), and refer to it in the task text:
 * `secrets.NAME`, `secrets.NAME.username`, `secrets.NAME.password`,
 * `secrets.NAME.totp` (the current one-time code). Attachment is explicit:
 * a reference to a secret that is not in secretIds is 400
 * SECRET_NOT_ATTACHED, an unknown name 400 SECRET_NOT_FOUND. The older
 * `{{secret:NAME}}` and `%NAME%` forms still work. A secret is typed only
 * on its origins.
 *
 * Values may be sent plain (over TLS). To seal them on your side, fetch
 * keypair() and send the `sealed*` fields with `keypairId` (RFC 9180 HPKE
 * base mode, any standard HPKE library; this SDK adds no crypto dependency).
 * Changing secrets needs a key with the `secrets:write` scope (403
 * KEY_SCOPE_REQUIRED otherwise).
 */
export class Secrets {
  constructor(private readonly req: RequestFn) {}

  /** GET /v1/secrets: every secret of the workspace, with usedBy. */
  async list(): Promise<Secret[]> {
    return (await this.listPage()).secrets;
  }

  /** GET /v1/secrets with the workspace's secret limit. */
  async listPage(): Promise<{ secrets: Secret[]; limit: number }> {
    const r = await this.req<{ secrets?: any[]; limit?: number }>("GET", "/v1/secrets");
    return { secrets: (r?.secrets ?? []).map(snakeToSecret), limit: num(r?.limit) };
  }

  /** GET /v1/secrets/:idOrName, with usedBy. */
  async get(idOrName: string): Promise<Secret> {
    return snakeToSecret(await this.req<Record<string, any>>("GET", secretPath(idOrName)));
  }

  /** POST /v1/secrets. */
  async create(opts: CreateSecretOptions): Promise<Secret> {
    const body = { name: opts.name, type: opts.type, ...secretFieldsToWire(opts) };
    return snakeToSecret(await this.req<Record<string, any>>("POST", "/v1/secrets", { body }));
  }

  /** PATCH /v1/secrets/:idOrName. Only the fields you pass change; name and type are fixed. */
  async update(idOrName: string, opts: UpdateSecretOptions): Promise<Secret> {
    return snakeToSecret(await this.req<Record<string, any>>("PATCH", secretPath(idOrName), { body: secretFieldsToWire(opts) }));
  }

  /**
   * DELETE /v1/secrets/:idOrName. A secret a robot or schedule uses is not
   * deleted: APIError with code SECRET_IN_USE (409) and `err.body.used_by`.
   * `force: true` deletes it anyway (robots keep the name and warn,
   * schedules fail their next run with SECRET_MISSING).
   */
  async delete(idOrName: string, opts: { force?: boolean } = {}): Promise<{ deleted: boolean; id: string; name: string }> {
    return this.req("DELETE", secretPath(idOrName), { query: opts.force ? { force: 1 } : undefined });
  }

  /**
   * POST /v1/secrets/import: every `NAME=value` line of a .env text becomes a
   * `value` secret typed only on `origins`. onConflict: "fail" (default:
   * nothing is written when one name exists), "skip" or "overwrite". One
   * transaction, at most 100 lines.
   */
  async importEnv(
    env: string,
    origins: string[],
    opts: { description?: string; onConflict?: "fail" | "skip" | "overwrite"; allowAnyOrigin?: boolean } = {},
  ): Promise<SecretImportResult> {
    const body: Record<string, unknown> = { env, origins };
    if (opts.description !== undefined) body.description = opts.description;
    if (opts.onConflict !== undefined) body.on_conflict = opts.onConflict;
    if (opts.allowAnyOrigin !== undefined) body.allow_any_origin = opts.allowAnyOrigin;
    const r = await this.req<Record<string, any>>("POST", "/v1/secrets/import", { body });
    return {
      secrets: (Array.isArray(r?.secrets) ? r.secrets : []).map(snakeToSecret),
      created: num(r?.created),
      updated: num(r?.updated),
      skipped: Array.isArray(r?.skipped) ? r.skipped : [],
      raw: r ?? {},
    };
  }

  /** GET /v1/secrets/:idOrName/usage, newest first. `limit` up to 500 (default 100). */
  async usage(idOrName: string, opts: { limit?: number; cursor?: string } = {}): Promise<SecretUsagePage> {
    const r = await this.req<Record<string, any>>("GET", secretPath(idOrName, "/usage"), {
      query: { limit: opts.limit, cursor: opts.cursor },
    });
    return {
      usage: (Array.isArray(r?.usage) ? r.usage : []).map((u: any) => ({
        jobId: strOrNull(u.job_id),
        origin: u.origin || "",
        action: u.action || "",
        source: u.source || "",
        at: u.at || "",
        ...(u.robot_id ? { robotId: u.robot_id } : {}),
        ...(u.robot_name ? { robotName: u.robot_name } : {}),
      })),
      nextCursor: strOrNull(r?.next_cursor),
      limit: num(r?.limit),
      raw: r ?? {},
    };
  }

  /** GET /v1/secrets/keypair: the server's current HPKE public key (rotated weekly). */
  async keypair(): Promise<SecretKeypair> {
    const r = (await this.req<Record<string, any>>("GET", "/v1/secrets/keypair")) ?? {};
    return {
      id: r.id || "",
      publicKey: r.public_key || "",
      suite: r.suite && typeof r.suite === "object" ? r.suite : {},
      infoPrefix: r.info_prefix || "",
      format: r.format,
      createdAt: r.created_at,
      useUntil: r.use_until,
      raw: r,
    };
  }
}

const KEYS_URL = "https://app.browsa.io/dashboard/keys";

export class Client {
  private apiKey: string;
  private baseUrl: string;
  private timeoutMs: number;
  private createTimeoutMs: number;
  private retries: number;
  private sleepImpl: (ms: number) => Promise<void>;
  private fetchImpl: typeof globalThis.fetch;
  /** View sessions seen by observe()/act(): agent id -> last tab and tab -> session. */
  private pageSessions = new Map<string, { last: string; tabs: Map<string, string> }>();
  /** Robots: saved browser jobs you run on demand, on a schedule or from the API. */
  readonly robots: Robots;
  /** One run of a robot: rows, wait, export. */
  readonly robotRuns: RobotRuns;
  /** Secrets: the workspace vault (list, get, create, update, delete, importEnv, usage, keypair). */
  readonly secrets: Secrets;

  constructor(opts: ClientOptions = {}) {
    const key = (opts.apiKey || (typeof process !== "undefined" && process.env ? process.env.BROWSA_API_KEY : "") || "").trim();
    if (!key) {
      throw new Error(`apiKey is required: pass apiKey or set BROWSA_API_KEY. Create a key at ${KEYS_URL}`);
    }
    if (!key.startsWith("agt_")) {
      throw new Error(`apiKey must start with 'agt_'. Create a key at ${KEYS_URL}`);
    }
    this.apiKey = key;
    const envBase = typeof process !== "undefined" && process.env ? process.env.BROWSA_BASE_URL : undefined;
    this.baseUrl = (opts.baseUrl || envBase || DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT;
    this.createTimeoutMs = opts.createTimeoutMs ?? this.timeoutMs;
    this.retries = Math.max(0, Math.min(MAX_RETRIES, opts.retries ?? MAX_RETRIES));
    this.sleepImpl = opts.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
    this.fetchImpl = opts.fetch || globalThis.fetch;
    if (!this.fetchImpl) {
      throw new Error("Global fetch is missing. Node 18+ required, or pass `fetch` in options.");
    }
    const req: RequestFn = (method, path, o) => this.request(method, path, o);
    this.robots = new Robots(req);
    this.robotRuns = new RobotRuns(req);
    this.secrets = new Secrets(req);
  }

  private async request<T = unknown>(
    method: string,
    path: string,
    opts: { body?: unknown; form?: FormData; query?: Record<string, unknown>; timeoutMs?: number; extraHeaders?: Record<string, string>; retries?: number; createHint?: string } = {},
  ): Promise<T> {
    let url = `${this.baseUrl}${path}`;
    if (opts.query) {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(opts.query)) {
        if (v !== undefined && v !== null) qs.set(k, String(v));
      }
      const s = qs.toString();
      if (s) url = `${url}?${s}`;
    }
    // GET and DELETE change nothing when repeated; a POST is repeated only when it
    // carries an Idempotency-Key, which makes the server answer the first call's result.
    const keyed = method === "POST" && !!opts.extraHeaders?.["Idempotency-Key"];
    const safe = method === "GET" || method === "DELETE";
    const max = safe || keyed ? Math.min(this.retries, opts.retries ?? MAX_RETRIES) : 0;
    const timeoutMs = opts.timeoutMs ?? (keyed ? this.createTimeoutMs : this.timeoutMs);

    for (let attempt = 0; ; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      let resp: Response | undefined;
      let failure: BrowsaError | undefined;
      let notSent = false;
      try {
        // Caller-provided headers (e.g. Idempotency-Key) merge in; auth
        // headers always win so a bug in the call site can't strip auth.
        const merged: Record<string, string> = {
          ...(opts.extraHeaders ?? {}),
          "X-API-Key": this.apiKey,
          Accept: "application/json",
          "User-Agent": USER_AGENT,
          ...(opts.body != null ? { "Content-Type": "application/json" } : {}),
        };
        resp = await this.fetchImpl(url, {
          method,
          signal: ctrl.signal,
          headers: merged,
          body: opts.form ?? (opts.body != null ? JSON.stringify(snakeCaseTopLevelKeys(opts.body)) : undefined),
        });
      } catch (e: any) {
        failure = e.name === "AbortError"
          ? new TimeoutError(`request timed out after ${timeoutMs}ms`, { code: "TIMEOUT" })
          : new BrowsaError(`network error: ${e.message ?? e}${e.cause?.message ? ` (${e.cause.message})` : ""}`, { code: "NETWORK_ERROR" });
        // certificate, name lookup and refused connection fail before any request is sent
        const cc = String(e.cause?.code ?? "");
        notSent = keyed && (/^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN)$/.test(cc) || /CERT|SELF_SIGNED|UNABLE_TO_(VERIFY|GET)/.test(cc));
      } finally {
        clearTimeout(timer);
      }

      let wait: number | null = null;
      if (resp) {
        const ctype = resp.headers.get("content-type") || "";
        const isJson = ctype.includes("application/json");
        const rawText = await resp.text();
        let parsed: any = null;
        if (isJson && rawText) {
          try { parsed = JSON.parse(rawText); } catch { parsed = { error: rawText }; }
        }
        if (resp.ok) return (parsed ?? rawText) as T;
        const ra = resp.headers.get("Retry-After");
        const after = retryAfterMs(ra);
        // a gateway answer (no API code) or a 429 is repeated; the API's own errors never
        const own = !!parsed && typeof parsed === "object" && typeof parsed.code === "string";
        const retryable = (resp.status === 429 && (safe || keyed)) ||
          (safe && [502, 503, 504].includes(resp.status) && !own) ||
          (keyed && resp.status === 409 && parsed?.code === "IDEMPOTENCY_CONFLICT");
        const tooLong = after !== null && after > MAX_RETRY_AFTER_MS;
        if (retryable && attempt < max && !tooLong) {
          // a conflict means the first try is still being carried out: give it time
          wait = after ?? (resp.status === 409 ? 2_000 * (attempt + 1) : backoffMs(attempt));
        } else {
          throwForStatus(resp.status, parsed || { error: rawText || resp.statusText }, ra ? Number(ra) : undefined);
        }
      } else if (notSent && failure) {
        throw failure;
      } else if (attempt < max) {
        wait = backoffMs(attempt);
      } else if (failure) {
        if (keyed) throw this.createTimeout(path, timeoutMs, attempt + 1, opts.createHint);
        throw failure;
      }
      await this.sleepImpl(wait ?? 0);
    }
  }

  /** The create call got no answer: the server may have made the browser. */
  private createTimeout(path: string, ms: number, tries: number, hint?: string): TimeoutError {
    return new TimeoutError(
      `The create call (${path}) got no answer in ${ms}ms after ${tries} ${tries === 1 ? "try" : "tries"}, and the browser may have been created anyway (and charged). ` +
      `Before you try again, list your browsers (client.listIdentities(), or "browsa browser list") and stop any you did not get an id for.` +
      (hint ? ` ${hint}` : "") +
      ` To allow more time, pass timeoutMs on this call or createTimeoutMs on the client.`,
      { code: "CREATE_TIMEOUT" },
    );
  }

  // ── Tasks ──────────────────────────────────────────────────────────────

  /**
   * POST /v1/tasks — submit a task; returns immediately with a job.
   * With profileId the task runs on a saved profile: a closed profile opens
   * its browser for the task and closes it when the task ends (billed per
   * minute); keepBrowser / keepOpen keeps it open; a profile that was
   * already open is reused and left open. ProfileError PROFILE_IN_USE (409)
   * while another automated job uses the profile; nothing is charged.
   */
  async createTask(opts: CreateTaskOptions): Promise<Job> {
    const r = await this.request<Record<string, any>>("POST", "/v1/tasks", { body: buildTaskBody(opts) });
    return snakeToJob(r);
  }

  /** GET /v1/jobs/:id. `wait` (1–120s) blocks the server response until terminal. */
  async getJob(jobId: string, opts: { wait?: number } = {}): Promise<Job> {
    const r = await this.request<Record<string, any>>("GET", `/v1/jobs/${encodeURIComponent(jobId)}`, {
      query: opts.wait ? { wait: opts.wait } : undefined,
      timeoutMs: opts.wait ? (opts.wait + 5) * 1000 : undefined,
    });
    return snakeToJob(r);
  }

  /** GET /v1/jobs/:id/status — lightweight status-only poll. */
  async getJobStatus(jobId: string): Promise<JobStatus> {
    const r = await this.request<{ status: JobStatus }>("GET", `/v1/jobs/${encodeURIComponent(jobId)}/status`);
    return r.status;
  }

  /** POST /v1/jobs/:id/cancel — 204 on success. */
  async cancelJob(jobId: string): Promise<void> {
    await this.request("POST", `/v1/jobs/${encodeURIComponent(jobId)}/cancel`);
  }

  /** POST /v1/jobs/:id/respond — answer an input_required prompt. */
  async respondToJob(jobId: string, response: string): Promise<Job> {
    const r = await this.request<Record<string, any>>(
      "POST",
      `/v1/jobs/${encodeURIComponent(jobId)}/respond`,
      { body: { response } },
    );
    return snakeToJob(r);
  }

  /** Block until terminal state. Uses server-side long-poll. */
  async waitForJob(jobId: string, opts: WaitOptions = {}): Promise<Job> {
    const start = Date.now();
    const poll = opts.pollMs ?? DEFAULT_POLL_MS;
    while (true) {
      const j = await this.getJob(jobId, { wait: 30 });
      try { opts.onProgress?.(j); } catch { /* never let callback break the loop */ }
      if (TERMINAL_STATUSES.includes(j.status)) return j;
      if (opts.returnOnInputRequired && j.status === "input_required") return j;
      if (opts.timeoutMs != null && (Date.now() - start) > opts.timeoutMs) {
        throw new TimeoutError(`waitForJob exceeded ${opts.timeoutMs}ms — last status: ${j.status}`);
      }
      await new Promise(r => setTimeout(r, poll));
    }
  }

  /**
   * Yield a job's events as they happen, ending when the job ends.
   *
   * Long-polls `GET /v1/jobs/:id/events?after=<n>&wait=<wait>`. Yields a
   * `{type: "step", n, t, action, url, goal, result}` event for every step
   * with `n > after`, in order, then one `{type: "status", status,
   * error_code}` event when the job is completed or failed, and returns.
   *
   * To resume after a disconnect or restart, call again with `after` set to
   * the `n` of the last step you handled. Errors (network, 404, ...) are
   * thrown, not retried.
   *
   * ```ts
   * for await (const ev of client.streamJobEvents(job.id)) {
   *   if (ev.type === "step") console.log(ev.n, ev.action, ev.url);
   *   else console.log("finished:", ev.status);
   * }
   * ```
   */
  async *streamJobEvents(jobId: string, opts: StreamJobEventsOptions = {}): AsyncGenerator<JobEvent, void, undefined> {
    const wait = Math.max(0, Math.min(30, Math.floor(opts.wait ?? 25)));
    let after = Math.max(0, Math.floor(opts.after ?? 0));
    while (!opts.signal?.aborted) {
      const r = await this.request<{ events?: JobEvent[]; next_after?: number; done?: boolean }>(
        "GET",
        `/v1/jobs/${encodeURIComponent(jobId)}/events`,
        { query: { after, wait }, timeoutMs: (wait + 10) * 1000 },
      );
      for (const ev of r?.events ?? []) {
        if (opts.signal?.aborted) return;
        yield ev;
      }
      if (typeof r?.next_after === "number" && r.next_after > after) after = r.next_after;
      if (r?.done) return;
    }
  }

  /**
   * One-shot: submit + wait + return terminal job. The "hello world" entry point.
   * Accepts every createTask option, including `secrets` (the model sees only
   * the names; see CreateTaskOptions.secrets).
   */
  async runTask(opts: CreateTaskOptions & WaitOptions): Promise<Job> {
    const { timeoutMs, pollMs, onProgress, returnOnInputRequired, ...createOpts } = opts;
    const job = await this.createTask(createOpts);
    return this.waitForJob(job.id, {
      timeoutMs: timeoutMs ?? 600_000, pollMs, onProgress,
      returnOnInputRequired: returnOnInputRequired ?? createOpts.captchaHandoff === true,
    });
  }

  // ── Sessions (follow-up messages on the same browser) ──────────────────

  /**
   * POST /v1/tasks with keep_browser: true. Runs the first task of a session
   * and keeps its browser up afterwards, until browserTtlSeconds after it
   * launched (300 to 3600, default 900). Same price as a normal task browser
   * (billed per minute at $0.10 an hour). Returns the accepted job; `job.sessionId` (equal to
   * `job.id`) is what sendMessage, getSession and stopSession take. Takes
   * every createTask option, including agentId.
   */
  async createSession(opts: CreateTaskOptions): Promise<Job> {
    return this.createTask({ ...opts, keepBrowser: true });
  }

  /**
   * POST /v1/sessions/:id/messages. Queues a follow-up task on the session's
   * browser and returns the new turn's accepted job (with sessionId and
   * turn); wait on it with waitForJob(job.id), or use runMessage.
   *
   * The agent continues on the page where the last turn ended and is given
   * the previous task and its result. Model fields left out reuse the
   * previous turn's model, but a BYOK llmApiKey must be sent again on every
   * message (keys are deleted when a task ends), or use a hosted tier
   * (llm "browsa", "browsa-fast" or "browsa-smart"). A follow-up on a kept
   * temporary browser pays no new browser, only the task's steps.
   * `reasoning` applies to this turn.
   *
   * Throws APIError with code BROWSER_EXPIRED (409) when the browser is gone
   * (start a new session), SESSION_BUSY (409) while a turn is still queued
   * or running, and NotFoundError for an unknown id.
   */
  async sendMessage(sessionId: string, task: string, opts: SendMessageOptions = {}): Promise<Job> {
    const { idempotencyKey, ...rest } = opts;
    const body: Record<string, unknown> = { task };
    for (const [k, v] of Object.entries(rest)) if (v != null) body[k] = v;
    const r = await this.request<Record<string, any>>(
      "POST",
      `/v1/sessions/${encodeURIComponent(sessionId)}/messages`,
      { body, extraHeaders: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined },
    );
    return snakeToJob(r);
  }

  /** sendMessage + waitForJob: returns the turn's terminal job, with sessionId and turn kept from the 202. */
  async runMessage(sessionId: string, task: string, opts: SendMessageOptions & WaitOptions = {}): Promise<Job> {
    const { timeoutMs, pollMs, onProgress, ...sendOpts } = opts;
    const job = await this.sendMessage(sessionId, task, sendOpts);
    const done = await this.waitForJob(job.id, { timeoutMs: timeoutMs ?? 600_000, pollMs, onProgress });
    return { ...done, sessionId: done.sessionId ?? job.sessionId ?? sessionId, turn: done.turn ?? job.turn };
  }

  /**
   * GET /v1/sessions/:id: the session's turns in order and its browser. Any
   * task job id works: a task run without keepBrowser comes back as a closed
   * one-turn session (closedReason "single_task").
   */
  async getSession(sessionId: string): Promise<Session> {
    const r = await this.request<Record<string, any>>("GET", `/v1/sessions/${encodeURIComponent(sessionId)}`);
    return snakeToSession(r);
  }

  /**
   * POST /v1/sessions/:id/stop. Cancels a turn still in progress (it keeps
   * its browser charge, like any cancel) and stops the browser (a temporary browser is
   * destroyed; a saved-profile session is closed and its cookies saved).
   * Idempotent. Returns the session after the stop.
   */
  async stopSession(sessionId: string): Promise<Session> {
    const r = await this.request<Record<string, any>>("POST", `/v1/sessions/${encodeURIComponent(sessionId)}/stop`);
    return snakeToSession(r);
  }

  // ── Job files ──────────────────────────────────────────────────────────

  /** GET /v1/jobs/:id/files — list output files the agent wrote (metadata). */
  async listJobFiles(jobId: string): Promise<JobFile[]> {
    const r = await this.request<{ files?: any[] }>("GET", `/v1/jobs/${encodeURIComponent(jobId)}/files`);
    return (r.files ?? []).map((f) => ({ name: f.name, size: f.size, createdAt: f.created_at }));
  }

  /** GET /v1/jobs/:id/files/:name — download one output file's bytes. */
  async downloadJobFile(jobId: string, name: string): Promise<Uint8Array> {
    return this.fetchBytes(`/v1/jobs/${encodeURIComponent(jobId)}/files/${encodeURIComponent(name)}`, this.timeoutMs);
  }

  /** GET a path and return the body as bytes; errors use the usual classes. */
  private async fetchBytes(path: string, timeoutMs: number): Promise<Uint8Array> {
    const url = `${this.baseUrl}${path}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let resp: Response;
    try {
      resp = await this.fetchImpl(url, {
        method: "GET",
        signal: ctrl.signal,
        headers: { "X-API-Key": this.apiKey, "User-Agent": USER_AGENT },
      });
    } catch (e: any) {
      if (e.name === "AbortError") throw new TimeoutError(`download timed out after ${timeoutMs}ms`);
      throw new BrowsaError(`network error: ${e.message ?? e}`);
    } finally {
      clearTimeout(timer);
    }
    if (resp.status >= 300) {
      // Errors use the same {code, error, request_id} envelope as every
      // other endpoint; parse it so e.code and e.requestId are set.
      const t = await resp.text().catch(() => "");
      let env: ErrorEnvelope = { error: t || resp.statusText };
      try {
        const j = JSON.parse(t);
        if (j && typeof j === "object") env = j;
      } catch { /* not JSON: keep the raw text */ }
      const ra = resp.headers.get("Retry-After");
      throwForStatus(resp.status, env, ra ? Number(ra) : undefined);
    }
    return new Uint8Array(await resp.arrayBuffer());
  }

  // ── Scheduled tasks ────────────────────────────────────────────────────

  /**
   * POST /v1/schedules: create a recurring task (interval 3600 to 2592000s).
   * profileId runs it on a saved profile, as on createTask (same live rule;
   * a run that finds the profile in use is skipped and the schedule runs
   * again at its next time). The schedule's `agentId` is the profile.
   * Pass llmKeyId to run with a saved key (the schedule stores only the id,
   * so a rotated key is picked up by the next run), or omit llmApiKey and
   * llmKeyId to use the workspace's default saved key.
   */
  async createSchedule(opts: CreateScheduleOptions): Promise<Schedule> {
    const r = await this.request<Record<string, any>>("POST", "/v1/schedules", { body: buildTaskBody(opts) });
    return snakeToSchedule(r);
  }

  /** GET /v1/schedules — list this workspace's schedules (secrets redacted). */
  async listSchedules(): Promise<Schedule[]> {
    const r = await this.request<{ schedules?: any[] }>("GET", "/v1/schedules");
    return (r.schedules ?? []).map(snakeToSchedule);
  }

  /** GET /v1/schedules/:id. */
  async getSchedule(id: string): Promise<Schedule> {
    const r = await this.request<Record<string, any>>("GET", `/v1/schedules/${encodeURIComponent(id)}`);
    return snakeToSchedule(r);
  }

  /** PATCH /v1/schedules/:id — pause (false) or resume (true). */
  async setScheduleEnabled(id: string, enabled: boolean): Promise<Schedule> {
    const r = await this.request<Record<string, any>>("PATCH", `/v1/schedules/${encodeURIComponent(id)}`, { body: { enabled } });
    return snakeToSchedule(r);
  }

  /** PATCH /v1/schedules/:id — change `enabled`, `name` and/or `intervalSeconds` (3600 to 2592000); fields left out stay as they are. */
  async updateSchedule(id: string, opts: { enabled?: boolean; name?: string; intervalSeconds?: number }): Promise<Schedule> {
    const body: Record<string, unknown> = {};
    if (opts.enabled !== undefined) body.enabled = opts.enabled;
    if (opts.name !== undefined) body.name = opts.name;
    if (opts.intervalSeconds !== undefined) body.interval_seconds = opts.intervalSeconds;
    const r = await this.request<Record<string, any>>("PATCH", `/v1/schedules/${encodeURIComponent(id)}`, { body });
    return snakeToSchedule(r);
  }

  /** DELETE /v1/schedules/:id. */
  async deleteSchedule(id: string): Promise<void> {
    await this.request("DELETE", `/v1/schedules/${encodeURIComponent(id)}`);
  }

  // ── Recipes (replays) ──────────────────────────────────────────────────

  /**
   * POST /v1/recipes: a recipe from a task run recorded with recordRecipe
   * (`fromJobId`) or from a recipe JSON (`recipe`). Version 1 is active.
   */
  async createRecipe(opts: CreateRecipeOptions): Promise<Recipe> {
    const body: Record<string, unknown> = {
      from_job_id: opts.fromJobId,
      recipe: opts.recipe,
      name: opts.name,
      params: opts.params,
      output: opts.output,
      repair_mode: opts.repairMode,
    };
    for (const k of Object.keys(body)) if (body[k] == null) delete body[k];
    const r = await this.request<Record<string, any>>("POST", "/v1/recipes", { body });
    return snakeToRecipe(r);
  }

  /** GET /v1/recipes: this workspace's recipes, newest first. */
  async listRecipes(opts: { limit?: number } = {}): Promise<Recipe[]> {
    const r = await this.request<{ recipes?: any[] }>("GET", "/v1/recipes", { query: { limit: opts.limit } });
    return (r.recipes ?? []).map(snakeToRecipe);
  }

  /** GET /v1/recipes/:id, with the body of the current version. */
  async getRecipe(id: string): Promise<Recipe> {
    const r = await this.request<Record<string, any>>("GET", `/v1/recipes/${encodeURIComponent(id)}`);
    return snakeToRecipe(r);
  }

  /** PATCH /v1/recipes/:id: rename, or change repairMode. */
  async updateRecipe(id: string, opts: { name?: string; repairMode?: RepairMode }): Promise<Recipe> {
    const body: Record<string, unknown> = {};
    if (opts.name != null) body.name = opts.name;
    if (opts.repairMode != null) body.repair_mode = opts.repairMode;
    const r = await this.request<Record<string, any>>("PATCH", `/v1/recipes/${encodeURIComponent(id)}`, { body });
    return snakeToRecipe(r);
  }

  /** GET /v1/recipes/:id/versions, newest first. `includeRecipe` adds each body. */
  async listRecipeVersions(id: string, opts: { includeRecipe?: boolean } = {}): Promise<RecipeVersion[]> {
    const r = await this.request<{ versions?: any[] }>("GET", `/v1/recipes/${encodeURIComponent(id)}/versions`, {
      query: opts.includeRecipe ? { include: "recipe" } : undefined,
    });
    return (r.versions ?? []).map(snakeToRecipeVersion);
  }

  /** POST /v1/recipes/:id/versions/:version/promote: make a verified version the one runs use. */
  async promoteRecipeVersion(id: string, version: number): Promise<Recipe> {
    const r = await this.request<Record<string, any>>(
      "POST", `/v1/recipes/${encodeURIComponent(id)}/versions/${encodeURIComponent(String(version))}/promote`);
    return snakeToRecipe(r);
  }

  /** POST /v1/recipes/:id/rollback: back to the previous active version, or to `version`. */
  async rollbackRecipe(id: string, opts: { version?: number } = {}): Promise<Recipe> {
    const r = await this.request<Record<string, any>>("POST", `/v1/recipes/${encodeURIComponent(id)}/rollback`, {
      body: opts.version != null ? { version: opts.version } : {},
    });
    return snakeToRecipe(r);
  }

  /** DELETE /v1/recipes/:id. Its runs stay readable. */
  async deleteRecipe(id: string): Promise<void> {
    await this.request("DELETE", `/v1/recipes/${encodeURIComponent(id)}`);
  }

  /**
   * POST /v1/recipes/:id/run. With `wait` (seconds, up to 60) the call
   * returns the finished run when it ends in time; otherwise the queued run
   * (poll getRecipeRun). A successful run costs the recipe's priceCredits;
   * failed runs cost nothing.
   */
  async runRecipe(id: string, opts: RunRecipeOptions = {}): Promise<RecipeRun> {
    const body: Record<string, unknown> = { params: opts.params ?? {} };
    if (opts.wait != null) body.wait = opts.wait;
    if (opts.webhookUrl != null) body.webhook_url = opts.webhookUrl;
    if (opts.proxy != null) body.proxy = opts.proxy;
    if (opts.profileId != null) body.profile_id = opts.profileId;
    if (opts.allowMutations) body.allow_mutations = true;
    if (opts.secretIds != null) body.secret_ids = opts.secretIds;
    const wait = Math.min(Math.max(opts.wait ?? 0, 0), 60);
    const r = await this.request<Record<string, any>>("POST", `/v1/recipes/${encodeURIComponent(id)}/run`, {
      body,
      timeoutMs: wait > 0 ? (wait + 10) * 1000 : undefined,
    });
    return snakeToRecipeRun(r);
  }

  /** GET /v1/recipe-runs/:id. `wait` (seconds, up to 60) holds the answer until the run ends. */
  async getRecipeRun(runId: string, opts: { wait?: number } = {}): Promise<RecipeRun> {
    const wait = Math.min(Math.max(opts.wait ?? 0, 0), 60);
    const r = await this.request<Record<string, any>>("GET", `/v1/recipe-runs/${encodeURIComponent(runId)}`, {
      query: wait > 0 ? { wait } : undefined,
      timeoutMs: wait > 0 ? (wait + 10) * 1000 : undefined,
    });
    return snakeToRecipeRun(r);
  }

  /** POST /v1/recipe-runs/:id/cancel: cancel a queued or running run (the job cancel path). */
  async cancelRecipeRun(runId: string): Promise<RecipeRun> {
    const r = await this.request<Record<string, any>>("POST", `/v1/recipe-runs/${encodeURIComponent(runId)}/cancel`);
    return snakeToRecipeRun(r);
  }

  // ── Webhooks ───────────────────────────────────────────────────────────

  async listWebhooks(): Promise<Webhook[]> {
    const r = await this.request<{ webhooks?: any[] }>("GET", "/v1/webhooks");
    return (r.webhooks || []).map(snakeToWebhook);
  }

  async createWebhook(opts: { url: string; events?: string[] }): Promise<Webhook> {
    const r = await this.request<Record<string, any>>("POST", "/v1/webhooks", { body: opts });
    return snakeToWebhook(r);
  }

  async deleteWebhook(webhookId: string): Promise<void> {
    await this.request("DELETE", `/v1/webhooks/${encodeURIComponent(webhookId)}`);
  }

  async testWebhook(webhookId: string): Promise<Record<string, any>> {
    return this.request("POST", `/v1/webhooks/${encodeURIComponent(webhookId)}/test`);
  }

  /**
   * GET /v1/webhooks/:id/deliveries: the latest delivery attempts, newest
   * first (limit 1 to 200, default 50). Each row: id, event_id, event_type,
   * status_code, delivered_at, duration_ms, error, attempt, response_body.
   * Use it to see why a receiver missed an event.
   */
  async listWebhookDeliveries(webhookId: string, opts: { limit?: number } = {}): Promise<Array<Record<string, any>>> {
    const r = await this.request<{ deliveries?: any[] }>(
      "GET", `/v1/webhooks/${encodeURIComponent(webhookId)}/deliveries`, { query: { limit: opts.limit } });
    return r?.deliveries ?? [];
  }

  async getSigningSecret(): Promise<string> {
    const r = await this.request<{ secret: string }>("GET", "/v1/webhooks/signing-secret");
    return r.secret;
  }

  // ── Saved LLM keys ─────────────────────────────────────────────────────
  // The API never returns a saved secret, only `masked` (prefix + last 4).
  // apiKey is sent once in the request body and never kept on the client.

  /**
   * POST /v1/llm-keys: save an LLM provider key for this workspace. The key
   * is checked first with a free model-list call; an invalid key throws
   * APIError with code LLM_KEY_INVALID (status 422) and nothing is saved.
   * Up to 20 keys per workspace (409 LLM_KEY_LIMIT).
   */
  async createLlmKey(opts: CreateLLMKeyOptions): Promise<LLMKey> {
    const body: Record<string, unknown> = { provider: opts.provider, api_key: opts.apiKey };
    if (opts.name != null) body.name = opts.name;
    if (opts.baseUrl != null) body.base_url = opts.baseUrl;
    if (opts.default != null) body.default = opts.default;
    return snakeToLLMKey(await this.request<Record<string, any>>("POST", "/v1/llm-keys", { body }));
  }

  /** GET /v1/llm-keys: this workspace's saved LLM keys, newest first. */
  async listLlmKeys(): Promise<LLMKey[]> {
    const r = await this.request<{ llm_keys?: any[] }>("GET", "/v1/llm-keys");
    return (r?.llm_keys ?? []).map(snakeToLLMKey);
  }

  /** GET /v1/llm-keys/:id. */
  async getLlmKey(id: string): Promise<LLMKey> {
    return snakeToLLMKey(await this.request<Record<string, any>>("GET", llmKeyPath(id)));
  }

  /** POST /v1/llm-keys/:id/validate: check the key again; returns its fresh status. */
  async validateLlmKey(id: string): Promise<LLMKey> {
    return snakeToLLMKey(await this.request<Record<string, any>>("POST", `${llmKeyPath(id)}/validate`));
  }

  /**
   * POST /v1/llm-keys/:id/rotate: replace the secret, keeping the id. The
   * new key is validated first; on 422 LLM_KEY_INVALID the old secret stays.
   * Queued and scheduled runs pick up the new secret.
   */
  async rotateLlmKey(id: string, opts: RotateLLMKeyOptions): Promise<LLMKey> {
    const body: Record<string, unknown> = { api_key: opts.apiKey };
    if (opts.baseUrl != null) body.base_url = opts.baseUrl;
    return snakeToLLMKey(await this.request<Record<string, any>>("POST", `${llmKeyPath(id)}/rotate`, { body }));
  }

  /** POST /v1/llm-keys/:id: rename it, or set (true) or remove (false) its default flag. */
  async updateLlmKey(id: string, opts: UpdateLLMKeyOptions): Promise<LLMKey> {
    const body: Record<string, unknown> = {};
    if (opts.name != null) body.name = opts.name;
    if (opts.default != null) body.default = opts.default;
    if (Object.keys(body).length === 0) throw new Error("updateLlmKey needs name or default");
    return snakeToLLMKey(await this.request<Record<string, any>>("POST", llmKeyPath(id), { body }));
  }

  /**
   * DELETE /v1/llm-keys/:id: delete the key and its encrypted value. Queued
   * or scheduled runs that use it fail with LLM_KEY_MISSING.
   */
  async deleteLlmKey(id: string): Promise<void> {
    await this.request("DELETE", llmKeyPath(id));
  }

  // ── Models ─────────────────────────────────────────────────────────────

  /**
   * GET /v1/models: the hosted tiers (id, the model each runs on, its
   * fallbacks, default reasoning and creditsPerTask) and the providers you
   * can bring your own key for. Read-only and free. The models and credit
   * numbers are server settings and can change, so read them here instead
   * of hardcoding them.
   */
  async models(): Promise<Models> {
    return snakeToModels(await this.request<Record<string, any>>("GET", "/v1/models"));
  }

  // ── Keys / Credits / Team / Saved profiles ─────────────────────────────────

  async listKeys(): Promise<Array<Record<string, any>>> {
    const r = await this.request<{ keys?: any[] }>("GET", "/v1/keys");
    return r.keys || [];
  }

  async credits(): Promise<Credits> {
    return this.request("GET", "/v1/credits");
  }

  /**
   * GET /v1/proxy-network: the built-in proxy network of this server.
   * `enabled` says whether `proxy: { network }` can be used at all; `tiers`
   * lists each network with its `countries` and its price (`creditsPerGb`,
   * `mbPerCredit`). An API that does not have the endpoint yet (404) reads
   * as not enabled.
   */
  async proxyNetwork(): Promise<ProxyNetwork> {
    try {
      return snakeToProxyNetwork(await this.request<Record<string, any>>("GET", "/v1/proxy-network"));
    } catch (e) {
      if (e instanceof NotFoundError) return snakeToProxyNetwork(null);
      throw e;
    }
  }

  /**
   * GET /v1/credits/ledger?limit=N — per-job credit-ledger entries.
   * Returns `{balance, count, entries: [...]}`. Every job-completion writes
   * one debit row tagged with the linked job id; signup bonuses, refunds,
   * and Stripe top-ups write positive rows.
   */
  async listLedger(opts: { limit?: number } = {}): Promise<Record<string, any>> {
    return this.request("GET", "/v1/credits/ledger", { query: { limit: opts.limit ?? 50 } });
  }

  // ── Quick endpoints (sync or async=true) ─────────────────────────────
  // No-LLM-required scrape primitives. Pass { async: true } for
  // fire-and-poll (returns a Job envelope); without, the server blocks
  // until done.

  /**
   * POST /v1/quick/scrape. With `formats: ["pdf"]` the answer keeps the API's
   * base64 `pdf` and adds `pdf_bytes` (the decoded file, a Buffer; write it
   * with fs.writeFile). Over 20 MB the API answers 413 and refunds the credit.
   *
   * With `formats: ["data"]` the answer has `data`, the JSON the page embeds.
   * A sign-in page is `blocked` with `challenge.kind` "login_required", and a
   * page with no content has `error_code` "EMPTY_PAGE"; neither is charged.
   */
  async scrape(url: string, opts: QuickWaitOptions & QuickProfileOptions & { proxy?: { network?: "none" | "auto" | "datacenter" | "residential"; country?: string }; select?: Record<string, string | SelectRule>; /** 0-20: windows scrolled before the read, for lists that load more on scroll. */ scroll?: number; async?: boolean; idempotencyKey?: string; [k: string]: any } = {}): Promise<Record<string, any> & WithCostUsd & { ready?: QuickReady; pdf?: string; pdf_bytes?: Uint8Array } & ScrapeFields> {
    const { async: isAsync, idempotencyKey, profileId, ...rest } = opts;
    if (profileId != null) (rest as any).agent_id = profileId;
    const headers = idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined;
    const r = await this.request<Record<string, any>>("POST", "/v1/quick/scrape" + (isAsync ? "?async=true" : ""), {
      body: { url, ...rest },
      timeoutMs: 120_000,
      extraHeaders: headers,
    });
    if (r && typeof r.pdf === "string") r.pdf_bytes = Buffer.from(r.pdf, "base64");
    return r as any;
  }

  async extract(url: string, opts: QuickWaitOptions & QuickProfileOptions & { schema?: unknown; prompt?: string; async?: boolean; idempotencyKey?: string; [k: string]: any } = {}): Promise<Record<string, any> & WithCostUsd & { ready?: QuickReady }> {
    const { async: isAsync, idempotencyKey, profileId, ...rest } = opts;
    if (profileId != null) (rest as any).agent_id = profileId;
    const headers = idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined;
    return this.request("POST", "/v1/quick/extract" + (isAsync ? "?async=true" : ""), {
      body: { url, ...rest },
      timeoutMs: 180_000,
      extraHeaders: headers,
    });
  }

  async screenshot(url: string, opts: { fullPage?: boolean; async?: boolean; idempotencyKey?: string; [k: string]: any } = {}): Promise<Record<string, any>> {
    const { async: isAsync, fullPage, idempotencyKey, ...rest } = opts;
    const headers = idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined;
    return this.request("POST", "/v1/quick/screenshot" + (isAsync ? "?async=true" : ""), {
      body: { url, full_page: fullPage ?? true, ...rest },
      timeoutMs: 60_000,
      extraHeaders: headers,
    });
  }

  /**
   * POST /v1/quick/batch: scrape up to 100 URLs (4 at a time) as one job.
   * Always asynchronous: returns the 202 job envelope (`job_id`); wait with
   * waitForJob(job_id). Batch only scrapes: for extract or screenshot, call
   * extract()/screenshot() per URL. Takes the scrape options (formats,
   * maxChars, waitMs, country, block).
   */
  async batch(urls: string[], opts: { mode?: "scrape"; async?: boolean; [k: string]: any } = {}): Promise<Record<string, any>> {
    const { async: _isAsync, mode, ...rest } = opts;
    if (mode != null && mode !== "scrape") {
      throw new Error(`batch only scrapes (got mode "${mode}"); call ${mode}() per URL instead`);
    }
    return this.request("POST", "/v1/quick/batch", { body: { urls, ...rest }, timeoutMs: 300_000 });
  }

  /** `maxPages` is 25 by default and at most 200 (the API answers 400 above that). */
  async crawl(startUrl: string, opts: { maxPages?: number; async?: boolean; [k: string]: any } = {}): Promise<Record<string, any>> {
    const { async: isAsync, maxPages, ...rest } = opts;
    return this.request("POST", "/v1/quick/crawl" + (isAsync === false ? "" : "?async=true"), {
      body: { start_url: startUrl, max_pages: maxPages ?? 25, ...rest },
      timeoutMs: 300_000,
    });
  }

  // ── Agents (temporary browsers + saved profiles) ─────────────────────────────────────

  /**
   * POST /v1/agents — provision an agent.
   *
   * Fingerprint overrides (power-user — leave empty for platform defaults):
   *   screenResolution: "1366x768" | "1920x1080" | "2560x1440" |
   *                     "3840x2160" | "mobile-iphone" |
   *                     "mobile-android-pixel" | "WxH" custom
   *   webrtcMode:        "masked" | "real" | "disabled"
   *   geolocationMode:   "prompt" | "allow" | "block"
   *   geolocationData:   "lat,lng" (when geolocationMode="allow")
   *   mediaDevicesMode:  "masked" | "real"
   *   portScanProtection:"masked" | "real"
   * Mismatched combinations (e.g. mobile resolution + osType=OS_TYPE_MACOS)
   * surface in the fingerprint preview's `warnings` array and may lower
   * the agent's trust score.
   *
   * proxy: your own proxy, or a tier of Browsa's built-in network
   * (`{ network: "datacenter", country: "us" }`, only when proxyNetwork()
   * reports enabled). proxyId: a saved proxy instead. With the built-in
   * network the response also has `proxy_network`, `proxy_bytes` and
   * `proxy_credits`.
   */
  /**
   * `ttl`: how long it runs, e.g. "15m", "8h" (up to 24h), or
   * "until_stopped" (until destroyAgent, 30 min with nothing connected, or
   * the credits run out). Longer than 1h and "until_stopped" need a
   * workspace that has bought credits; a long browser holds one hour of
   * credits at a time. `idleTimeout`: stop after this long with nothing
   * connected ("10m"; "off" = never).
   */
  async createAgent(opts: {
    /** Deadline in ms for this call (default: the client's `createTimeoutMs`). */
    timeoutMs?: number;
    /** Sent as Idempotency-Key so a retry after a timeout cannot make a second browser. A random one is used when you leave it out. */
    idempotencyKey?: string;
    ttl?: string; country?: string; persona?: string; idleTimeout?: string;
    /** Operating system the browser presents: "linux" (default), "macos", "windows" or "android" (Chrome on a real Android phone: one of 9 models drawn automatically, Android 13 to 15, touch, phone screen; a saved profile keeps its phone). "android" needs the Chrome family (the Firefox family answers 400), ignores screenResolution, and is a phone browser: it does not run Android apps. */
    osType?: string; ja3Profile?: string;
    screenResolution?: string; webrtcMode?: string;
    /** CPU cores a page reads: 4, 6, 8, 12, 16, 20, 24 or 32. Not for macOS or the Firefox family. */
    cores?: number;
    /** Memory in GB a page reads: 4, 8, 16 or 32. Not for macOS or the Firefox family. */
    deviceMemory?: number;
    /** 1 to 2^53: the same seed gives the same machine, and a saved profile keeps it. On Linux, a number from `generateFingerprints()` or `verifiedFingerprint()`; on Windows, macOS and Android any seed works. The Firefox family takes it on Linux only. Cannot be combined with `screenResolution`, `cores` or `deviceMemory`. 400 INVALID_FINGERPRINT_SEED, FINGERPRINT_SEED_UNSUPPORTED or FINGERPRINT_SEED_CONFLICT. */
    fingerprintSeed?: number;
    geolocationMode?: string; geolocationData?: string;
    mediaDevicesMode?: string; portScanProtection?: string;
    proxy?: Proxy; proxyId?: string;
    /** "auto" (default): Browsa solves a captcha widget in this browser by itself while your code drives it, charged per solve. "off": it never touches the browser. */
    captcha?: "auto" | "off";
    /** "chrome" (default) or "firefox" (the Firefox family: no CDP; the answer has `playwright_ws`, the operating systems in limits() `engine_features`, and the options it cannot take are 400 ENGINE_UNSUPPORTED). */
    engine?: Engine;
    /** true: the timezone and languages stay automatic, so they follow the exit at every launch. Together with a pinned `timezone` or `languages` the API answers 400. Read only where the exit check is switched on. */
    matchExit?: boolean;
    [k: string]: any;
  } = {}): Promise<Record<string, any> & WithCostUsd & BrowserUsageFields> {
    const { timeoutMs, idempotencyKey, ...launch } = opts;
    opts = launch;
    const body: Record<string, any> = {};
    const map: Record<string, string> = {
      ttl: "ttl", country: "country", persona: "persona",
      osType: "os_type", ja3Profile: "ja3_profile",
      screenResolution: "screen_resolution", cores: "cores", deviceMemory: "device_memory", fingerprintSeed: "fingerprint_seed",
      webrtcMode: "webrtc_mode",
      geolocationMode: "geolocation_mode",
      geolocationData: "geolocation_data",
      mediaDevicesMode: "media_devices_mode",
      portScanProtection: "port_scan_protection",
      proxy: "proxy",
      proxyId: "proxy_id",
      idleTimeout: "idle_timeout",
      matchExit: "match_exit",
    };
    for (const [src, dst] of Object.entries(map)) {
      const v = (opts as any)[src];
      if (v != null) body[dst] = v;
    }
    for (const [k, v] of Object.entries(opts)) {
      if (Object.keys(map).includes(k)) continue;
      if (v != null) body[k] = v;
    }
    return this.request("POST", "/v1/agents", {
      body, timeoutMs, extraHeaders: { "Idempotency-Key": idempotencyKey || randomKey() },
      createHint: opts.persona ? `You set persona "${opts.persona}": look for a browser with that persona.` : undefined,
    });
  }

  async getAgent(agentId: string): Promise<Record<string, any> & WithCostUsd & BrowserUsageFields & { credits_charged_usd?: string }> {
    return this.request("GET", `/v1/agents/${encodeURIComponent(agentId)}`);
  }

  async destroyAgent(agentId: string): Promise<void> {
    await this.request("DELETE", `/v1/agents/${encodeURIComponent(agentId)}`);
  }

  /**
   * POST /v1/agents/{id}/extend: give a running browser more time. Pass
   * exactly one of `by` ("1h"), `until` (RFC 3339) or `untilStopped: true`.
   * Returns `expires_at`, `ends_at`, `until_stopped`, `paid_until` and
   * `max_end_at`. Past 1 hour needs a workspace that bought credits.
   */
  async extendAgent(agentId: string, opts: { by?: string; until?: string; untilStopped?: boolean }): Promise<Record<string, any>> {
    const given = [opts.by, opts.until, opts.untilStopped || undefined].filter(Boolean);
    if (given.length !== 1) throw new Error("extendAgent: pass exactly one of by, until, untilStopped");
    const body = opts.untilStopped ? { until_stopped: true } : opts.by ? { by: opts.by } : { until: opts.until };
    return this.request("POST", `/v1/agents/${encodeURIComponent(agentId)}/extend`, { body });
  }

  /**
   * GET /v1/agents/{id}/cdp: returns `cdp_url`, the page-level CDP
   * WebSocket of a running agent (it needs auth). Note: this endpoint (and
   * getAgent) give it with a placeholder page id (".../ws/page/..."); only
   * createAgent returns the real page URL. To attach Playwright or
   * Puppeteer, use the agent's `cdp_http` with an `X-API-Key` header, e.g.
   * `chromium.connectOverCDP(agent.cdp_http, { headers: { "X-API-Key": apiKey } })`.
   */
  async getCdpUrl(agentId: string): Promise<string> {
    const r = await this.request<{ cdp_url?: string }>("GET", `/v1/agents/${encodeURIComponent(agentId)}/cdp`);
    return r.cdp_url ?? "";
  }

  async openSession(agentId: string, opts: { ttl?: string; idleTimeout?: string } = {}): Promise<Record<string, any>> {
    const body: Record<string, any> = {};
    if (opts.ttl != null) body.ttl = opts.ttl;
    if (opts.idleTimeout != null) body.idle_timeout = opts.idleTimeout;
    return this.request("POST", `/v1/agents/${encodeURIComponent(agentId)}/sessions`, { body });
  }

  /**
   * GET /v1/agents/{id}/fingerprint — wire-level fingerprint preview
   * (navigator, screen, webgl, timezone, canvas, audio, tls). Use this
   * to validate a saved profile against your own anti-fingerprint test
   * suite before running a task.
   */
  async fingerprint(agentId: string): Promise<Record<string, any>> {
    return this.request("GET", `/v1/agents/${encodeURIComponent(agentId)}/fingerprint`);
  }

  /**
   * GET /v1/agents/{id}/trust — per-factor trust score breakdown so you
   * can see WHY a given profile scored what it did and which knob to
   * turn (warmup_recipe, persistent mode, etc.) to raise it.
   */
  async trustBreakdown(agentId: string): Promise<Record<string, any>> {
    return this.request("GET", `/v1/agents/${encodeURIComponent(agentId)}/trust`);
  }

  /**
   * GET /v1/agents/{id}/detection-signal — most-recent detection-harness
   * verdict for this profile's fingerprint shape. Returns `{ signal: null }`
   * when no recent harness data is available; otherwise carries
   * sites_tested + sites_passed + per-site verdicts. The empirical
   * proof behind the trust score number.
   */
  async detectionSignal(agentId: string): Promise<Record<string, any>> {
    return this.request("GET", `/v1/agents/${encodeURIComponent(agentId)}/detection-signal`);
  }

  // ── Page view: observe and act without CDP ─────────────────────────────

  private pageSession(agentId: string, tab: string | undefined, session: string | undefined): string | undefined {
    if (session !== undefined) return session || undefined;
    const seen = this.pageSessions.get(agentId);
    return seen ? seen.tabs.get(tab ?? seen.last) : undefined;
  }

  private rememberPage<T extends { tab?: string; session?: string }>(agentId: string, r: T): T {
    if (r && r.tab && r.session) {
      const seen = this.pageSessions.get(agentId) ?? { last: "", tabs: new Map<string, string>() };
      seen.last = r.tab;
      seen.tabs.set(r.tab, r.session);
      this.pageSessions.set(agentId, seen);
    }
    return r;
  }

  /**
   * GET /v1/agents/{id}/downloads: the files a running browser has
   * downloaded, newest first. The folder is removed when the browser stops,
   * so fetch files first. Free.
   */
  async listDownloads(agentId: string): Promise<DownloadedFile[]> {
    const r = await this.request<{ files?: DownloadedFile[] }>("GET", `/v1/agents/${encodeURIComponent(agentId)}/downloads`);
    return r?.files ?? [];
  }

  /**
   * GET /v1/agents/{id}/downloads/{name}: one downloaded file's bytes.
   * `name` comes from listDownloads(). Free.
   */
  async downloadFile(agentId: string, name: string): Promise<Uint8Array> {
    return this.fetchBytes(
      `/v1/agents/${encodeURIComponent(agentId)}/downloads/${encodeURIComponent(name)}`,
      Math.max(this.timeoutMs, 120_000),
    );
  }

  /**
   * POST /v1/agents/{id}/live: a Phantom Live link to a running browser.
   * A link opens once: make one per person or tab, and call this again for
   * another. Free.
   */
  async createLiveLink(agentId: string, opts: LiveLinkOptions = {}): Promise<LiveLink> {
    const body: Record<string, unknown> = {};
    if (opts.scope != null) body.scope = opts.scope;
    if (opts.ttlSeconds != null) body.ttl_seconds = opts.ttlSeconds;
    if (opts.jobId != null) body.job_id = opts.jobId;
    return this.request<LiveLink>("POST", `/v1/agents/${encodeURIComponent(agentId)}/live`, { body });
  }

  /**
   * POST /v1/agents/{id}/captcha/solve: solves the captcha on the page of a
   * running browser, on both engines, and answers when done (about 80 s at
   * most). Without `type` Browsa looks for the captcha on the open pages. A
   * solved captcha is charged (`charged_usd`); a refusal, a miss and a page
   * with no captcha are not. A miss is `ok: false` with a `reason`, not a
   * throw. Errors: 400 INVALID_CAPTCHA_TYPE (`allowed_types` in the body),
   * 409 AGENT_NOT_RUNNING, CAPTCHA_BUSY, ENGINE_UNSUPPORTED or HELD_BY_HUMAN
   * (HeldByHumanError), 501/502 CAPTCHA_UNAVAILABLE, 502 BROWSER_UNREACHABLE.
   *
   *   const r = await c.solveCaptcha(id, { type: "turnstile" });
   */
  async solveCaptcha(agentId: string, opts: { type?: CaptchaSolveType } = {}): Promise<CaptchaSolveResult> {
    return this.request<CaptchaSolveResult>("POST", `/v1/agents/${encodeURIComponent(agentId)}/captcha/solve`, {
      body: opts.type != null ? { type: opts.type } : {}, timeoutMs: 180_000,
    });
  }

  /**
   * POST /v1/agents/{id}/observe: the page of a running browser as compact
   * text for a model, one line per element (`[id] role "name"  state`),
   * inside a token budget. Use the ids with act(). Free.
   *
   * Ids are valid while the server keeps its view session (`session`).
   * `ids_reset: true` means this call started a new one: ids from earlier
   * answers are not valid. The client sends the last `session` it saw.
   */
  async observe(agentId: string, opts: ObserveOptions = {}): Promise<PageView> {
    const { session, ...rest } = opts;
    const body: Record<string, unknown> = { ...rest };
    const sess = this.pageSession(agentId, opts.tab, session);
    if (sess) body.session = sess;
    const r = await this.request<PageView>("POST", `/v1/agents/${encodeURIComponent(agentId)}/observe`, {
      body, timeoutMs: 90_000,
    });
    return this.rememberPage(agentId, r);
  }

  /**
   * POST /v1/agents/{id}/act: one action in a running browser, with real
   * input events; returns what changed instead of the whole page. Free.
   *
   *   await c.act(id, { action: "type", id: 14, text: "10115", clear: true });
   *   await c.act(id, { action: "click", role: "button", name: "Continue" });
   *   await c.act(id, { action: "navigate", url: "https://example.com" });
   *
   * `status` is "ok", "failed", "blocked", "challenge" or "stale"; none of
   * them throws. "stale": the id is from a view the server no longer has;
   * nothing was done and `text` carries a new view to pick from.
   */
  async act(agentId: string, action: PageAction): Promise<ActResult> {
    const { session, ...rest } = action;
    const body: Record<string, unknown> = { ...rest };
    const sess = this.pageSession(agentId, action.tab, session);
    if (sess) body.session = sess;
    const r = await this.request<ActResult>("POST", `/v1/agents/${encodeURIComponent(agentId)}/act`, {
      body, timeoutMs: 90_000,
    });
    return this.rememberPage(agentId, r);
  }

  /**
   * POST /v1/agents/{id}/act as multipart/form-data: puts files into a file
   * input of the page (the "upload" action with the bytes). Free. `files`:
   * paths (Node), Blobs or Files, or `{ name, data }` with a Buffer. At most
   * 10 files and 25 MB in all (413 PAYLOAD_TOO_LARGE); names must differ;
   * a failure inside the browser is 422 UPLOAD_FAILED and the page is
   * untouched. Where the server has file bytes off, the API answers 404.
   *
   *   await c.upload(id, ["./cv.pdf"], { id: 14 });
   */
  async upload(agentId: string, files: UploadFileInput[], opts: UploadOptions = {}): Promise<ActResult> {
    const { session, ...target } = opts;
    const action: Record<string, unknown> = { action: "upload", ...target };
    const sess = this.pageSession(agentId, opts.tab, session);
    if (sess) action.session = sess;
    const form = new FormData();
    form.append("action", JSON.stringify(action));
    for (const f of files) {
      if (typeof f === "string") {
        const { readFile } = await import("node:fs/promises");
        const { basename } = await import("node:path");
        form.append("file", new Blob([await readFile(f)]), basename(f));
      } else if (f instanceof Blob) {
        form.append("file", f, (f as File).name ?? "file");
      } else {
        form.append("file", f.data instanceof Blob ? f.data : new Blob([f.data as BlobPart]), f.name);
      }
    }
    const r = await this.request<ActResult>("POST", `/v1/agents/${encodeURIComponent(agentId)}/act`, { form, timeoutMs: 90_000 });
    return this.rememberPage(agentId, r);
  }

  /**
   * POST /v1/auto — smart-router. Same body as createTask but the
   * platform inspects the task wording:
   *  - fetch-only tasks ("go to URL, return text/h1/json", no
   *    clicks/types) short-circuit to /v1/quick/scrape (~5s response).
   *  - interactive tasks fall through to a regular task (job_id).
   *
   * Response carries `routed_via: "scrape" | "task"` for client branching.
   *
   * secretIds / saveSecrets: as on createTask. A task that names a secret
   * always runs as an agent task, never the plain fetch.
   *
   * profileId (sent as `agent_id`): run on a saved profile, as on createTask
   * (a closed profile's browser is opened for the task and closed after it;
   * one automated job per profile: ProfileError PROFILE_IN_USE otherwise).
   * Synchronous only. `country` conflicts with the profile's own settings.
   */
  async auto(task: string, opts: {
    llm?: string; llmApiKey?: string; llmKeyId?: string; llmBaseUrl?: string;
    maxSteps?: number; maxCostUsd?: number; maxCredits?: number; country?: string;
    reasoning?: Reasoning;
    secretIds?: string[]; saveSecrets?: boolean;
    profileId?: string;
    [k: string]: any;
  } = {}): Promise<Record<string, any>> {
    const { llm, llmApiKey, llmKeyId, llmBaseUrl, maxSteps, maxCostUsd, maxCredits, country, secretIds, saveSecrets, profileId, ...rest } = opts;
    const body: Record<string, any> = { task, ...rest };
    if (profileId != null) body.agent_id = profileId;
    if (secretIds != null) body.secret_ids = secretIds;
    if (saveSecrets != null) body.save_secrets = saveSecrets;
    if (llm) body.llm = llm;
    if (llmApiKey) body.llm_api_key = llmApiKey;
    if (llmKeyId) body.llm_key_id = llmKeyId;
    if (llmBaseUrl) body.llm_base_url = llmBaseUrl;
    if (maxSteps) body.max_steps = maxSteps;
    if (maxCostUsd) body.max_cost_usd = maxCostUsd;
    if (maxCredits != null) body.max_credits = maxCredits;
    if (country) body.country = country;
    return this.request("POST", "/v1/auto", { body, timeoutMs: 120_000 });
  }

  /**
   * Convenience helper — returns a ready-to-paste connect snippet for
   * the given client framework. Competitor-audit 2026-06-09 P0:
   * browser-use cloud forces devs to hand-write the connect boilerplate
   * every time. One SDK call here instead.
   *
   * @param framework one of "playwright_py", "playwright_ts", "puppeteer_js", "curl"
   *
   * To connect from code (and survive a cut connection) use `connectPlaywright`,
   * `connectPuppeteer` or `withReconnect` instead.
   */
  async connect(agentId: string, opts: { framework?: "playwright_py" | "playwright_ts" | "puppeteer_js" | "curl" } = {}):
    Promise<{ framework: string; cdp_http: string; cdp_url: string; snippet: string }>
  {
    const framework = opts.framework ?? "playwright_ts";
    const agent = await this.getAgent(agentId);
    const profileId = (agent.profile_id as string) ?? "";
    const cdpWsBase = DEFAULT_CDP_BASE_URL.replace(/^https:/, "wss:");
    const cdpHttp = (agent.cdp_http as string) || (profileId ? `${DEFAULT_CDP_BASE_URL}/api/v1/cdp/${profileId}` : "");
    const cdpUrl  = (agent.cdp_url  as string) || (profileId ? `${cdpWsBase}/api/v1/cdp/${profileId}/ws/page/...` : "");
    if (!cdpHttp) throw new Error(`agent ${agentId} has no CDP URL — is it status=running? current status: ${agent.status ?? "unknown"}`);
    const snippets: Record<string, string> = {
      playwright_py: `import asyncio
import os
from playwright.async_api import async_playwright

CDP_URL = "${cdpHttp}"
API_KEY = os.environ["BROWSA_API_KEY"]

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.connect_over_cdp(CDP_URL, headers={"X-API-Key": API_KEY})
        context = browser.contexts[0]
        page = context.pages[0] if context.pages else await context.new_page()
        await page.goto("https://example.com")
        print(await page.title())
        await browser.close()

asyncio.run(main())
`,
      playwright_ts: `import { chromium } from "playwright";

const CDP_URL = "${cdpHttp}";
const API_KEY = process.env.BROWSA_API_KEY!;

const browser = await chromium.connectOverCDP(CDP_URL, { headers: { "X-API-Key": API_KEY } });
const context = browser.contexts()[0];
const page = context.pages()[0] ?? await context.newPage();
await page.goto("https://example.com");
console.log(await page.title());
await browser.close();
`,
      puppeteer_js: `import puppeteer from "puppeteer";

const CDP_URL = "${cdpHttp}";
const API_KEY = process.env.BROWSA_API_KEY;

const browser = await puppeteer.connect({ browserURL: CDP_URL, headers: { "X-API-Key": API_KEY } });
const page = await browser.newPage();
await page.goto("https://example.com");
console.log(await page.title());
await browser.disconnect();
`,
      curl: `# CDP HTTP endpoint (Playwright/Puppeteer call this for /json/version):
curl -H "X-API-Key: ${this.apiKey.slice(0, 14)}..." ${cdpHttp}/json/version

# Page-level CDP WebSocket (needs auth; for raw CDP clients, not Playwright/Puppeteer):
# ${cdpUrl}
`,
    };
    if (!(framework in snippets)) {
      throw new Error(`unknown framework "${framework}" — choose from ${Object.keys(snippets).join(", ")}`);
    }
    return { framework, cdp_http: cdpHttp, cdp_url: cdpUrl, snippet: snippets[framework] };
  }

  /**
   * A fresh CDP address (`cdp_http`) for a running browser: GET /v1/agents/{id}/cdp.
   * Retries network errors, 502/503/504 and 409 AGENT_NOT_RUNNING (the browser may
   * still be starting): 5 tries, waits 0.5 s doubling to 8 s with some jitter, about
   * 30 s at most. 401, 402, 404 and other 4xx are raised at once as the usual typed error.
   * Connect with the `X-API-Key` header, or use `connectPlaywright` / `connectPuppeteer`.
   */
  async cdpUrl(agentId: string, opts: CdpUrlOptions = {}): Promise<string> {
    const attempts = opts.attempts ?? 5;
    const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const started = Date.now();
    for (let i = 0; ; i++) {
      try {
        const r = await this.request<{ cdp_http?: string }>("GET", `/v1/agents/${encodeURIComponent(agentId)}/cdp`, { retries: 0 });
        if (!r || !r.cdp_http) throw new BrowsaError(`Phantom browser ${agentId} answered without a connect address`, { code: "NO_CDP_ADDRESS", status: 200 });
        return r.cdp_http;
      } catch (e: any) {
        const retryable = e instanceof BrowsaError && (e.status == null || [502, 503, 504].includes(e.status) || (e.status === 409 && e.code === "AGENT_NOT_RUNNING"));
        if (!retryable || i + 1 >= attempts || Date.now() - started > 30_000) throw e;
        await sleep(Math.min(8000, 500 * 2 ** i) * (1 - 0.25 * Math.random()));
      }
    }
  }

  /**
   * Attach Playwright to a running browser. Needs `playwright` installed. Returns the connected browser; the browser keeps running when you close it.
   * Chrome family: `chromium.connectOverCDP`. Firefox family (`engine: "firefox"`, the answer has `playwright_ws`): `firefox.connect`,
   * which needs the Playwright version the API pins (limits() `engine_features.firefox.playwright_version`, 1.62 now); a different
   * major.minor logs a warning, and if the connect then fails the error says so. `opts.playwright` replaces the installed module (tests).
   */
  async connectPlaywright(agentId: string, opts: CdpUrlOptions & { timeoutMs?: number; playwright?: any } = {}): Promise<any> {
    const pw = opts.playwright ?? await loadOptional(["playwright", "playwright-core"], "npm install playwright");
    const agent: any = await this.getAgent(agentId);
    const timeout = opts.timeoutMs ? { timeout: opts.timeoutMs } : {};
    if (agent?.engine !== "firefox" && !agent?.playwright_ws) {
      const url = await this.cdpUrl(agentId, opts);
      return pw.chromium.connectOverCDP(url, { headers: { "X-API-Key": this.apiKey }, ...timeout });
    }
    if (!agent.playwright_ws) throw new BrowsaError(`Firefox family browser ${agentId} has no playwright_ws yet (is it running?)`, { code: "NO_PLAYWRIGHT_WS", status: 200 });
    const pinned = await this.pinnedFirefoxPlaywright();
    const have = opts.playwright ? opts.playwright.version : await installedPlaywrightVersion();
    const mismatch = pinned && have && majorMinor(pinned) !== majorMinor(have) ? `Playwright ${have} is installed but the Firefox family needs ${majorMinor(pinned)}.x (npm install playwright@${majorMinor(pinned)})` : "";
    if (mismatch) console.warn(`browsa: ${mismatch}`);
    try {
      return await (pw.firefox ?? pw.default?.firefox).connect(agent.playwright_ws, { headers: { "X-API-Key": this.apiKey }, ...timeout });
    } catch (e: any) {
      if (mismatch) e.message = `${e.message} (${mismatch})`;
      throw e;
    }
  }

  // The Playwright version the API pins for the Firefox family, or undefined when it does not say.
  private async pinnedFirefoxPlaywright(): Promise<string | undefined> {
    try { return (await this.limits()).engine_features?.firefox?.playwright_version; } catch { return undefined; }
  }

  /** Attach Puppeteer (`puppeteer.connect`) to a running browser. Needs `puppeteer` or `puppeteer-core` installed. */
  async connectPuppeteer(agentId: string, opts: CdpUrlOptions = {}): Promise<any> {
    const mod = await loadOptional(["puppeteer", "puppeteer-core"], "npm install puppeteer");
    const pp = mod.default ?? mod;
    return this.puppeteerConnect(pp, await this.cdpUrl(agentId, opts));
  }

  // Puppeteer does not send the headers when it looks up the socket address, so look it up here.
  private async puppeteerConnect(pp: any, cdpHttp: string): Promise<any> {
    const headers = { "X-API-Key": this.apiKey };
    const r = await this.fetchImpl(`${cdpHttp.replace(/\/+$/, "")}/json/version`, { headers });
    const ws = ((await r.json()) as { webSocketDebuggerUrl?: string }).webSocketDebuggerUrl;
    if (!r.ok || !ws) throw new BrowsaError(`Phantom browser did not give a socket address (HTTP ${r.status})`, { status: r.status });
    return pp.connect({ browserWSEndpoint: ws, headers });
  }

  /**
   * Run `fn(browser)` and, when the connection is cut while the Phantom browser is
   * still running (a service restart closes it with code 1001, or a network blip),
   * fetch a fresh address, connect again and call `fn` again, up to `maxReconnects`
   * times (default 3). Returns what `fn` returns.
   *
   * `fn` starts again from its beginning on every reconnect. The browser itself was
   * never closed, so its pages are still open: take the existing page
   * (`browser.contexts()[0].pages()[0]`) instead of assuming a fresh one.
   *
   * It does not reconnect when the browser was stopped, expired or ran out of
   * credits: the error says why (`code` AGENT_NOT_RUNNING, `body.stop_reason`).
   * Errors thrown by `fn` while the connection is fine are passed on unchanged.
   */
  async withReconnect<T>(agentId: string, fn: (browser: any) => Promise<T>, opts: WithReconnectOptions = {}): Promise<T> {
    const max = opts.maxReconnects ?? 3;
    const headers = { "X-API-Key": this.apiKey };
    const connect = opts.connector ?? (async (url: string) => {
      if (opts.framework === "puppeteer") {
        const mod = await loadOptional(["puppeteer", "puppeteer-core"], "npm install puppeteer");
        return this.puppeteerConnect(mod.default ?? mod, url);
      }
      const pw = await loadOptional(["playwright", "playwright-core"], "npm install playwright");
      return pw.chromium.connectOverCDP(url, { headers });
    });
    for (let n = 0; ; n++) {
      // After a drop the host may be unreachable for a few seconds (a restart): retry the connect itself.
      let browser: any;
      for (let k = 0; ; k++) {
        try { browser = await connect(await this.cdpUrl(agentId, opts), headers); break; }
        catch (e: any) {
          if (n === 0) throw e;
          const gone = e instanceof BrowsaError && (e.status === 404 || e.code === "AGENT_NOT_RUNNING");
          if (gone) throw new BrowsaError(`Phantom browser ${agentId} is gone (closed or expired), so it was not reconnected. Open a new browser with createAgent().`, { code: "AGENT_NOT_RUNNING", status: 409 });
          if (e instanceof BrowsaError && e.status && e.status < 500) throw e;
          if (k + 1 >= (opts.attempts ?? 5)) {
            throw new BrowsaError(`Phantom browser ${agentId} is still running but could not be reached after ${k + 1} tries (${e?.message ?? e}). Check your network, then call withReconnect again.`, { code: "BROWSER_UNREACHABLE" });
          }
          await (opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))))(backoffMs(k));
        }
      }
      const dropped = new Promise<"dropped">((res) => browser.on("disconnected", () => res("dropped")));
      const run = fn(browser).then((v) => ({ ok: true as const, v }), (e) => ({ ok: false as const, e }));
      const first = await Promise.race([run, dropped]);
      if (first !== "dropped") {
        const connected = browser.isConnected ? browser.isConnected() : browser.connected;
        if (first.ok || connected) {
          try { await (browser.disconnect ? browser.disconnect() : browser.close()); } catch { /* already closed */ }
          if (first.ok) return first.v;
          throw first.e;
        }
      }
      // a stopped browser can be gone by now (404): that is a stop too
      const agent = await this.getAgent(agentId).catch((e) => { if (e instanceof NotFoundError) return { status: "closed", stop_reason: "stopped" } as Record<string, any>; throw e; });
      if (agent.status && agent.status !== "running") {
        const why = STOP_REASON_TEXT[agent.stop_reason as string] ?? `its status is ${agent.status}`;
        throw new BrowsaError(`Phantom browser ${agentId} is no longer running (${why}), so it was not reconnected`, {
          code: "AGENT_NOT_RUNNING", status: 409, body: { status: agent.status, stop_reason: agent.stop_reason ?? null },
        });
      }
      if (n >= max) {
        throw new BrowsaError(`The connection to Phantom browser ${agentId} was cut ${n + 1} times; gave up after ${max} reconnects. The browser is still running.`, { code: "RECONNECT_LIMIT" });
      }
    }
  }

  // ── API keys ──────────────────────────────────────────────────────────

  async mintKey(opts: { name: string }): Promise<Record<string, any>> {
    return this.request("POST", "/v1/keys", { body: { name: opts.name } });
  }

  async revokeKey(keyId: string): Promise<void> {
    await this.request("DELETE", `/v1/keys/${encodeURIComponent(keyId)}`);
  }

  /**
   * PUT /v1/keys/:id/budget — set this key's monthly spending limit in
   * credits (1 to 1000000), or `null` to remove it. Once the key's spend
   * this UTC month plus a new action's cost would go over it, new browsers,
   * sessions and tasks started with the key get 402 KEY_BUDGET_REACHED;
   * work already running may finish. listKeys() rows carry
   * monthly_budget_credits and spent_this_month.
   */
  async setKeyBudget(keyId: string, monthlyBudgetCredits: number | null): Promise<{
    id: string; monthly_budget_credits: number | null; spent_this_month: number; resets_at: string;
  }> {
    return this.request("PUT", `/v1/keys/${encodeURIComponent(keyId)}/budget`, {
      body: { monthly_budget_credits: monthlyBudgetCredits },
    });
  }

  async listTeam(): Promise<Record<string, any>> {
    return this.request("GET", "/v1/team/members");
  }

  // ── Saved profiles (/v1/profiles) ──────────────────────────────────────
  // A saved profile keeps its cookies, logins and fingerprint between
  // browsers. The older methods call the same thing an agent or an identity
  // (createAgent with persona, listIdentities, openSession); they still work.

  /**
   * POST /v1/profiles: create a saved profile and open its first browser.
   * Charges 10 credits ($1.00) now and 10 more every 30 days. `name` and
   * `notes` can be changed later with updateProfile().
   */
  async createProfile(opts: CreateProfileOptions = {}): Promise<Profile> {
    const { idempotencyKey, ...rest } = opts;
    const map: Record<string, string> = {
      osType: "os_type", ja3Profile: "ja3_profile", screenResolution: "screen_resolution",
      webrtcMode: "webrtc_mode", geolocationMode: "geolocation_mode", geolocationData: "geolocation_data",
      mediaDevicesMode: "media_devices_mode", portScanProtection: "port_scan_protection",
      proxyId: "proxy_id", idleTimeout: "idle_timeout", statusLabel: "status_label", storageMode: "storage_mode",
      matchExit: "match_exit", deviceMemory: "device_memory", fingerprintSeed: "fingerprint_seed", initialUrl: "initial_url", untilStopped: "until_stopped",
    };
    const body: Record<string, any> = {};
    for (const [k, v] of Object.entries(rest)) if (v != null) body[map[k] ?? k] = v;
    return this.request("POST", "/v1/profiles", {
      body, extraHeaders: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
    });
  }

  /** GET /v1/profiles: the workspace's saved profiles, newest first. Deleted ones only with `includeDeleted`; `tag`, `favorite`, `statusLabel`, `q` and `limit` narrow the list. */
  async listProfiles(opts: ListProfilesOptions = {}): Promise<Profile[]> {
    const r = await this.request<{ agents?: Profile[] }>("GET", "/v1/profiles", {
      query: {
        limit: opts.limit, include_deleted: opts.includeDeleted ? "true" : undefined, status: opts.status, state: opts.state,
        tag: opts.tag, favorite: opts.favorite == null ? undefined : String(opts.favorite),
        status_label: opts.statusLabel, q: opts.q, include: opts.includeDataUsed ? "data_used" : undefined,
      },
    });
    return r.agents || [];
  }

  /** GET /v1/limits: the workspace's limits, `engines` and what each engine supports (`engine_features`), and which optional `features` are on. Free. */
  async limits(): Promise<Limits> {
    return this.request("GET", "/v1/limits");
  }

  /** GET /v1/fingerprints/checks: what was measured on the live browser engine, per system, detector and exit. Included with browser usage. 404 where the fingerprint routes are not switched on, 503 NOT_CONFIGURED without an engine. */
  async fingerprintChecks(): Promise<FingerprintChecks> {
    return this.request("GET", "/v1/fingerprints/checks");
  }

  /** POST /v1/fingerprints/generate: 1 to 20 Linux fingerprints (`count`), reproducible by `seed`. Included with browser usage. */
  async generateFingerprints(opts: FingerprintOptions & { seed?: number; count?: number } = {}): Promise<GeneratedFingerprint[]> {
    const r = await this.request<{ fingerprints?: GeneratedFingerprint[] }>("POST", "/v1/fingerprints/generate", { body: { ...opts } });
    return r.fingerprints || [];
  }

  /** POST /v1/fingerprints/verified: one Linux fingerprint that passed in a real browser on the live engine, with its checks. 404 NO_VERIFIED_FINGERPRINT when none is verified yet. Included with browser usage. */
  async verifiedFingerprint(opts: FingerprintOptions = {}): Promise<VerifiedFingerprint> {
    return this.request("POST", "/v1/fingerprints/verified", { body: { ...opts } });
  }

  /**
   * POST /v1/profiles/{id}/identity/upgrade: a saved Windows profile made before
   * 2026-12-25 21:57 UTC wears the current Windows identity from its next launch
   * (`identity_upgrade_available` says when this succeeds). Cookies and settings stay.
   * Included with browser usage. 409 NOT_WINDOWS, NOT_CHROME_FAMILY, ALREADY_CURRENT or
   * SESSION_OPEN (close the browser first).
   */
  async upgradeProfileIdentity(profileId: string): Promise<IdentityUpgrade> {
    return this.request("POST", `/v1/profiles/${encodeURIComponent(profileId)}/identity/upgrade`);
  }

  /** GET /v1/profiles/tags: every tag on an existing saved profile, with how many profiles carry it, sorted by tag. */
  async profileTags(): Promise<ProfileTag[]> {
    const r = await this.request<{ tags?: ProfileTag[] }>("GET", "/v1/profiles/tags");
    return r.tags || [];
  }

  /**
   * POST /v1/profiles/bulk: one action on 1 to 50 saved profiles. `tag` and
   * `untag` need `tags`. `delete` moves to the trash where it is on; with
   * `permanent: true` it deletes for good. One result per id, in the order sent: a failure on
   * one id does not throw, check `ok`.
   */
  async bulkProfiles(ids: string[], action: ProfileBulkAction, opts: { tags?: string[]; permanent?: boolean } = {}): Promise<ProfileBulkResult[]> {
    const body: Record<string, any> = { ids, action };
    if (opts.tags !== undefined) body.tags = opts.tags;
    if (opts.permanent) body.permanent = true;
    const r = await this.request<{ results?: ProfileBulkResult[] }>("POST", "/v1/profiles/bulk", { body });
    return r.results || [];
  }

  /**
   * POST /v1/profiles/bulk, action "set_status": set the status label of 1 to
   * 50 saved profiles; null clears it. One result per id. For one profile,
   * updateProfile(id, { statusLabel }) does the same. Free.
   */
  async setProfileStatus(ids: string[], statusLabel: string | null): Promise<ProfileBulkResult[]> {
    const r = await this.request<{ results?: ProfileBulkResult[] }>("POST", "/v1/profiles/bulk", {
      body: { ids, action: "set_status", status_label: statusLabel },
    });
    return r.results || [];
  }

  /**
   * POST /v1/profiles/bulk, action "update": apply the same `settings` (the
   * fields of PATCH /v1/profiles/{id} as the API names them, for example
   * { timezone: "Europe/Berlin", tags: ["eu"] }) to 1 to 50 saved profiles.
   * Each is checked as a single update; `name` is refused. Free.
   */
  async bulkUpdateProfiles(ids: string[], settings: Record<string, any>): Promise<ProfileBulkResult[]> {
    const r = await this.request<{ results?: ProfileBulkResult[] }>("POST", "/v1/profiles/bulk", {
      body: { ids, action: "update", settings },
    });
    return r.results || [];
  }

  /**
   * POST /v1/profiles/bulk, action "open": open a browser on each saved
   * profile, at the price of openProfile(); one already open is answered as
   * it is, free. `maxBrowsers` is the most browsers this call may open, at
   * most the workspace's browser limit; more ids than that is 422
   * TOO_MANY_PROFILES and nothing opens. The API needs an Idempotency-Key:
   * pass `idempotencyKey` to make a retry safe; a random one is sent when you
   * leave it out.
   */
  async bulkOpenProfiles(ids: string[], opts: { maxBrowsers: number; idempotencyKey?: string }): Promise<ProfileBulkOpenResult> {
    return this.request("POST", "/v1/profiles/bulk", {
      body: { ids, action: "open", max_browsers: opts.maxBrowsers },
      extraHeaders: { "Idempotency-Key": opts.idempotencyKey || randomKey() },
    });
  }

  /**
   * POST /v1/profiles/bulk-create: 1 to 50 saved profiles from one template.
   * Names, proxies, free browser slots and the balance are checked before
   * anything is created or charged. Each profile costs what createProfile()
   * costs and is left closed. `complete` false means the run stopped early.
   */
  async bulkCreateProfiles(opts: BulkCreateProfilesOptions): Promise<ProfileBulkCreateResult> {
    const body: Record<string, any> = { count: opts.count };
    if (opts.fromProfileId !== undefined) body.from_profile_id = opts.fromProfileId;
    if (opts.settings !== undefined) body.settings = opts.settings;
    if (opts.proxyIds !== undefined) body.proxy_ids = opts.proxyIds;
    if (opts.namePattern !== undefined) body.name_pattern = opts.namePattern;
    if (opts.start !== undefined) body.start = opts.start;
    return this.request("POST", "/v1/profiles/bulk-create", {
      body, extraHeaders: { "Idempotency-Key": opts.idempotencyKey || randomKey() },
    });
  }

  /**
   * GET /v1/profiles/{id}/export: the profile as one document. It contains
   * live sign-ins: whoever holds it can use the accounts the profile is
   * signed in to, so store it like a password. It never holds the
   * fingerprint, a proxy's address or password, or secrets. The cookies come
   * from the open browser: with none open this is a ProfileError
   * NO_OPEN_SESSION, or pass `cookies: false` for the document without them.
   * Needs an API key without scopes or with the "profiles:write" scope.
   */
  async exportProfile(profileId: string, opts: { cookies?: boolean } = {}): Promise<ProfileDocument> {
    return this.request("GET", `/v1/profiles/${encodeURIComponent(profileId)}/export`, {
      query: { cookies: opts.cookies === false ? "skip" : undefined },
    });
  }

  /**
   * POST /v1/profiles/import: a new saved profile from the document
   * exportProfile() returned. Priced and checked as createProfile(), with a
   * new id and a new fingerprint; the document's cookies are set in its first
   * browser and the answer's `import` says what was set. A document from a
   * profile on a saved proxy or a proxy of your own does not carry that
   * proxy: pass `proxy` (null for none) or `proxyId`, else ProfileError
   * PROXY_NOT_COPYABLE.
   */
  async importProfile(document: ProfileDocument, opts: ImportProfileOptions = {}): Promise<Profile & { import?: { dropped_extensions: string[]; cookies: (Partial<CookieImportResult> & { error?: { code: string; message: string } }) | null } }> {
    const body: Record<string, any> = { document };
    if (opts.name !== undefined) body.name = opts.name;
    if (opts.proxy !== undefined) body.proxy = opts.proxy;
    if (opts.proxyId !== undefined) body.proxy_id = opts.proxyId;
    if (opts.persistSession !== undefined) body.persist_session = opts.persistSession;
    return this.request("POST", "/v1/profiles/import", {
      body, extraHeaders: opts.idempotencyKey ? { "Idempotency-Key": opts.idempotencyKey } : undefined,
    });
  }

  /** GET /v1/workspace/settings. */
  async workspaceSettings(): Promise<WorkspaceSettings> {
    return this.request("GET", "/v1/workspace/settings");
  }

  /** PUT /v1/workspace/settings. `require_proxy: true`: a browser or saved profile created or opened without a proxy is refused with 409 PROXY_REQUIRED and nothing is charged. */
  async setWorkspaceSettings(settings: WorkspaceSettings): Promise<WorkspaceSettings> {
    return this.request("PUT", "/v1/workspace/settings", { body: { require_proxy: settings.require_proxy } });
  }

  /**
   * POST /v1/proxies: save the settings of a proxy of your own (`name`,
   * `type`, `host`, `port` or `server`, `username`, `password`, `country`,
   * as the API names them) so `proxyId` can stand in for `proxy`.
   * `rotate_url` is your proxy provider's link that changes the exit
   * address; like the password it is stored encrypted and never returned
   * (the proxy shows `has_rotate_url`).
   */
  async createProxy(fields: Record<string, any>): Promise<Record<string, any>> {
    return this.request("POST", "/v1/proxies", { body: fields });
  }

  /** PATCH /v1/proxies/{id}: change the fields you pass. `rotate_url: ""` removes the rotation link. */
  async updateProxy(proxyId: string, fields: Record<string, any>): Promise<Record<string, any>> {
    return this.request("PATCH", `/v1/proxies/${encodeURIComponent(proxyId)}`, { body: fields });
  }

  /**
   * POST /v1/proxies/{id}/rotate: request the saved proxy's rotation link
   * once and check the proxy again. Once a minute per proxy (RateLimitError).
   * 409 NO_ROTATE_URL without a link, 422 PROXY_ROTATE_FAILED when the link
   * did not answer 2xx in time.
   */
  async rotateProxy(proxyId: string): Promise<ProxyRotation> {
    return this.request("POST", `/v1/proxies/${encodeURIComponent(proxyId)}/rotate`);
  }

  /**
   * POST /v1/profiles/{id}/clone: a new saved profile with the settings of
   * another (new fingerprint; no cookies or notes), with its first browser
   * open. Charged like createProfile() (10 credits). A source whose exit
   * cannot be copied is a ProfileError PROXY_NOT_COPYABLE unless you pass
   * `proxy` (null for none) or `proxyId`.
   */
  async cloneProfile(profileId: string, opts: CloneProfileOptions = {}): Promise<Profile> {
    const body: Record<string, any> = {};
    if (opts.name !== undefined) body.name = opts.name;
    if (opts.tags !== undefined) body.tags = opts.tags;
    if (opts.proxy !== undefined) body.proxy = opts.proxy;
    if (opts.proxyId !== undefined) body.proxy_id = opts.proxyId;
    return this.request("POST", `/v1/profiles/${encodeURIComponent(profileId)}/clone`, {
      body, extraHeaders: opts.idempotencyKey ? { "Idempotency-Key": opts.idempotencyKey } : undefined,
    });
  }

  /** GET /v1/profiles/{id}. A temporary browser's id is a NotFoundError. `includeDeleted` also reads a deleted profile. */
  async getProfile(profileId: string, opts: { includeDeleted?: boolean } = {}): Promise<Profile> {
    return this.request("GET", `/v1/profiles/${encodeURIComponent(profileId)}`, { query: { include_deleted: opts.includeDeleted ? "true" : undefined } });
  }

  /**
   * PATCH /v1/profiles/{id}: set any of `name`, `notes`, `tags` (replaces the
   * list; [] clears it) and `favorite`; a field left out stays, an empty string
   * clears name or notes. Free.
   *
   * Change location: `proxy` ({ network: "residential", country: "de" }, your
   * own proxy, or null for no proxy), `proxyId` (a saved proxy) or `country`
   * alone. Only while no browser is open (else ProfileError SESSION_OPEN:
   * closeProfile() first); it applies from the next openProfile(). The answer's
   * `exit_setting` shows the new choice.
   *
   * Change settings: `initialUrl`, `screenResolution`, `webrtcMode`,
   * `geolocationMode`, `geolocationData`, `mediaDevicesMode`,
   * `portScanProtection`, `cores`, `deviceMemory`, `captcha`, `timezone`, `languages`, `startup` and
   * `extensions`, on the same terms (SESSION_OPEN while a browser is open;
   * applies from the next openProfile()). `osType` can't be changed: the API
   * answers ProfileError SETTING_FIXED.
   *
   * `matchExit: true` or `resetLocation: true` (the same thing here) clears a
   * pinned timezone and languages so both follow the exit again; the answer
   * then carries `exit_check`. Where the exit check is switched on.
   */
  async updateProfile(profileId: string, opts: UpdateProfileOptions): Promise<Profile> {
    const body: Record<string, any> = {};
    if (opts.name !== undefined) body.name = opts.name;
    if (opts.notes !== undefined) body.notes = opts.notes;
    if (opts.tags !== undefined) body.tags = opts.tags;
    if (opts.favorite !== undefined) body.favorite = opts.favorite;
    if (opts.proxy !== undefined) body.proxy = opts.proxy;
    if (opts.proxyId !== undefined) body.proxy_id = opts.proxyId;
    if (opts.country !== undefined) body.country = opts.country;
    const settings: Record<string, string> = {
      initialUrl: "initial_url", screenResolution: "screen_resolution", webrtcMode: "webrtc_mode",
      geolocationMode: "geolocation_mode", geolocationData: "geolocation_data",
      mediaDevicesMode: "media_devices_mode", portScanProtection: "port_scan_protection",
      captcha: "captcha", timezone: "timezone", languages: "languages", startup: "startup", extensions: "extensions",
      statusLabel: "status_label", storageMode: "storage_mode", cores: "cores", deviceMemory: "device_memory",
      matchExit: "match_exit", resetLocation: "reset_location",
    };
    for (const [k, wire] of Object.entries(settings)) {
      const v = (opts as Record<string, unknown>)[k];
      if (v !== undefined) body[wire] = v;
    }
    return this.request("PATCH", `/v1/profiles/${encodeURIComponent(profileId)}`, { body });
  }

  /**
   * DELETE /v1/profiles/{id}. Where the trash is on, the profile moves to the
   * trash and the answer says until when restoreProfile() brings it back
   * (`purge_after`); elsewhere, and always with `permanent: true`, it is
   * deleted for good with its cookies and logins and nothing is returned.
   * To stop only the browser, use closeProfile().
   */
  async deleteProfile(profileId: string, opts: { permanent?: boolean } = {}): Promise<ProfileTrashed | undefined> {
    const r = await this.request<ProfileTrashed | undefined>("DELETE", `/v1/profiles/${encodeURIComponent(profileId)}`, {
      query: { permanent: opts.permanent ? "true" : undefined },
    });
    return r || undefined;
  }

  /** GET /v1/profiles?state=trashed: the saved profiles in the trash, each with `trashed_at` and `purge_after`. */
  async listTrashedProfiles(opts: { limit?: number } = {}): Promise<Profile[]> {
    const r = await this.request<{ agents?: Profile[] }>("GET", "/v1/profiles", { query: { state: "trashed", limit: opts.limit } });
    return r.agents || [];
  }

  /**
   * POST /v1/profiles/{id}/restore: take a saved profile back out of the
   * trash. 409 PROFILE_NOT_TRASHED when it is not there, 410 TRASH_EXPIRED
   * after `purge_after`.
   */
  async restoreProfile(profileId: string): Promise<ProfileRestored> {
    return this.request("POST", `/v1/profiles/${encodeURIComponent(profileId)}/restore`);
  }

  /**
   * GET /v1/agents/{id}/network: the requests a running browser's pages made,
   * oldest first, with masked addresses and header names only (no header
   * values, bodies or cookies). It records while a page-view session is
   * attached, that is after observe() or act(). `since` is the `next_cursor`
   * of the answer before; `limit` is 1 to 200 (default 100). Free.
   */
  async networkLog(agentId: string, opts: { since?: string; limit?: number } = {}): Promise<NetworkLog> {
    return this.request("GET", `/v1/agents/${encodeURIComponent(agentId)}/network`, { query: { since: opts.since, limit: opts.limit } });
  }

  /**
   * GET /v1/agents/{id}/network?format=har: the same log as a parsed HAR 1.2
   * document (start time, duration, method, masked address, query string,
   * status; header lists and cookies are empty). `limit` defaults to the
   * whole log (500). Free. Save it with `JSON.stringify(har)`.
   */
  async networkLogHar(agentId: string, opts: { limit?: number } = {}): Promise<HarLog> {
    const r = await this.request<HarLog | string>("GET", `/v1/agents/${encodeURIComponent(agentId)}/network`, { query: { format: "har", limit: opts.limit } });
    return typeof r === "string" ? JSON.parse(r) : r;
  }

  /**
   * POST /v1/agents/{id}/computer: one pixel-coordinate action for
   * computer-use models: screenshot, mouse_move, left_click, right_click,
   * double_click, drag, scroll, key, type, wait. `x`/`y` are viewport CSS
   * pixels; the screenshot is scaled by `screenshot.scale`, so convert a point
   * read off the image with toViewportPoint(). Free.
   *
   *   const s = await c.computer(id, "screenshot");
   *   const p = toViewportPoint({ x: 400, y: 200 }, s.screenshot!.scale);
   *   await c.computer(id, "left_click", p);
   */
  async computer(agentId: string, action: ComputerActionName, options: ComputerOptions = {}): Promise<ComputerResult> {
    return this.request("POST", `/v1/agents/${encodeURIComponent(agentId)}/computer`, {
      body: { action, ...options }, timeoutMs: 90_000,
    });
  }

  /**
   * POST /v1/profiles/{id}/sessions: open a browser on the profile, with its
   * cookies. $0.10 an hour, billed per minute; unused time is refunded when
   * it closes. If a browser is already open on the profile, this returns that
   * browser as it is (cost_usd "0.000") and charges nothing; `restart: true`
   * closes it and opens (and pays for) a new one. While a location change is
   * applied: ProfileError EXIT_CHANGING, retry in a few seconds.
   */
  async openProfile(profileId: string, opts: OpenProfileOptions = {}): Promise<Profile> {
    const body: Record<string, any> = {};
    if (opts.startUrl != null) body.initial_url = opts.startUrl;
    if (opts.country != null) body.country = opts.country;
    if (opts.ttl != null) body.ttl = opts.ttl;
    if (opts.untilStopped) body.until_stopped = true;
    if (opts.idleTimeout != null) body.idle_timeout = opts.idleTimeout;
    if (opts.restart) body.restart = true;
    return this.request("POST", `/v1/profiles/${encodeURIComponent(profileId)}/sessions`, {
      body, extraHeaders: opts.idempotencyKey ? { "Idempotency-Key": opts.idempotencyKey } : undefined,
    });
  }

  /** DELETE /v1/profiles/{id}/sessions: stop the open browser and save its cookies; the profile stays. Nothing open is not an error. */
  async closeProfile(profileId: string): Promise<ProfileClosed> {
    return this.request("DELETE", `/v1/profiles/${encodeURIComponent(profileId)}/sessions`);
  }

  /** GET /v1/profiles/{id}/sessions: the profile's browser sessions (history), newest first. */
  async profileRuns(profileId: string, opts: { limit?: number } = {}): Promise<{ sessions: ProfileRun[]; total: number }> {
    const r = await this.request<{ sessions?: ProfileRun[]; total?: number }>(
      "GET", `/v1/profiles/${encodeURIComponent(profileId)}/sessions`, { query: { limit: opts.limit } });
    return { sessions: r.sessions ?? [], total: r.total ?? (r.sessions ?? []).length };
  }

  /** POST /v1/profiles/{id}/live: a single-use Phantom Live link to the profile's open browser. Open one first (openProfile) or it is a 409 NO_OPEN_SESSION. */
  async profileLive(profileId: string, opts: LiveLinkOptions = {}): Promise<LiveLink> {
    const body: Record<string, unknown> = {};
    if (opts.scope != null) body.scope = opts.scope;
    if (opts.ttlSeconds != null) body.ttl_seconds = opts.ttlSeconds;
    if (opts.jobId != null) body.job_id = opts.jobId;
    return this.request<LiveLink>("POST", `/v1/profiles/${encodeURIComponent(profileId)}/live`, { body });
  }

  /** POST /v1/profiles/{id}/captcha/solve: solveCaptcha() on the profile's open browser. No open session is a 409 AGENT_NOT_RUNNING; an id that is not a profile of this workspace is a 404. */
  async solveProfileCaptcha(profileId: string, opts: { type?: CaptchaSolveType } = {}): Promise<CaptchaSolveResult> {
    return this.request<CaptchaSolveResult>("POST", `/v1/profiles/${encodeURIComponent(profileId)}/captcha/solve`, {
      body: opts.type != null ? { type: opts.type } : {}, timeoutMs: 180_000,
    });
  }

  /**
   * GET /v1/profiles/{id}/cookies: the cookies of the browser open on the
   * profile. `domain` keeps that domain and its subdomains. Needs an open
   * browser (ProfileError NO_OPEN_SESSION).
   */
  async profileCookies(profileId: string, opts: { domain?: string } = {}): Promise<{ cookies: Cookie[]; count: number }> {
    const r = await this.request<{ cookies?: Cookie[]; count?: number }>(
      "GET", `/v1/profiles/${encodeURIComponent(profileId)}/cookies`, { query: { domain: opts.domain } });
    const cookies = r.cookies ?? [];
    return { cookies, count: r.count ?? cookies.length };
  }

  /**
   * POST /v1/profiles/{id}/cookies: set cookies in the browser open on the
   * profile. Pass a list of cookies (this API's shape or a browser cookie
   * export) or the text of a cookies.txt file (Netscape format). Cookies that
   * can't be used are listed in `skipped`; the others are set. At most 5000
   * cookies and 4 MB. Needs an open browser (ProfileError NO_OPEN_SESSION).
   *
   * Where the API reads any common format: an object is sent as it is (a
   * storageState `{ cookies, origins }`), and a string with `format: "header"`
   * (a Cookie header, with `domain` for its site) or `format: "auto"` (told
   * apart by content) is sent as that; a string without `format` stays a
   * cookies.txt. `persistSession: true` keeps cookies without an expiry for
   * 30 days. The answer then also has `format`, `repaired` and, for a
   * storageState, `ignored`.
   */
  async importProfileCookies(
    profileId: string,
    cookies: Cookie[] | Record<string, any>[] | Record<string, any> | string,
    opts: { format?: "netscape" | "header" | "auto"; domain?: string; persistSession?: boolean } = {},
  ): Promise<CookieImportResult> {
    const body: Record<string, any> = typeof cookies === "string" ? { format: opts.format ?? "netscape", text: cookies }
      : Array.isArray(cookies) ? { cookies } : { ...cookies };
    if (opts.domain !== undefined) body.domain = opts.domain;
    if (opts.persistSession !== undefined) body.persist_session = opts.persistSession;
    const r = await this.request<Partial<CookieImportResult>>("POST", `/v1/profiles/${encodeURIComponent(profileId)}/cookies`, { body });
    const out: CookieImportResult = { imported: r.imported ?? 0, skipped: r.skipped ?? [] };
    if (r.adjusted !== undefined) out.adjusted = r.adjusted;
    if (r.repaired !== undefined) out.repaired = r.repaired;
    if (r.format !== undefined) out.format = r.format;
    if (r.ignored !== undefined) out.ignored = r.ignored;
    return out;
  }

  /** GET /v1/extensions: the workspace's extension library (at most 20). */
  async listExtensions(): Promise<Extension[]> {
    const r = await this.request<{ extensions?: Extension[] }>("GET", "/v1/extensions");
    return r.extensions || [];
  }

  /**
   * POST /v1/extensions: add an extension to the library, from the Chrome Web
   * Store (`{ storeUrl }`) or as a zip (`{ file }`, a Blob or File, at most
   * 20 MB). Attach it to a profile with updateProfile(id, { extensions }).
   */
  async addExtension(opts: { storeUrl: string } | { file: Blob; filename?: string }): Promise<Extension> {
    if ("storeUrl" in opts) {
      return this.request("POST", "/v1/extensions", { body: { store_url: opts.storeUrl } });
    }
    const form = new FormData();
    form.append("file", opts.file, opts.filename ?? (opts.file as File).name ?? "extension.zip");
    return this.request("POST", "/v1/extensions", { form });
  }

  /** DELETE /v1/extensions/{id}: removes it from the library and from every profile it was attached to. */
  async deleteExtension(extensionId: string): Promise<void> {
    await this.request("DELETE", `/v1/extensions/${encodeURIComponent(extensionId)}`);
  }

  /**
   * GET /v1/agents: every browser, saved profiles and recent temporary
   * ones. An older name: listProfiles() lists only the saved profiles.
   */
  async listIdentities(): Promise<Array<Record<string, any>>> {
    const r = await this.request<{ agents?: any[] }>("GET", "/v1/agents");
    return r.agents || [];
  }
}

