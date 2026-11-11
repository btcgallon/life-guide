/* 人生指南 · 本地服务（静态页 + 跨域转发）
 *
 *   node server.mjs            → http://localhost:8317
 *   PORT=9000 node server.mjs
 *
 * 只在浏览器不允许网页直接调模型接口（跨域）时才需要，且只监听本机。
 * Key 仍然由页面自带；也可以在环境变量或 .env.local 里放 LIFEGUIDE_API_KEY 作为兜底。
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(ROOT, "site");
const PORT = Number(process.env.PORT) || 8317;
const HOST = "127.0.0.1";

/* 只放行已知模型服务商，避免被当成任意 URL 代理 */
const ALLOW_HOSTS = new Set([
  "api.deepseek.com",
  "open.bigmodel.cn",
  "api.hunyuan.cloud.tencent.com",
  "api.siliconflow.cn",
  "ark.cn-beijing.volces.com",
]);

/* 代理只接受本机页面（含 file:// 的 Origin: null），防止别的网站借道花你的额度 */
const LOCAL_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/;
const originAllowed = o => !o || o === "null" || LOCAL_ORIGIN.test(o);
const corsHeaders = o => (o && originAllowed(o) ? { "Access-Control-Allow-Origin": o, Vary: "Origin" } : {});

function envKey() {
  if (process.env.LIFEGUIDE_API_KEY) return process.env.LIFEGUIDE_API_KEY;
  try {
    for (const line of fs.readFileSync(path.join(ROOT, ".env.local"), "utf8").split(/\r?\n/)) {
      if (line.startsWith("LIFEGUIDE_API_KEY=")) return line.split("=").slice(1).join("=").trim();
    }
  } catch (e) { }
  return "";
}
const KEY = envKey();

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".md": "text/plain; charset=utf-8",
};

function json(req, res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(req.headers.origin) });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const origin = req.headers.origin || "";

  /* ---------- 跨域转发 ---------- */
  if (url.pathname === "/api/proxy" && req.method === "OPTIONS") {
    if (!originAllowed(origin)) { res.writeHead(403); return res.end(); }
    res.writeHead(204, {
      ...corsHeaders(origin),
      "Access-Control-Allow-Methods": "POST,OPTIONS",
      "Access-Control-Allow-Headers": "content-type,authorization",
      "Access-Control-Max-Age": "86400",
    });
    return res.end();
  }
  if (url.pathname === "/api/proxy" && req.method === "POST") {
    if (!originAllowed(origin)) return json(req, res, 403, { error: "来源不允许" });
    let b = "", tooBig = false;
    req.on("data", c => {
      if (tooBig) return;
      b += c;
      if (b.length > 2000000) { tooBig = true; json(req, res, 413, { error: "请求体太大" }); req.destroy(); }
    });
    req.on("end", async () => {
      if (tooBig) return;
      try {
        const { url: target, key, body } = JSON.parse(b || "{}");
        const u = new URL(target);
        const isLocal = (u.hostname === "localhost" || u.hostname === "127.0.0.1") && (u.protocol === "http:" || u.protocol === "https:");
        if (!isLocal && (u.protocol !== "https:" || !ALLOW_HOSTS.has(u.hostname))) return json(req, res, 403, { error: "该地址不允许代理" });
        const k = key || KEY;
        if (!k && !isLocal) return json(req, res, 400, { error: "没有 Key：页面里填一个，或配置 LIFEGUIDE_API_KEY" });
        const headers = { "Content-Type": "application/json" };
        if (k) headers.Authorization = "Bearer " + k;
        const r = await fetch(target, { method: "POST", headers, body: JSON.stringify(body || {}) });
        res.writeHead(r.status, {
          "Content-Type": r.headers.get("content-type") || "application/json; charset=utf-8",
          ...corsHeaders(origin),
          "Cache-Control": "no-cache",
        });
        if (r.body) Readable.fromWeb(r.body).pipe(res);
        else res.end();
      } catch (e) {
        json(req, res, 500, { error: e.message });
      }
    });
    return;
  }

  /* ---------- 静态文件 ---------- */
  let p;
  try { p = decodeURIComponent(url.pathname); } catch (e) { res.writeHead(400); return res.end("bad request"); }
  if (p.includes("\0")) { res.writeHead(400); return res.end("bad request"); }
  if (p === "/") p = "/index.html";
  const file = path.resolve(SITE, "." + p);
  const rel = path.relative(SITE, file);
  if (rel.startsWith("..") || path.isAbsolute(rel)) { res.writeHead(403); return res.end("forbidden"); }
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("找不到 " + p);
    }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(buf);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`人生指南已启动： http://localhost:${PORT} （只监听本机）`);
  console.log(KEY ? "已读取 LIFEGUIDE_API_KEY（页面不填 Key 也能用转发）" : "页面里贴自己的 Key 即可");
});
