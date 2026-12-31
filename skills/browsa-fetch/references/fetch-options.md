# browsa fetch options

```bash
npx -y browsa fetch <url> [--format markdown|html|text] [--wait-ms N] [--scroll N] [--out FILE] [--json]
```

## Examples

```bash
# Markdown to the terminal
npx -y browsa fetch "https://example.com" --format markdown

# A slow page: wait 5 seconds for late content
npx -y browsa fetch "https://example.com/app" --format markdown --wait-ms 5000

# An endless list: scroll 5 windows (0-20) before the read
npx -y browsa fetch "https://example.com/feed" --format markdown --scroll 5

# Save to a file, then read only what you need
npx -y browsa fetch "https://example.com/long" --format markdown --out long.md

# Structured result for a script
npx -y browsa fetch "https://example.com" --json
```

## Choosing --wait-ms

- Start with no flag.
- If content is missing, try 3000, then 8000. Do not go beyond that: switch to `browsa-browser` instead.

## Reading a `--json` result

Look at the status and blocked fields before you read the content. A page that is
blocked or empty is a failed fetch, not "no match".

## Credits

Every page read uses credits. Check the balance with `npx -y browsa credits` if the
user asks, and do not fetch the same page repeatedly.
