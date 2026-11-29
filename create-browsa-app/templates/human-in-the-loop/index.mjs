// Start a browser, hand it to a person through a live link, then read what they did.
import { createInterface } from "node:readline/promises";
import { Client } from "browsa";

const client = new Client(); // reads BROWSA_API_KEY
const agent = await client.createAgent({ ttl: "15m", initial_url: process.argv[2] ?? "https://example.com/" });

try {
  // "control" lets the person click and type. The link opens once.
  const link = await client.createLiveLink(agent.id, { scope: "control", ttlSeconds: 900 });
  console.log("Open this link, do your part, then come back:\n", link.live_url);

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  await rl.question("Press Enter when done. ");
  rl.close();

  const view = await client.observe(agent.id);
  console.log("page:", view.title, view.url);
  console.log(view.text);
} finally {
  await client.destroyAgent(agent.id);
  console.log("browser stopped");
}
