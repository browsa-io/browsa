// Solve a Turnstile: go run solve.go [websiteURL] [websiteKey]  (needs BROWSA_API_KEY; standard library only)
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
)

func call(method string, body map[string]any) map[string]any {
	body["clientKey"] = os.Getenv("BROWSA_API_KEY")
	b, _ := json.Marshal(body)
	res, err := http.Post("https://captcha.browsa.io/"+method, "application/json", bytes.NewReader(b))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	defer res.Body.Close()
	var r map[string]any
	json.NewDecoder(res.Body).Decode(&r)
	if r["errorId"] != 0.0 {
		fmt.Fprintf(os.Stderr, "%v: %v\n", r["errorCode"], r["errorDescription"])
		os.Exit(1)
	}
	return r
}

func main() {
	arg := func(i int, def string) string {
		if len(os.Args) > i {
			return os.Args[i]
		}
		return def
	}
	r := call("createTask", map[string]any{"waitSeconds": 25, "task": map[string]any{
		"type": "AntiTurnstileTaskProxyLess", "websiteURL": arg(1, "https://demo.turnstile.workers.dev/"), "websiteKey": arg(2, "1x00000000000000000000AA")}})
	for r["status"] != "ready" { // each call is held until the task ends, so no sleep
		r = call("getTaskResult", map[string]any{"taskId": r["taskId"], "waitSeconds": 25})
	}
	fmt.Println(r["solution"].(map[string]any)["token"], r["cost"], r["solveSeconds"])
}
