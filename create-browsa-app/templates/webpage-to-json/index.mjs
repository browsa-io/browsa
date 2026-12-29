// Extract structured JSON from a page with a JSON Schema. Costs $0.001 per page ($0.005 when a browser on a residential address read it, data included).
// Set ANTHROPIC_API_KEY to have the extraction model run on your own key.
// Without it you get the page text and your schema back, for a model of your own.
import { Client } from "browsa";

const url = process.argv[2] ?? "https://books.toscrape.com/";
const schema = {
  type: "object",
  properties: {
    books: {
      type: "array",
      items: {
        type: "object",
        properties: { title: { type: "string" }, price: { type: "string" } },
        required: ["title", "price"],
      },
    },
  },
  required: ["books"],
};

const client = new Client(); // reads BROWSA_API_KEY
const llmKey = process.env.ANTHROPIC_API_KEY;
const result = await client.extract(url, { schema, ...(llmKey ? { llm_api_key: llmKey } : {}) });

if (result.data) console.log(JSON.stringify(result.data, null, 2));
else console.log("No model key given. Page text for your own model:\n", String(result.text ?? "").slice(0, 500));
