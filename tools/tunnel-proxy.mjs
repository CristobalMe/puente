#!/usr/bin/env node
/**
 * One origin for the whole demo, so a single ngrok tunnel is enough:
 *   /v1/*, /p/*, /sandbox/*, /health*  -> API      (localhost:8000)
 *   everything else (incl. Metro HMR)  -> Expo web (localhost:8082)
 * Adds X-Forwarded-Host/Proto so the API builds QR and bank links with the public ngrok origin.
 * No dependencies: node:http + node:net only.
 */
import http from "node:http";
import net from "node:net";

const PORT = Number(process.env.PROXY_PORT ?? 8090);
const API = { host: "127.0.0.1", port: Number(process.env.API_PORT ?? 8000) };
const WEB = { host: "127.0.0.1", port: Number(process.env.WEB_PORT ?? 8082) };
const isApi = (url = "/") => /^\/(v1|p|sandbox|health)(\/|$|\?)/.test(url);

function forwardedHeaders(req) {
  const host = req.headers["x-forwarded-host"] ?? req.headers.host ?? "";
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  return {
    ...req.headers,
    "x-forwarded-host": host,
    "x-forwarded-proto": req.headers["x-forwarded-proto"] ?? (local ? "http" : "https"),
  };
}

const server = http.createServer((req, res) => {
  const target = isApi(req.url) ? API : WEB;
  const headers = forwardedHeaders(req);
  if (target === WEB) headers.host = `localhost:${WEB.port}`; // Metro expects its own host
  const upstream = http.request({ ...target, path: req.url, method: req.method, headers }, (up) => {
    res.writeHead(up.statusCode ?? 502, up.headers);
    up.pipe(res);
  });
  upstream.on("error", (err) => {
    res.writeHead(502, { "content-type": "text/plain" });
    res.end(`proxy: ${target === API ? "API" : "Expo"} (port ${target.port}) unreachable: ${err.code}`);
  });
  req.pipe(upstream);
});

// WebSockets (Metro hot reload) are piped raw.
server.on("upgrade", (req, socket, head) => {
  const target = isApi(req.url) ? API : WEB;
  const up = net.connect(target.port, target.host, () => {
    const headers = { ...forwardedHeaders(req), host: `localhost:${target.port}` };
    up.write(`${req.method} ${req.url} HTTP/1.1\r\n` + Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join("\r\n") + "\r\n\r\n");
    if (head?.length) up.write(head);
    up.pipe(socket).pipe(up);
  });
  up.on("error", () => socket.destroy());
  socket.on("error", () => up.destroy());
});

server.listen(PORT, () => console.log(`tunnel proxy on :${PORT} -> api :${API.port}, web :${WEB.port}`));
