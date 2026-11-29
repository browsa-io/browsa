# playwright-connect

Starts a cloud browser, drives it with Playwright over CDP, then stops it.

```bash
npm install
cp .env.example .env   # put your key in .env
node --env-file=.env index.mjs https://example.com
```

You do not need to download Playwright's own browsers: the browser runs in
Browsa's cloud and Playwright only connects to it.

The `finally` block stops the browser even when your code throws. Keep it.
