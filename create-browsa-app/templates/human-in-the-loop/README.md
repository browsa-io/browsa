# human-in-the-loop

Starts a browser and prints a live link. A person opens it, does the part a
program should not (a login, a check, an approval) and presses Enter. The
script then reads the page and stops the browser.

```bash
npm install
cp .env.example .env   # put your key in .env
node --env-file=.env index.mjs https://example.com
```

Each live link opens once. Make a new one with `createLiveLink` if it is used up.
