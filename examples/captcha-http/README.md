# Captcha API over plain HTTP

The Turnstile call of the captcha page's Python tab, in five more languages, standard library only. Each file reads `BROWSA_API_KEY`; the optional arguments are the page URL and the site key (defaults are placeholders). The site's captcha page shows these files.

| File | Run |
|---|---|
| `solve.php` | `php solve.php https://example.com/login 0x4AAAAAAA...` |
| `Solve.java` | `java Solve.java https://example.com/login 0x4AAAAAAA...` |
| `solve.cs` | `dotnet new console -o solve-cs && cp solve.cs solve-cs/Program.cs && dotnet run --project solve-cs -- https://example.com/login 0x4AAAAAAA...` (.NET 8) |
| `solve.go` | `go run solve.go https://example.com/login 0x4AAAAAAA...` |
| `solve.rb` | `ruby solve.rb https://example.com/login 0x4AAAAAAA...` |
