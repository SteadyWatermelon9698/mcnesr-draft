// 本地服务器: 提供网页文件 + 把控制面板的状态实时同步给 OBS 展示画面。
//
// 为什么需要它: OBS 的浏览器源和你平时用的浏览器是两个独立的程序,
// 它们之间没法直接共享数据。所以控制面板每次操作后把状态 POST 到这里,
// 展示画面通过 Server-Sent Events(/api/events)实时收到更新。
//
// 用法: npm start   (或 node server.js)
// 端口: 默认 8000, 可以用环境变量 PORT 修改; HOST 默认 127.0.0.1(只允许本机访问)。
// 不依赖任何第三方包。

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 8000);
const HOST = process.env.HOST ?? "127.0.0.1";
const MAX_BODY = 5 * 1024 * 1024;

// 明确写上 charset=utf-8, 浏览器就不会把中文猜成别的编码
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

let latest = null; // 最近一次收到的状态(JSON 字符串)
const clients = new Set();

function broadcast(json) {
  for (const res of clients) res.write(`data: ${json}\n\n`);
}

function serveStatic(req, res, pathname) {
  if (pathname === "/") {
    res.writeHead(302, { Location: "/src/control/" });
    return res.end();
  }
  // 防止 ../ 跳出仓库目录; 也不提供 .git 等隐藏文件
  const file = path.normalize(path.join(ROOT, decodeURIComponent(pathname)));
  const rel = path.relative(ROOT, file);
  if (rel.startsWith("..") || path.isAbsolute(rel) || rel.split(path.sep).some((seg) => seg.startsWith("."))) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  let target = file;
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) target = path.join(target, "index.html");
  fs.readFile(target, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("找不到这个文件");
    }
    res.writeHead(200, {
      "Content-Type": TYPES[path.extname(target).toLowerCase()] ?? "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");

  // 展示画面订阅状态更新
  if (pathname === "/api/events" && req.method === "GET") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write("retry: 1000\n\n");
    if (latest) res.write(`data: ${latest}\n\n`);
    clients.add(res);
    const ping = setInterval(() => res.write(": ping\n\n"), 15000);
    req.on("close", () => {
      clearInterval(ping);
      clients.delete(res);
    });
    return;
  }

  // 读取当前状态
  if (pathname === "/api/state" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache" });
    return res.end(latest ?? "null");
  }

  // 控制面板推送新状态
  if (pathname === "/api/state" && req.method === "POST") {
    let body = "";
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) req.destroy();
      else body += chunk;
    });
    req.on("end", () => {
      try {
        JSON.parse(body); // 只接受合法 JSON
      } catch {
        res.writeHead(400);
        return res.end("bad json");
      }
      latest = body;
      broadcast(latest);
      res.writeHead(204);
      res.end();
    });
    return;
  }

  if (req.method !== "GET") {
    res.writeHead(405);
    return res.end();
  }
  serveStatic(req, res, pathname);
});

server.listen(PORT, HOST, () => {
  const base = `http://localhost:${PORT}`;
  console.log(`mcnesr-draft 服务器已启动`);
  console.log(`  控制面板:     ${base}/src/control/`);
  console.log(`  BP 大屏:      ${base}/src/display/`);
  console.log(`  导播画面:     ${base}/src/display/broadcast.html`);
  console.log(`按 Ctrl+C 停止`);
});
