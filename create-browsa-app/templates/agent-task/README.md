# agent-task

Describes a task in plain language; an agent runs it in a cloud browser and
returns the result.

```bash
npm install
cp .env.example .env   # put your key in .env
node --env-file=.env index.mjs "Open https://example.com and return the heading"
```

`status: completed` with `outcome: failed` means the agent finished but could not
do the task; `result` says what stopped it. `maxCredits` caps the spend.
Options such as `outputSchema` and `allowedDomains` are in the SDK README.
