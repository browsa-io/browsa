// A persistent identity keeps its cookies between sessions. The first run creates
// one and hands it to you to sign in; later runs open a new session on it.
// A session is ended with DELETE /v1/agents/{id}/sessions, which keeps the identity.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Client } from "browsa";

const client = new Client(); // reads BROWSA_API_KEY
const base = process.env.BROWSA_BASE_URL ?? "https://browsa.io";
const url = process.argv[2] ?? "https://example.com/";
const FILE = "identity.json";

let id;
let session;
if (existsSync(FILE)) {
  id = JSON.parse(readFileSync(FILE, "utf8")).id;
  session = await client.openSession(id, { ttl: "15m" }); // 1 credit an hour
  console.log("opened a new session on", id);
} else {
  // Creating an identity costs 50 credits, then 50 every 30 days.
  session = await client.createAgent({ mode: "persistent", persona: "saved-login", ttl: "15m", initial_url: url });
  id = session.id;
  writeFileSync(FILE, JSON.stringify({ id }, null, 2) + "\n");
  console.log("created identity", id, "and saved its id in", FILE);
}

try {
  if (session.live_url) {
    console.log("Sign in here if you need to (the link opens once):\n", session.live_url);
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    await rl.question("Press Enter when done. ");
    rl.close();
  }
  const view = await client.observe(id);
  console.log("page:", view.title, view.url);
} finally {
  // End the session, save the cookies and keep the identity.
  const res = await fetch(`${base}/v1/agents/${encodeURIComponent(id)}/sessions`, {
    method: "DELETE",
    headers: { "X-API-Key": process.env.BROWSA_API_KEY ?? "" },
  });
  console.log(res.ok ? "session closed, identity kept" : `could not close the session (HTTP ${res.status})`);
}
