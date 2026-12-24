# persistent-login

Keeps a saved login. The first run creates a saved profile (10 credits, $1.00),
writes its id to `identity.json`, prints a live link for you to sign in by hand,
then closes the session. Every later run opens a new session on the same
profile ($0.10 an hour), so you stay signed in.

```bash
npm install
cp .env.example .env   # put your key in .env
node --env-file=.env index.mjs https://example.com
```

The script ends a session with `closeProfile()`, which saves the cookies and keeps
the profile.
