# Playwright over CDP

Install in a scratch folder: `npm install browsa playwright`. You do not need Playwright's
own browser downloads; the browser runs in Browsa's cloud.

```js
import { Client } from "browsa";
import { chromium } from "playwright";

const apiKey = process.env.BROWSA_API_KEY;
const client = new Client({ apiKey });
const agent = await client.createAgent({ ttl: "10m" });
try {
  const browser = await chromium.connectOverCDP(agent.cdp_http, { headers: { "X-API-Key": apiKey } });
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto("https://example.com");
  console.log(await page.title());
} finally {
  await client.destroyAgent(agent.id);
}
```

Notes:
- Pass `cdp_http` to Playwright. Do not use `cdp_url` as a browser WebSocket endpoint: it is one page's socket.
- Puppeteer: use `puppeteer-core` with `browserURL: agent.cdp_http` and the same header.
- The `finally` stops the browser even on errors. Keep it.
- A live view link for a person: `client.createLiveLink(agent.id, { scope: "control" })`.
