#!/usr/bin/env node
/**
 * 零依赖静态服务器。Web Bluetooth 需要安全上下文：localhost 属于安全上下文。
 * 用法：node scripts/serve.mjs [--port 4173] [--host 127.0.0.1]
 */
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
};

function arg(name, fallback) {
  const index = process.argv.indexOf(name);
  return index !== -1 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const host = arg("--host", "127.0.0.1");
const port = Number(arg("--port", process.env.PORT || 4173));
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error("端口无效。");
  process.exit(2);
}

const server = http.createServer(async (request, response) => {
  try {
    const requestUrl = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
    let relative = decodeURIComponent(requestUrl.pathname);
    if (relative === "/") relative = "/index.html";
    const file = path.resolve(ROOT, `.${relative}`);
    if (file !== ROOT && !file.startsWith(`${ROOT}${path.sep}`)) {
      response.writeHead(403).end("Forbidden");
      return;
    }
    const info = await stat(file);
    if (!info.isFile()) {
      response.writeHead(404).end("Not found");
      return;
    }
    const data = await readFile(file);
    response.writeHead(200, {
      "Content-Type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
    response.end(data);
  } catch {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
  }
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`端口 ${port} 已被占用。可换端口：node scripts/serve.mjs --port 4174`);
  } else {
    console.error(error);
  }
  process.exit(1);
});

server.listen(port, host, () => {
  console.log(`响槌 AIRBEAT 已启动：http://${host === "0.0.0.0" ? "localhost" : host}:${port}`);
  console.log("请用桌面 Chrome / Edge 打开；按 Ctrl+C 停止。");
});
