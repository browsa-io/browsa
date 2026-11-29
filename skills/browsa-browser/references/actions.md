# Actions for `browsa browser act`

One JSON object per call. Single-quote it in the shell.

| Action | Fields |
|---|---|
| `click` | `id`, or `role` and `name`, or `x` and `y`; optional `double`, `right` |
| `type` | `id`, `text`; optional `clear`, `submit` (presses Enter) |
| `press` | `keys`: `Enter`, `Control+A`, `Tab Tab Enter` |
| `select` | `id`, `option` (text or value) |
| `check`, `uncheck`, `hover` | `id` |
| `scroll` | `dy` (pixels), or `to` (`top`, `bottom`), or `id` |
| `navigate` | `url` |
| `back`, `forward`, `reload` | none |
| `wait` | `ms`, or `for` (`text` with `text`, `id-gone` with `id`, `url-change`); optional `timeout`, at most 30 seconds |
| `upload` | `id`, `files` (paths on the browser's machine) |
| `dialog` | `accept`, optional `text`; answers a JavaScript dialog |

## Reading the answer

`status` is `ok`, `failed` (with a reason), `blocked`, `challenge` or `stale`. The HTTP call
succeeds in all of these, so always read `status`.

In the change list, `~` is changed, `+` added, `-` removed. After a navigation or scroll,
the answer carries a fresh page view.

## Examples

```bash
npx -y browsa browser act <id> '{"action":"click","role":"button","name":"Continue"}'
npx -y browsa browser act <id> '{"action":"wait","for":"text","text":"Welcome","timeout":10}'
npx -y browsa browser act <id> '{"action":"scroll","to":"bottom"}'
```
