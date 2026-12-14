# Live proof: reconnect survives a cut connection

Not part of the test suites and not run in CI. It starts one temporary Phantom browser (`captcha: "off"`) in the workspace you sign in to, runs the proofs, closes the browser and deletes its temporary key, even on failure.

What it does: attaches with `connectPlaywright`, opens a page and sets `window.name = "kept"`, attaches once with `connectPuppeteer`, then cuts the connection from outside the SDK (the SDK talks to a local pass-through, `passthrough.mjs`, whose sockets the script destroys mid-run). `withReconnect` must reconnect, find the same page still open and finish. `proof.py` does the same with `connect_playwright` and `with_reconnect`. Last, the browser is stopped through the API and `withReconnect` must end with the typed `AGENT_NOT_RUNNING` error without retrying.

Setup (once): `npm run build` in `sdks/browsa-ts`; link `playwright`, `playwright-core` and `puppeteer-core` into `sdks/browsa-ts/node_modules` (git-ignored) from any install; `pip install playwright` in `sdks/browsa-python/.venv` (no browser download: it only connects).

Run: `BROWSA_LOGIN_EMAIL=you@example.com node run.mjs`. The password is read from `~/.config/browsa/browsa-login.txt`. Nothing secret is printed. If the workspace has no free browser slot it stops at once; try again later.
