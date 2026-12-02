# create-browsa-app

Start a Browsa project with one command.

```bash
npx create-browsa-app my-app --template fetch-markdown
cd my-app && npm install
cp .env.example .env   # put your BROWSA_API_KEY in .env
npm start
```

Get a key at https://app.browsa.io/dashboard/keys. New accounts get $3 of free credits after email verification, no card. A captcha Browsa solves is charged per solve; pass `captcha: "off"` when you create a browser to turn that off.

`npx create-browsa-app --list` prints the templates. With no `--template`, a
terminal shows a numbered list and a script uses `fetch-markdown`.

| Template | What it does |
|---|---|
| `fetch-markdown` | URL to Markdown |
| `webpage-to-json` | Extract data from a page with a schema |
| `screenshot` | Save a PNG of a page |
| `playwright-connect` | Start a browser, connect Playwright over CDP, stop it |
| `agent-task` | Run a task in plain language |
| `human-in-the-loop` | Hand the browser to a person with a live link |
| `parallel-browsers` | Several browsers at once |
| `captcha` | A task on a page with a captcha |
| `persistent-login` | Keep a saved login across runs, ending sessions without deleting the identity |
| `replay` | Run a task once, then replay it |

Each template is one `index.mjs` and a short README. The command refuses to
write into a folder that already has files in it.

MIT. https://browsa.io
