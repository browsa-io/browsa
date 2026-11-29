# captcha

Runs an agent task on a page that shows a captcha. The agent solves the
supported types inside the browser's session. Check the types at
https://browsa.io/captcha.

```bash
npm install
cp .env.example .env   # put your key in .env
node --env-file=.env index.mjs <url of a page with a captcha>
```

Solving is free for a first set of tries, then included with any credit pack,
with a fair-use limit. An unsupported captcha ends the task with
`outcome: failed`; `result` says where it stopped.
