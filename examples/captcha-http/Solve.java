// Solve a Turnstile: java Solve.java [websiteURL] [websiteKey]  (needs BROWSA_API_KEY; Java 11+, no packages)
import java.net.URI;
import java.net.http.*;
import java.util.regex.*;

public class Solve {
    // No JSON library: the request is a format string and the few fields we need are read with regexes.
    static String field(String json, String pattern) {
        Matcher m = Pattern.compile("\"" + pattern).matcher(json);
        return m.find() ? m.group(1) : null;
    }
    static String str(String json, String name) { return field(json, name + "\":\\s*\"((?:[^\"\\\\]|\\\\.)*)\""); }

    static String call(String method, String body) throws Exception {
        var req = HttpRequest.newBuilder(URI.create("https://captcha.browsa.io/" + method))
            .header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(body)).build();
        String r = HttpClient.newHttpClient().send(req, HttpResponse.BodyHandlers.ofString()).body();
        if (!"0".equals(field(r, "errorId\":\\s*(\\d+)"))) {
            System.err.println(str(r, "errorCode") + ": " + str(r, "errorDescription"));
            System.exit(1);
        }
        return r;
    }

    public static void main(String[] args) throws Exception {
        String key = System.getenv("BROWSA_API_KEY");
        String url = args.length > 0 ? args[0] : "https://demo.turnstile.workers.dev/";
        String siteKey = args.length > 1 ? args[1] : "1x00000000000000000000AA";
        String r = call("createTask", String.format(
            "{\"clientKey\":\"%s\",\"waitSeconds\":25,\"task\":{\"type\":\"AntiTurnstileTaskProxyLess\","
            + "\"websiteURL\":\"%s\",\"websiteKey\":\"%s\"}}", key, url, siteKey));
        while (!"ready".equals(str(r, "status"))) {   // each call is held until the task ends, so no sleep
            r = call("getTaskResult", String.format(
                "{\"clientKey\":\"%s\",\"taskId\":\"%s\",\"waitSeconds\":25}", key, str(r, "taskId")));
        }
        System.out.println(str(r, "token") + " " + field(r, "cost\":\\s*(\\{[^}]*\\})") + " " + field(r, "solveSeconds\":\\s*([0-9.]+)"));
    }
}
