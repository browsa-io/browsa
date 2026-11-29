# screenshot

Saves a full-page PNG of a URL.

```bash
npm install
cp .env.example .env   # put your key in .env
node --env-file=.env index.mjs https://example.com shot.png
```

Arguments: the URL, then the output file name (default `screenshot.png`).
