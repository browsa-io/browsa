# parallel-browsers

Opens one browser per URL at the same time, reads each page title and stops
every browser.

```bash
npm install
cp .env.example .env   # put your key in .env
node --env-file=.env index.mjs https://example.com https://example.org
```

A workspace has 6 browser slots (a running browser takes one). The script caps
itself at 4 URLs so other work still fits. A browser that cannot start is
reported for that URL only.
