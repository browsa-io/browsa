// Save a PNG screenshot of a page. Costs $0.001 per page ($0.005 when a browser on a residential address read it, data included).
import { writeFileSync } from "node:fs";
import { Client } from "browsa";

const url = process.argv[2] ?? "https://example.com/";
const out = process.argv[3] ?? "screenshot.png";
const client = new Client(); // reads BROWSA_API_KEY
const shot = await client.screenshot(url, { fullPage: true });

writeFileSync(out, Buffer.from(shot.screenshot_png_b64, "base64"));
console.log(`saved ${out}`);
