// Run a task on a page that shows a captcha. Agent tasks solve the supported
// captcha types inside the browser's own session; the list is at https://browsa.io/captcha
// Pass the URL of a page that has one.
import { Client } from "browsa";

const url = process.argv[2];
if (!url) {
  console.error("Usage: node --env-file=.env index.mjs <url of a page with a captcha>");
  process.exit(1);
}

const client = new Client(); // reads BROWSA_API_KEY
const job = await client.runTask({
  task: `Open ${url}. If a captcha appears, get past it. Then return the page title.`,
  llm: "browsa",
  initialUrl: url,
  maxSteps: 15,
  maxCredits: 20,
  onProgress: (j) => { if (j.liveUrl) console.log("watch live:", j.liveUrl); },
});

console.log("status:", job.status, "| outcome:", job.outcome);
console.log("result:", job.finalResult);
