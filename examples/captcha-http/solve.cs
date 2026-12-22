// Solve a Turnstile: dotnet run -- [websiteURL] [websiteKey]  (Program.cs of a .NET 8 console project; needs BROWSA_API_KEY)
using System.Net.Http.Json;
using System.Text.Json;

var http = new HttpClient { BaseAddress = new Uri("https://captcha.browsa.io"), Timeout = TimeSpan.FromSeconds(40) };
var key = Environment.GetEnvironmentVariable("BROWSA_API_KEY");

async Task<JsonElement> Call(string method, Dictionary<string, object?> body)
{
    body["clientKey"] = key;
    var res = await http.PostAsJsonAsync(method, body);
    var r = await res.Content.ReadFromJsonAsync<JsonElement>();
    if (r.GetProperty("errorId").GetInt32() != 0)
    {
        Console.Error.WriteLine($"{r.GetProperty("errorCode")}: {r.GetProperty("errorDescription")}");
        Environment.Exit(1);
    }
    return r;
}

var r = await Call("createTask", new() {
    ["waitSeconds"] = 25,
    ["task"] = new {
        type = "AntiTurnstileTaskProxyLess",
        websiteURL = args.ElementAtOrDefault(0) ?? "https://demo.turnstile.workers.dev/",
        websiteKey = args.ElementAtOrDefault(1) ?? "1x00000000000000000000AA",
    },
});
while (r.GetProperty("status").GetString() != "ready")   // each call is held until the task ends, so no sleep
    r = await Call("getTaskResult", new() { ["taskId"] = r.GetProperty("taskId").GetString(), ["waitSeconds"] = 25 });
Console.WriteLine($"{r.GetProperty("solution").GetProperty("token")} {r.GetProperty("cost")} {r.GetProperty("solveSeconds")}");
