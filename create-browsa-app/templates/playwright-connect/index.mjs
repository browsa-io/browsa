// Start a Phantom cloud browser, connect Playwright over CDP, then always stop it.
// The browser is billed per minute ($0.10 an hour), so the finally block matters.
import { Client } from "browsa";
import { chromium } from "playwright";

const apiKey = process.env.BROWSA_API_KEY;
const client = new Client({ apiKey });
const agent = await client.createAgent({ ttl: "10m" });

try {
  const browser = await chromium.connectOverCDP(agent.cdp_http, { headers: { "X-API-Key": apiKey } });
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto(process.argv[2] ?? "https://example.com/");
  console.log("title:", await page.title());
  console.log("watch live:", agent.live_url);
} finally {
  await client.destroyAgent(agent.id);
  console.log("browser stopped");
}
