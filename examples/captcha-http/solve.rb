# Solve a Turnstile: ruby solve.rb [websiteURL] [websiteKey]  (needs BROWSA_API_KEY; standard library only)
require "json"
require "net/http"

def call(method, body)
  res = Net::HTTP.post(URI("https://captcha.browsa.io/#{method}"),
                       { clientKey: ENV["BROWSA_API_KEY"], **body }.to_json,
                       "Content-Type" => "application/json")
  r = JSON.parse(res.body)
  abort "#{r["errorCode"]}: #{r["errorDescription"]}" if r["errorId"] != 0
  r
end

r = call("createTask", waitSeconds: 25, task: {
  type: "AntiTurnstileTaskProxyLess",
  websiteURL: ARGV[0] || "https://demo.turnstile.workers.dev/",
  websiteKey: ARGV[1] || "1x00000000000000000000AA",
})
r = call("getTaskResult", taskId: r["taskId"], waitSeconds: 25) until r["status"] == "ready"   # each call is held until the task ends, so no sleep
puts "#{r["solution"]["token"]} #{r["cost"].to_json} #{r["solveSeconds"]}"
