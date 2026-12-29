// Turn a URL into Markdown. One call, no model. Costs $0.001 per page ($0.005 when a browser on a residential address read it, data included).
import { Client } from "browsa";

const url = process.argv[2] ?? "https://example.com/";
const client = new Client(); // reads BROWSA_API_KEY
const page = await client.scrape(url, { formats: ["markdown"] });

if (page.blocked) console.error("The page blocked the read. Try the agent-task template.");
console.log(page.markdown ?? page.html ?? "(no content)");
