// Run a task once while recording it, save the recording as a recipe, then replay it.
// A replay costs the same credits as the task it was recorded from; a failed replay is free.
import { Client } from "browsa";

const client = new Client(); // reads BROWSA_API_KEY

// 1. Run the task once and record it.
const job = await client.runTask({
  task: "Open https://example.com and return the text of the main heading.",
  llm: "browsa",
  initialUrl: "https://example.com/",
  maxSteps: 8,
  recordRecipe: true,
});
console.log("recorded run:", job.status, "|", job.outcome, "|", job.finalResult);
if (job.outcome === "failed") process.exit(1);

// 2. Save it. Recipe names use lowercase letters, digits and dashes.
const recipe = await client.createRecipe({ fromJobId: job.id, name: `heading-${Date.now()}` });
console.log("recipe:", recipe.id);

// 3. Replay it. No model is involved when nothing on the page changed.
const run = await client.runRecipe(recipe.id, { params: {}, wait: 60 });
console.log("replay:", run.status, run.errorCode ?? "", JSON.stringify(run.output));
