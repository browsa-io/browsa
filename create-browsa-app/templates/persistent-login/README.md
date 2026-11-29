# persistent-login

Keeps a saved login. The first run creates a persistent identity (50 credits),
writes its id to `identity.json`, prints a live link for you to sign in by hand,
then closes the session. Every later run opens a new session on the same
identity (1 credit an hour), so you stay signed in.

```bash
npm install
cp .env.example .env   # put your key in .env
node --env-file=.env index.mjs https://example.com
```

The script ends a session with `DELETE /v1/agents/{id}/sessions`, which saves the
cookies and keeps the identity.
