#!/usr/bin/env node
// A real HTTP forward proxy, run as its own process, for the declared-proxy tests (DEC-0902,
// CLI-AC-011, E2E-061). It speaks the two forms clients use: `CONNECT host:port` (HTTPS through a
// tunnel) and absolute-form requests (`GET http://host/path`, plain HTTP). Every request is logged
// on standard output as one JSON line `{"method", "target", "outcome"}`.
//
// Like a corporate proxy with an allow-list, it only reaches the hosts its routes name, and connects
// each one to a local address instead of resolving it, so the tests need no network and never reach
// a real cloud: argv[2] is a JSON object of routes, `{"api.cloudflare.com:443": "127.0.0.1:4430"}`.
// Any other target is refused with 403 (logged as `refused`), as a proxy that denies a host does.
// The first output line is `{"listening": <port>}`. The log is also served to an origin-form
// `GET /__log` (`DELETE /__log` clears it): each entry is recorded before the proxy answers the
// request it describes, so a client that has its answer finds the entry there, with no wait.
import { createServer, request as httpRequest } from "node:http";
import { connect } from "node:net";

const routes = JSON.parse(process.argv[2] ?? "{}");

let entries = [];

function log(entry) {
  if (!("listening" in entry)) entries.push(entry);
  process.stdout.write(`${JSON.stringify(entry)}\n`);
}

function route(hostPort) {
  const to = routes[hostPort.toLowerCase()];
  if (typeof to !== "string") return undefined;
  const i = to.lastIndexOf(":");
  return { host: to.slice(0, i), port: Number(to.slice(i + 1)) };
}

const server = createServer((req, res) => {
  if (req.url === "/__log") {
    if (req.method === "DELETE") entries = [];
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(entries));
    return;
  }
  let url;
  try {
    url = new URL(req.url ?? "");
  } catch {
    log({ method: req.method, target: req.url, outcome: "refused" });
    res.writeHead(400).end("absolute-form request expected\n");
    return;
  }
  const to = url.protocol === "http:" ? route(`${url.hostname}:${url.port || "80"}`) : undefined;
  if (to === undefined) {
    log({ method: req.method, target: url.href, outcome: "refused" });
    res.writeHead(403, { "content-type": "text/plain" }).end("proxy: host not allowed\n");
    return;
  }
  log({ method: req.method, target: url.href, outcome: "forwarded" });
  const upstream = httpRequest({ host: to.host, port: to.port, method: req.method, path: `${url.pathname}${url.search}`, headers: req.headers }, (answer) => {
    res.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(res);
  });
  upstream.on("error", () => res.headersSent || res.writeHead(502).end());
  req.pipe(upstream);
});

server.on("connect", (req, socket, head) => {
  const target = req.url ?? "";
  const to = route(target);
  if (to === undefined) {
    log({ method: "CONNECT", target, outcome: "refused" });
    socket.end("HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\n\r\n");
    return;
  }
  const upstream = connect(to.port, to.host, () => {
    log({ method: "CONNECT", target, outcome: "tunnelled" });
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length > 0) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  const close = () => {
    socket.destroy();
    upstream.destroy();
  };
  upstream.on("error", close);
  socket.on("error", close);
});

server.listen(0, "127.0.0.1", () => log({ listening: server.address().port }));
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => process.exit(0));
