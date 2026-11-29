# replay

Runs a task once while recording it, saves the recording as a recipe, then
replays the recipe.

```bash
npm install
cp .env.example .env   # put your key in .env
node --env-file=.env index.mjs
```

A replay that cannot finish ends with a typed error such as `site_changed` or
`blocked`; the script prints it. Edit the task in `index.mjs` to record your own.
Each run saves a new recipe: delete old ones in the dashboard.
