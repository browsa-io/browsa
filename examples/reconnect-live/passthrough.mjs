// A tiny local pass-through to the browser host, so a script can cut the connection from outside the SDK.
// Plain HTTP (for /json/version, with the socket address rewritten to this proxy) and WebSocket upgrades are
// forwarded over TLS. cut() destroys every open socket and stops listening; restart() listens again on the same port.
//
// As a module:  const p = await startPassthrough("https://cdp.example");  p.origin  p.cut()  p.restart()  p.close()
// As a program: node passthrough.mjs <upstream origin>   prints "PORT n"; stdin lines: cut, restart, quit.
import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export async function startPassthrough(upstreamOrigin) {
  const up = new URL(upstreamOrigin);
  const sockets = new Set();
  let port = 0;
  const server = http.createServer((req, res) => {
    const out = https.request({ host: up.hostname, port: up.port || 443, path: req.url, method: req.method, headers: { ...req.headers, host: up.host, "accept-encoding": "identity" } }, (r) => {
      const chunks = [];
      r.on("data", (c) => chunks.push(c));
      r.on("end", () => {
        const body = Buffer.concat(chunks).toString().replaceAll(`wss://${up.host}`, `ws://127.0.0.1:${port}`).replaceAll(`https://${up.host}`, `http://127.0.0.1:${port}`);
        const h = { ...r.headers, "content-length": Buffer.byteLength(body) };
        delete h["transfer-encoding"];
        res.writeHead(r.statusCode, h);
        res.end(body);
      });
    });
    out.on("error", () => res.destroy());
    req.pipe(out);
  });
  server.on("upgrade", (req, client, head) => {
    const remote = tls.connect({ host: up.hostname, port: up.port || 443, servername: up.hostname }, () => {
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i].toLowerCase() === "host" ? up.host : req.rawHeaders[i + 1]}`);
      remote.write(lines.join("\r\n") + "\r\n\r\n");
      if (head?.length) remote.write(head);
      remote.pipe(client);
      client.pipe(remote);
    });
    for (const s of [client, remote]) { sockets.add(s); s.on("close", () => sockets.delete(s)); s.on("error", () => s.destroy()); }
  });
  server.on("connection", (s) => { sockets.add(s); s.on("close", () => sockets.delete(s)); });
  const listen = () => new Promise((r) => server.listen(port, "127.0.0.1", r));
  await listen();
  port = server.address().port;
  return {
    origin: `http://127.0.0.1:${port}`,
    upstream: up.origin,
    cut() { server.close(); for (const s of [...sockets]) s.destroy(); },
    restart: async () => { if (!server.listening) await listen(); },
    close() { server.close(); for (const s of [...sockets]) s.destroy(); },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const p = await startPassthrough(process.argv[2]);
  console.log(`PORT ${new URL(p.origin).port}`);
  createInterface({ input: process.stdin }).on("line", async (l) => {
    if (l === "cut") { p.cut(); console.log("CUT"); }
    else if (l === "restart") { await p.restart(); console.log("RESTARTED"); }
    else if (l === "quit") { p.close(); process.exit(0); }
  }).on("close", () => process.exit(0));
}
