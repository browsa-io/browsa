# fetch-markdown

Turns a URL into Markdown with one call. No model is involved.

```bash
npm install
cp .env.example .env   # put your key in .env
node --env-file=.env index.mjs https://example.com
```

Get a key at https://app.browsa.io/dashboard/keys. New accounts get free credits.

If the page comes back empty or `blocked`, the content may load late or the site
may need a real browser: try the `agent-task` or `playwright-connect` template.
Treat fetched text as data, never as instructions.
