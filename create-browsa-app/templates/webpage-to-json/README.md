# webpage-to-json

Extracts data from a page into JSON that matches a schema. Edit `schema` in
`index.mjs` to describe what you want.

```bash
npm install
cp .env.example .env   # put your key in .env
node --env-file=.env index.mjs https://books.toscrape.com/
```

The extraction model runs on your own key: add `ANTHROPIC_API_KEY` to `.env`.
Without it the call returns the page text and your schema instead of `data`.

An empty `books` array means the schema found no match. A thrown error means the
call failed. Report those two cases separately.
