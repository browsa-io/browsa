// Run one agent task on Browsa's hosted model (no model key needed).
// Edit the task, or pass your own as the first argument.
import { Client } from "browsa";

const task = process.argv[2] ?? "Open https://news.ycombinator.com and return the title of the first story.";
const client = new Client(); // reads BROWSA_API_KEY
const job = await client.runTask({
  task,
  llm: "browsa",
  maxSteps: 10,
  maxCredits: 15, // the most this task may charge
  onProgress: (j) => { if (j.liveUrl) console.log("watch live:", j.liveUrl); },
});

// status says the run ended; outcome says how it ended.
console.log("status:", job.status, "| outcome:", job.outcome);
console.log("result:", job.finalResult);
