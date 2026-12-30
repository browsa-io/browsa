<p align="center">
  <a href="https://browsa.io"><img src="https://browsa.io/browsa-logo-lockup.png" alt="Browsa" width="340"></a>
</p>

# Browsa

[Browsa](https://browsa.io) gives AI agents real cloud browsers that can work around the clock: open pages, click, type, sign in, solve captchas and bring back data. Every browser is Phantom, Browsa's own browser. This repository holds the SDKs, the MCP server and the framework integrations.

[![CI](https://github.com/browsa-io/browsa/actions/workflows/ci.yml/badge.svg)](https://github.com/browsa-io/browsa/actions/workflows/ci.yml)
[![PyPI](https://img.shields.io/pypi/v/browsa?label=PyPI%20browsa)](https://pypi.org/project/browsa/)
[![npm browsa](https://img.shields.io/npm/v/browsa?label=npm%20browsa)](https://www.npmjs.com/package/browsa)
[![npm @browsa/mcp](https://img.shields.io/npm/v/@browsa/mcp?label=npm%20%40browsa%2Fmcp)](https://www.npmjs.com/package/@browsa/mcp)
[![browsa-io/browsa MCP server](https://glama.ai/mcp/servers/browsa-io/browsa/badges/score.svg)](https://glama.ai/mcp/servers/browsa-io/browsa)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

<p align="center">
  <img src="docs/ecosystem.png" alt="How Browsa fits together: your AI agent or app comes in through the SDKs, the MCP server, the integrations, the REST API or the dashboard; Browsa runs agent tasks, scrapes, robots, your own Playwright or Puppeteer code and the captcha API; all of it runs on Phantom browsers in the cloud, which reach the websites." width="900">
</p>

**You need a Browsa API key.** Create one at [app.browsa.io/dashboard/keys](https://app.browsa.io/dashboard/keys) and set it as `BROWSA_API_KEY`. New accounts get $1 of free credits after email verification, no card.

## Packages

| Package | Install | Published | Source |
|---|---|---|---|
| Python SDK | `pip install browsa` | [![PyPI](https://img.shields.io/pypi/v/browsa?label=PyPI)](https://pypi.org/project/browsa/) | [`browsa-python`](browsa-python) |
| TypeScript SDK and CLI | `npm install browsa` | [![npm](https://img.shields.io/npm/v/browsa?label=npm)](https://www.npmjs.com/package/browsa) | [`browsa-ts`](browsa-ts) |
| MCP server | `npx -y @browsa/mcp` | [![npm](https://img.shields.io/npm/v/@browsa/mcp?label=npm)](https://www.npmjs.com/package/@browsa/mcp) | [`browsa-mcp`](browsa-mcp) |

## Quick start

Python:

```python
from browsa import Client

c = Client()  # reads BROWSA_API_KEY
job = c.run_task(task="Return the top 3 Hacker News stories as JSON", llm="browsa")
print(job.outcome, job.final_result)
```

TypeScript (save as `quickstart.mjs`, run with `node quickstart.mjs`):

```ts
import { Client } from "browsa";

const c = new Client(); // reads BROWSA_API_KEY
const job = await c.runTask({ task: "Return the top 3 Hacker News stories as JSON", llm: "browsa" });
console.log(job.outcome, job.finalResult);
```

MCP (Claude Desktop, Cursor, VS Code and other MCP clients; replace the key):

```json
{
  "mcpServers": {
    "browsa": {
      "command": "npx",
      "args": ["-y", "@browsa/mcp"],
      "env": { "BROWSA_API_KEY": "agt_live_..." }
    }
  }
}
```

`llm="browsa"` is a hosted model: no LLM key needed. That task costs about 8 credits; [pricing](https://browsa.io/pricing) has the formula. More to paste and run, each with its cost: [`examples/`](examples).

## Integrations

| Integration | Install | Published | Source |
|---|---|---|---|
| LangChain tools and document loader | `pip install langchain-browsa` | [![PyPI](https://img.shields.io/pypi/v/langchain-browsa?label=PyPI)](https://pypi.org/project/langchain-browsa/) | [`integrations/langchain-browsa`](integrations/langchain-browsa) |
| CrewAI tools | `pip install crewai-browsa` | [![PyPI](https://img.shields.io/pypi/v/crewai-browsa?label=PyPI)](https://pypi.org/project/crewai-browsa/) | [`integrations/crewai-browsa`](integrations/crewai-browsa) |
| n8n community node | `npm install n8n-nodes-browsa` | [![npm](https://img.shields.io/npm/v/n8n-nodes-browsa?label=npm)](https://www.npmjs.com/package/n8n-nodes-browsa) | [`integrations/n8n-nodes-browsa`](integrations/n8n-nodes-browsa) |
| capbench, the captcha benchmark behind [browsa.io/captcha](https://browsa.io/captcha) | run from source | not on a registry | [`capbench`](capbench) |

## The ecosystem

Everything below is live and uses the same API key and the same credits.

| Part | What it does | Where |
|---|---|---|
| **Phantom browsers** | Cloud browsers your agent drives with Playwright or Puppeteer, or through the API. Two families (Chrome and Firefox). Each browser has its own fingerprint and can show up as Windows, macOS, Linux or an Android phone. | [browsa.io/phantom](https://browsa.io/phantom) |
| **Long browsers** | A browser can stay open up to 24 hours, or until you stop it. | [Docs](https://browsa.io/docs) |
| **Saved profiles** | Logins, cookies and storage kept between runs. Clone, import and export. | [Docs](https://browsa.io/docs) |
| **Phantom Live** | Watch a running browser and take the mouse yourself, from a single-use link. | [browsa.io/live](https://browsa.io/live) |
| **Agent tasks** | Describe the job in words, get JSON back. A hosted model is included, or bring your own key. | [Docs](https://browsa.io/docs) |
| **Scrape** | One call returns a page as Markdown, JSON, a screenshot or a PDF. Batch and crawl too. $0.001 a page, blocked pages are free. | [browsa.io/scrape](https://browsa.io/scrape) |
| **Robots and replays** | Save a finished job as a robot, then run it on rows of input, on a schedule or from the API. | [browsa.io/replays](https://browsa.io/replays) |
| **Captcha solving** | Solved inside the browser during a task, or through the captcha API and a Chrome and Firefox extension. | [browsa.io/captcha](https://browsa.io/captcha) |
| **Proxies** | Built-in datacenter and residential addresses in 210 countries. Your own proxy is free to use. | [Pricing](https://browsa.io/pricing) |
| **Secrets** | A vault for the passwords an agent needs, so they never sit in a prompt. | [Docs](https://browsa.io/docs) |
| **Detect tool** | A free page that shows what bot detection sees in any browser. No account. | [browsa.io/detect](https://browsa.io/detect) |
| **Playground** | Try a scrape in the browser without an account. | [browsa.io/playground](https://browsa.io/playground) |

## Measured, with the misses

We publish what we measured, the date, and what failed.

- **Bot-protected pages:** 78 of 86 attempts passed on 43 protected pages (2 tries each, default settings, 2026-12-29), median 5.7 s. The 8 misses are listed by site on [browsa.io/scrape](https://browsa.io/scrape).
- **Captchas:** 57 types on the live list. Each row on [browsa.io/captcha](https://browsa.io/captcha) shows its solve count out of tries, its median time and its price; live data at [captcha.browsa.io/types](https://captcha.browsa.io/types).
- **Fingerprint and other checks:** [browsa.io/benchmarks](https://browsa.io/benchmarks).
- **Uptime:** [browsa.io/status](https://browsa.io/status).

## More open source from Browsa

| Repository | What it is |
|---|---|
| [ghostwright](https://github.com/browsa-io/ghostwright) | Teach your coding agent a website task once; it stays a tool that replays with zero model calls. MCP server and TypeScript SDK. |
| [open-shopping-agent](https://github.com/browsa-io/open-shopping-agent) | A shopping agent that compares stores, fills the carts and never buys without your OK. |
| [captcha-solver](https://github.com/browsa-io/captcha-solver) | The Chrome and Firefox extension that solves the captcha in front of you, using your Browsa API key. |

## Links

[Docs](https://browsa.io/docs) · [MCP guide](https://browsa.io/guides/mcp-server) · [Pricing](https://browsa.io/pricing) · [Status](https://browsa.io/status) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · support@browsa.io

## License

[MIT](LICENSE)
