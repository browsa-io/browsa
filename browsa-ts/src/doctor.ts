// `browsa doctor`: one line per check, OK or FAIL with the fix. The key is never printed in full.
import { Client, BrowsaError } from "./index";

export interface DoctorOptions {
  apiKey?: string;
  baseUrl?: string;
  /** Also create one browser, check the CDP handshake and close it. Costs credits. */
  browser?: boolean;
  fetch?: typeof globalThis.fetch;
}
export interface DoctorResult { lines: string[]; failed: boolean }

const KEYS_URL = "https://app.browsa.io/dashboard/keys";
const mask = (k: string) => `...${k.slice(-4)}`;

export async function runDoctor(o: DoctorOptions): Promise<DoctorResult> {
  const lines: string[] = [];
  let failed = false;
  const ok = (name: string, note = "") => lines.push(`OK    ${name}${note ? `: ${note}` : ""}`);
  const fail = (name: string, fix: string) => { failed = true; lines.push(`FAIL  ${name}: ${fix}`); };
  const f = o.fetch ?? globalThis.fetch;
  const base = (o.baseUrl || process.env.BROWSA_BASE_URL || "https://browsa.io").replace(/\/+$/, "");
  const key = (o.apiKey ?? process.env.BROWSA_API_KEY ?? "").trim();

  if (!key) fail("API key", `BROWSA_API_KEY is not set. Create a key at ${KEYS_URL} and export it.`);
  else if (!/^agt_[A-Za-z0-9_]{8,}$/.test(key)) fail("API key", `the key (ends ${mask(key)}) does not look right: it starts with agt_ and has no spaces. Copy it again from ${KEYS_URL}.`);
  else ok("API key", `present, ends ${mask(key)}`);

  const t0 = Date.now();
  try {
    const r = await f(`${base}/v1/health`, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) fail("API reachable", `${base} answered HTTP ${r.status}. Check status.browsa.io, or BROWSA_BASE_URL if you set one.`);
    else ok("API reachable", `${base}, ${Date.now() - t0} ms`);
  } catch (e: any) {
    fail("API reachable", `no answer from ${base} (${e?.message ?? e}). Check your network, proxy or firewall.`);
  }

  if (!key) return { lines, failed: true };
  let limits: any;
  try {
    const r = await f(`${base}/v1/limits`, { headers: { "X-API-Key": key, Accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
    if (r.status === 401 || r.status === 403) fail("key valid", `the API refused the key (HTTP ${r.status}). It may be revoked or from another workspace: create a new one at ${KEYS_URL}.`);
    else if (!r.ok) fail("key valid", `could not check: HTTP ${r.status}. Try again in a minute.`);
    else { limits = await r.json().catch(() => ({})); ok("key valid"); }
  } catch (e: any) {
    fail("key valid", `could not check (${e?.message ?? e}). Fix the reachability problem above first.`);
  }
  if (limits) {
    const bal = limits.credits?.balance; // GET /v1/limits nests it under credits
    if (typeof bal !== "number") fail("credits", "the API did not report a balance. Check the dashboard.");
    else if (bal <= 0) fail("credits", "the balance is 0. Add credits at https://app.browsa.io/dashboard/billing.");
    else ok("credits", `${bal} left`);
    const s = limits.browser_slots;
    if (!s || typeof s.available !== "number") fail("browser slots", "the API did not report slots. Check the dashboard.");
    else if (s.available <= 0) fail("browser slots", `all ${s.limit} are in use. Stop one ("browsa browser list", then "browsa browser stop <id>") or wait for one to expire.`);
    else ok("browser slots", `${s.available} free of ${s.limit}`);
  }

  if (o.browser && limits) {
    const c = new Client({ apiKey: key, baseUrl: base, fetch: f, createTimeoutMs: 60_000 });
    let id: string | undefined;
    try {
      const r = await c.createAgent({ ttl: "5m" });
      id = (r.id ?? r.agent_id) as string | undefined;
      if (!id) throw new Error("the answer had no browser id");
      ok("create browser", id);
      const cdp = r.cdp_http ?? (await c.cdpUrl(id));
      const v = await f(`${String(cdp).replace(/\/+$/, "")}/json/version`, { headers: { "X-API-Key": key }, signal: AbortSignal.timeout(15_000) });
      const j: any = v.ok ? await v.json().catch(() => ({})) : {};
      if (j.webSocketDebuggerUrl) ok("CDP handshake", "the browser answered on its debug port");
      else fail("CDP handshake", `the browser did not answer (HTTP ${v.status}). Your network may block the connection to ${new URL(String(cdp)).host}.`);
    } catch (e: any) {
      fail(id ? "CDP handshake" : "create browser", `${e instanceof BrowsaError && e.code ? `${e.code}: ` : ""}${e?.message ?? e}`);
    }
    if (id) {
      try { await c.destroyAgent(id); ok("close browser", id); }
      catch (e: any) { fail("close browser", `${id} may still be running and charging: stop it with "browsa browser stop ${id}". (${e?.message ?? e})`); }
    }
  }
  return { lines, failed };
}
