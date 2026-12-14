// Live proof that withReconnect survives a cut connection. Not part of any test suite or CI.
// Signs in, mints a temporary API key (never printed), starts ONE temporary browser (captcha off),
// runs the TypeScript, Puppeteer and Python proofs, then closes the browser and deletes the key, even on failure.
// Needs: ~/.config/browsa/browsa-login.txt, BROWSA_LOGIN_EMAIL, a built SDK (npm run build in sdks/browsa-ts).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startPassthrough } from "./passthrough.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const { Client, BrowsaError } = await import(path.join(here, "../../browsa-ts/dist/index.js"));
const PY = process.env.PY_VENV_PYTHON || path.join(here, "../../browsa-python/.venv/bin/python");

const API = "https://app.browsa.io/api/v1";
const email = process.env.BROWSA_LOGIN_EMAIL;
if (!email) throw new Error("set BROWSA_LOGIN_EMAIL");
const password = fs.readFileSync(path.join(os.homedir(), ".config/browsa/browsa-login.txt"), "utf8").trim().split("\n").pop().trim();

const results = [];
const step = (name, ok, ms, extra = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ms != null ? `  (${ms} ms)` : ""}${extra ? "  " + extra : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const si = await (await fetch(`${API}/auth/signin`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) })).json();
  if (!si.token) throw new Error("sign-in failed");
  const auth = { Authorization: `Bearer ${si.token}`, "Content-Type": "application/json" };
  const key = await (await fetch(`${API}/agents-proxy/keys`, { method: "POST", headers: auth, body: JSON.stringify({ name: "reconnect-live-temp" }) })).json();
  if (!key.secret) throw new Error("could not mint a temporary key");
  let agentId = null, proxy = null, client = null;
  try {
    // The SDK's fetch is wrapped so the connect address points at the local pass-through.
    let origin = null;
    const wrapped = async (url, init) => {
      const r = await fetch(url, init);
      if (!String(url).endsWith("/cdp") || !r.ok || !proxy) return r;
      const j = await r.json();
      const o = new URL(j.cdp_http);
      if (!origin) { origin = o.origin; proxy = await startPassthrough(origin); }
      j.cdp_http = j.cdp_http.replace(o.origin, proxy.origin);
      return new Response(JSON.stringify(j), { status: 200, headers: { "content-type": "application/json" } });
    };
    proxy = {}; // placeholder: the real pass-through starts on the first /cdp answer, once the host is known
    client = new Client({ apiKey: key.secret, fetch: wrapped });

    const agent = await client.createAgent({ ttl: "10m", captcha: "off" });
    agentId = agent.id;
    console.log(`browser ${agentId} started`);
    await sleep(2000);

    // 1. first attach
    let t = Date.now();
    const browser = await client.connectPlaywright(agentId);
    const attachMs = Date.now() - t;
    const ctx = browser.contexts()[0];
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    await page.goto("https://example.com", { waitUntil: "domcontentloaded" });
    await page.evaluate(() => { window.name = "kept"; });
    step("attach with connectPlaywright", true, attachMs);

    // 1b. Puppeteer on the same browser
    try {
      t = Date.now();
      const pb = await client.connectPuppeteer(agentId);
      const pages = await pb.pages();
      const name = await pages.find((p) => p.url().includes("example.com"))?.evaluate(() => window.name);
      await pb.disconnect();
      step("attach with connectPuppeteer, same page, window.name === 'kept'", name === "kept", Date.now() - t, `saw ${JSON.stringify(name)}`);
    } catch (e) { step("connectPuppeteer", false, null, e.message.split("\n")[0]); }
    await browser.close();

    // 2. cut the connection from outside the SDK, restart the pass-through, withReconnect recovers
    let calls = 0, cutAt = 0, secondStart = 0, seen = null;
    t = Date.now();
    const out = await client.withReconnect(agentId, async (b) => {
      calls++;
      const c = b.contexts()[0];
      const p = c.pages().find((x) => x.url().includes("example.com")) ?? c.pages()[0];
      if (calls === 1) {
        setTimeout(async () => { cutAt = Date.now(); proxy.cut(); await sleep(1500); await proxy.restart(); }, 1000);
        await p.waitForTimeout(30_000); // throws when the socket is cut
        return "not cut";
      }
      secondStart = Date.now();
      seen = await p.evaluate(() => window.name);
      return "finished";
    }, { maxReconnects: 3 });
    step("cut connection, withReconnect reconnects and finishes", out === "finished" && calls === 2, secondStart - cutAt, `fn calls ${calls}`);
    step("same page still open, window.name === 'kept'", seen === "kept", null, `saw ${JSON.stringify(seen)}`);

    // 3. Python proof, same browser
    const py = await runPython(key.secret, agentId, origin);
    step("Python connect_playwright + with_reconnect proof", py === 0, null, py === 0 ? "" : `exit ${py}`);

    // 4. stop the browser through the API: no retry, typed error
    let calls2 = 0, stopAt = 0;
    t = Date.now();
    try {
      await client.withReconnect(agentId, async (b) => {
        calls2++;
        setTimeout(async () => { stopAt = Date.now(); await client.destroyAgent(agentId); agentId = null; }, 800);
        await b.contexts()[0].pages()[0].waitForTimeout(30_000);
      });
      step("stopped browser ends with the typed error", false, null, "no error");
    } catch (e) {
      step("stopped browser ends with the typed error, no retry", e instanceof BrowsaError && e.code === "AGENT_NOT_RUNNING" && calls2 === 1, Date.now() - stopAt, `${e.code}: ${e.message}`);
    }
  } finally {
    if (agentId && client) { try { await client.destroyAgent(agentId); console.log("browser closed"); } catch (e) { console.log("close failed: " + e.message); } }
    proxy?.close?.();
    const d = await fetch(`${API}/agents-proxy/keys/${key.id}`, { method: "DELETE", headers: auth });
    console.log(`temporary key deleted: ${d.status}`);
  }
}

function runPython(apiKey, agentId, origin) {
  return new Promise((resolve) => {
    const c = spawn(PY, [path.join(here, "proof.py")], { stdio: "inherit", env: { ...process.env, BROWSA_API_KEY: apiKey, BROWSA_AGENT_ID: agentId, BROWSA_CDP_ORIGIN: origin, REPO_SDK: path.join(here, "../../browsa-python") } });
    c.on("exit", (code) => resolve(code ?? 1));
  });
}

try { await main(); } catch (e) { console.log("ERROR " + e.message); results.push(false); }
console.log(results.every(Boolean) ? "ALL PASS" : "SOME FAILED");
process.exit(results.every(Boolean) ? 0 : 1);
