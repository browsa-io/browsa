// A saved profile keeps its cookies between sessions. The first run creates
// one and hands it to you to sign in; later runs open a new session on it.
// closeProfile() ends a session, saves the cookies and keeps the profile.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Client } from "browsa";

const client = new Client(); // reads BROWSA_API_KEY
const url = process.argv[2] ?? "https://example.com/";
const FILE = "identity.json";

let id;
let session;
if (existsSync(FILE)) {
  id = JSON.parse(readFileSync(FILE, "utf8")).id;
  session = await client.openProfile(id, { ttl: "15m" }); // $0.10 an hour, billed per minute
  console.log("opened a new session on", id);
} else {
  // A saved profile costs 10 credits ($1.00) when created, then 10 every 30 days.
  session = await client.createProfile({ name: "saved-login", ttl: "15m", initialUrl: url });
  id = session.id;
  writeFileSync(FILE, JSON.stringify({ id }, null, 2) + "\n");
  console.log("created profile", id, "and saved its id in", FILE);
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
  // End the session, save the cookies and keep the profile.
  await client.closeProfile(id);
  console.log("session closed, profile kept");
}
