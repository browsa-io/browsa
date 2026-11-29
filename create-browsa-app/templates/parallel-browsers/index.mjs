// Read several pages at once, one browser each. A workspace has 6 browser slots,
// so this keeps at most 4 running (default 3) and stops every one when done.
import { Client } from "browsa";

const MAX = 4;
const urls = (process.argv.length > 2
  ? process.argv.slice(2)
  : ["https://example.com/", "https://example.org/", "https://example.net/"]).slice(0, MAX);

const client = new Client(); // reads BROWSA_API_KEY

async function read(url) {
  const agent = await client.createAgent({ ttl: "5m" });
  try {
    await client.act(agent.id, { action: "navigate", url });
    const view = await client.observe(agent.id);
    return { url, title: view.title };
  } finally {
    await client.destroyAgent(agent.id);
  }
}

const results = await Promise.allSettled(urls.map(read));
results.forEach((r, i) =>
  console.log(urls[i], r.status === "fulfilled" ? r.value.title : `failed: ${r.reason?.message ?? r.reason}`));
