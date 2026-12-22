<?php
// Solve a Turnstile: php solve.php [websiteURL] [websiteKey]  (needs BROWSA_API_KEY; no extensions, no packages)
function call(string $method, array $body): array {
    $body["clientKey"] = getenv("BROWSA_API_KEY");
    $ctx = stream_context_create(["http" => [
        "method" => "POST", "header" => "Content-Type: application/json", "timeout" => 40,
        "content" => json_encode($body), "ignore_errors" => true,
    ]]);
    $r = json_decode(file_get_contents("https://captcha.browsa.io/$method", false, $ctx), true);
    if (!$r || $r["errorId"]) {
        fwrite(STDERR, ($r["errorCode"] ?? "ERROR") . ": " . ($r["errorDescription"] ?? "no answer") . "\n");
        exit(1);
    }
    return $r;
}

$r = call("createTask", ["waitSeconds" => 25, "task" => [
    "type" => "AntiTurnstileTaskProxyLess",
    "websiteURL" => $argv[1] ?? "https://demo.turnstile.workers.dev/",
    "websiteKey" => $argv[2] ?? "1x00000000000000000000AA",
]]);
while ($r["status"] !== "ready") {   // each call is held until the task ends, so no sleep
    $r = call("getTaskResult", ["taskId" => $r["taskId"], "waitSeconds" => 25]);
}
echo $r["solution"]["token"], " ", json_encode($r["cost"]), " ", $r["solveSeconds"], "\n";
