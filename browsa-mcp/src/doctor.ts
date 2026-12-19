// `browsa-mcp --doctor`: one line per check, OK or FAIL with the fix. The key is never printed in full.
// Same checks and wording as `browsa doctor` in the browsa package, over plain fetch.

export interface DoctorOptions { apiKey?: string; baseUrl: string; browser?: boolean; fetch?: typeof fetch }
export interface DoctorResult { lines: string[]; failed: boolean }

const KEYS_URL = "https://app.browsa.io/dashboard/keys";
const mask = (k: string) => `...${k.slice(-4)}`;

export async function runDoctor(o: DoctorOptions): Promise<DoctorResult> {
  const lines: string[] = [];
  let failed = false;
  const ok = (name: string, note = "") => lines.push(`OK    ${name}${note ? `: ${note}` : ""}`);
  const fail = (name: string, fix: string) => { failed = true; lines.push(`FAIL  ${name}: ${fix}`); };
  const f = o.fetch ?? fetch;
  const base = o.baseUrl.replace(/\/+$/, "");
  const key = (o.apiKey ?? "").trim();
  const h = { "X-API-Key": key, Accept: "application/json" };

  if (!key) fail("API key", `BROWSA_API_KEY is not set. Create a key at ${KEYS_URL}, add it to this server's env, then restart it.`);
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
    const r = await f(`${base}/v1/limits`, { headers: h, signal: AbortSignal.timeout(15_000) });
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
    else if (s.available <= 0) fail("browser slots", `all ${s.limit} are in use. Close one (the close tool, or "browsa browser stop <id>") or wait for one to expire.`);
    else ok("browser slots", `${s.available} free of ${s.limit}`);
  }

  if (o.browser && limits) {
    let id: string | undefined;
    try {
      const r = await f(`${base}/v1/agents`, {
        method: "POST", headers: { ...h, "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ ttl: "5m" }), signal: AbortSignal.timeout(60_000),
      });
      const a: any = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`${a.code ? a.code + ": " : ""}${a.error ?? `HTTP ${r.status}`}`);
      id = a.id ?? a.agent_id;
      if (!id) throw new Error("the answer had no browser id");
      ok("create browser", id);
      const cdp = String(a.cdp_http ?? "").replace(/\/+$/, "");
      if (!cdp) throw new Error("the answer had no connect address");
      const v = await f(`${cdp}/json/version`, { headers: { "X-API-Key": key }, signal: AbortSignal.timeout(15_000) });
      const j: any = v.ok ? await v.json().catch(() => ({})) : {};
      if (j.webSocketDebuggerUrl) ok("CDP handshake", "the browser answered on its debug port");
      else fail("CDP handshake", `the browser did not answer (HTTP ${v.status}). Your network may block the connection to ${new URL(cdp).host}.`);
    } catch (e: any) {
      fail(id ? "CDP handshake" : "create browser", `${e?.message ?? e}${id ? "" : '. If this was a timeout the browser may exist: list your browsers in the dashboard.'}`);
    }
    if (id) {
      try {
        const r = await f(`${base}/v1/agents/${encodeURIComponent(id)}`, { method: "DELETE", headers: h, signal: AbortSignal.timeout(30_000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        ok("close browser", id);
      } catch (e: any) {
        fail("close browser", `${id} may still be running and charging: close it in the dashboard. (${e?.message ?? e})`);
      }
    }
  }
  return { lines, failed };
}
