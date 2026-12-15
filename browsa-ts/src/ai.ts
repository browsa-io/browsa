// Vercel AI SDK tools for Browsa. `ai` and `zod` are optional peer deps: only this entry imports them.
import { tool } from "ai";
import { z } from "zod";
import type { Client, PageAction, ComputerActionName } from "./index";

export interface BrowsaToolsOptions {
  /** Passed to createBrowser (ttl, country, ...). Default ttl "15m". */
  browser?: Record<string, any>;
}

export function browsaTools(client: Client, options: BrowsaToolsOptions = {}) {
  const browserId = z.string().describe("Browser id returned by createBrowser");
  return {
    scrape: tool({
      description: "Fetch a web page in a Phantom browser and return its content.",
      inputSchema: z.object({ url: z.string().url() }),
      execute: ({ url }) => client.scrape(url),
    }),
    extract: tool({
      description: "Open a page in a Phantom browser and extract named fields from it.",
      inputSchema: z.object({
        url: z.string().url(),
        fields: z.record(z.string(), z.string()).describe("Field name to what it means, e.g. { price: 'the item price' }"),
      }),
      execute: ({ url, fields }) =>
        client.extract(url, {
          prompt: `Extract: ${Object.entries(fields).map(([k, v]) => `${k} (${v})`).join("; ")}`,
          schema: { type: "object", properties: Object.fromEntries(Object.keys(fields).map((k) => [k, { type: "string" }])) },
        }),
    }),
    createBrowser: tool({
      description: "Start a Phantom browser session. Returns its id; pass it to observe, act and stopBrowser.",
      inputSchema: z.object({}),
      execute: () => client.createAgent({ ttl: "15m", ...options.browser }),
    }),
    observe: tool({
      description: "List what is on the current page of a browser, with element ids to use in act.",
      inputSchema: z.object({ browserId, scope: z.enum(["viewport", "page"]).optional() }),
      execute: ({ browserId, scope }) => client.observe(browserId, scope ? { scope } : {}),
    }),
    act: tool({
      description: "Do one action in a browser: click, type, press, select, scroll, navigate, wait. Target an element by id from observe.",
      inputSchema: z.object({
        browserId,
        action: z.object({ action: z.string() }).passthrough().describe("e.g. { action: 'click', id: 14 } or { action: 'navigate', url: '...' }"),
      }),
      execute: ({ browserId, action }) => client.act(browserId, action as unknown as PageAction),
    }),
    computer: tool({
      description:
        "Do one pixel-coordinate action in a Phantom browser, for models that work from screenshots: screenshot, mouse_move, left_click, right_click, double_click, drag, scroll, key, type, wait. x and y are viewport pixels; the screenshot is scaled by screenshot.scale, so divide a point read off the image by scale before sending it.",
      inputSchema: z.object({
        browserId,
        action: z.enum(["screenshot", "mouse_move", "left_click", "right_click", "double_click", "drag", "scroll", "key", "type", "wait"]),
        x: z.number().optional(),
        y: z.number().optional(),
        to_x: z.number().optional().describe("drag: end point"),
        to_y: z.number().optional(),
        delta_x: z.number().optional().describe("scroll: wheel delta in pixels"),
        delta_y: z.number().optional(),
        key: z.string().optional().describe("key: e.g. Enter, ctrl+a"),
        text: z.string().optional().describe("type: the text"),
        ms: z.number().int().max(30000).optional().describe("wait: milliseconds"),
        screenshot_after: z.boolean().optional(),
        space: z.enum(["viewport", "screenshot"]).optional().describe("what x, y, to_x, to_y mean; default viewport"),
      }),
      execute: ({ browserId, action, ...options }) => client.computer(browserId, action as ComputerActionName, options),
    }),
    stopBrowser: tool({
      description: "Stop a browser session and release it.",
      inputSchema: z.object({ browserId }),
      execute: async ({ browserId }) => {
        await client.destroyAgent(browserId);
        return { stopped: true };
      },
    }),
  };
}
