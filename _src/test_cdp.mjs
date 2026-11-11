/* 本机验证：无头 Chrome + 假模型服务，跑通「检索 → 思考进度 → 分层结论 → 忠告 → 出处」链路
 *
 *   node _src/test_cdp.mjs
 *
 * 只用于开发验收，不随单文件分发。
 */
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
const CHROME = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PORT = 9341 + Math.floor(Math.random() * 50);
const MOCK_PORT = 9334;
const PAGE = process.env.PAGE_URL || pathToFileURL(path.join(ROOT, "人生指南.html")).href;
const SHOTS = path.join(ROOT, "_shots");
fs.mkdirSync(SHOTS, { recursive: true });

/* ---------- 假模型服务：按页面要求返回 JSON 结论 ---------- */
const seen = [];
const ANSWER = {
  verdict: "先稳住现金和身份，再谈下一步；别急着 all in 做小生意。",
  tiers: [
    { title: "先保现金", points: ["先去办失业登记、申领失业保险金（第7节第1条）。", "把房贷、社保、商保的扣款日排出来，算清能撑几个月。"] },
    { title: "拿好材料", points: ["离职证明、劳动合同、工资流水先留一份（第19节第17条）。", "不要签「个人原因主动辞职」，那会影响失业金。"] },
    { title: "再做选择", points: ["先投简历，把做生意当副线，别把半年生活费一次性压进去。"] },
  ],
  advice: ["这周先去街道办问失业金和医保接续。", "列出未来 6 个月固定支出，写到纸上。", "签任何文件前先拍照留存。"],
  notFound: "",
};
const mock = http.createServer((req, res) => {
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST,OPTIONS",
    "Access-Control-Allow-Headers": "content-type,authorization",
  };
  if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
  let b = "";
  req.on("data", c => b += c);
  req.on("end", () => {
    try {
      const body = JSON.parse(b || "{}");
      seen.push(body);
      if (body.stream === false) {
        res.writeHead(200, { ...cors, "Content-Type": "application/json" });
        return res.end(JSON.stringify({ choices: [{ message: { content: "可用" } }] }));
      }
      res.writeHead(200, { ...cors, "Content-Type": "text/event-stream" });
      const text = JSON.stringify(ANSWER);
      const step = 24;
      (async () => {
        for (let i = 0; i < text.length; i += step) {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(i, i + step) } }] })}\n\n`);
          await sleep(55);   // 放慢一点，便于截到「思考中」状态
        }
        res.write("data: [DONE]\n\n");
        res.end();
      })();
    } catch (e) {
      res.writeHead(500, { ...cors, "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: e.message } }));
    }
  });
}).listen(MOCK_PORT);

/* ---------- CDP ---------- */
const profile = path.join(SHOTS, "profile_" + Date.now());
const chrome = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  "--remote-debugging-port=" + PORT, "--user-data-dir=" + profile, "--window-size=1280,980",
  "about:blank",
], { stdio: "ignore" });

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitJson(url, tries = 50) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url); if (r.ok) return await r.json(); } catch (e) { }
    await sleep(200);
  }
  throw new Error("Chrome 没起来");
}

let id = 0, ws;
const pending = new Map();
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const i = ++id;
    pending.set(i, { resolve, reject });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
}
async function evalJs(expression) {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + " " + (r.exceptionDetails.exception?.description || ""));
  return r.result?.value;
}
async function shot(name) {
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, "base64"));
  console.log("截图", name);
}
function ok(name, cond, extra = "") {
  console.log((cond ? "✓ " : "✗ ") + name + (extra ? " — " + extra : ""));
  if (!cond) process.exitCode = 1;
}

(async () => {
  await waitJson(`http://127.0.0.1:${PORT}/json/version`);
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(PAGE)}`, { method: "PUT" })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    }
  };
  const logs = [];
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.enable");
  ws.addEventListener("message", ev => {
    const m = JSON.parse(ev.data);
    if (m.method === "Runtime.exceptionThrown") logs.push("EXCEPTION " + JSON.stringify(m.params.exceptionDetails.text));
    if (m.method === "Log.entryAdded" && m.params.entry.level === "error") logs.push("CONSOLE " + m.params.entry.text);
  });

  await sleep(2000);

  /* 1. 数据与页面结构 */
  const stats = JSON.parse(await evalJs("JSON.stringify(__lg.KB.stats)"));
  console.log("KB stats:", JSON.stringify(stats));
  ok("条目数 671", stats.entries === 671, String(stats.entries));
  ok("章节数 34", stats.chapters === 34, String(stats.chapters));
  ok("主页有输入框", await evalJs("!!document.querySelector('#situation')"));
  ok("主页有今日忠告", await evalJs("!!document.querySelector('#advice .advice-title')"));
  ok("主页不是聊天页（无气泡）", await evalJs("document.querySelectorAll('.bubble').length === 0"));
  await shot("home.png");

  /* 2. 忠告轮换 */
  const adv1 = await evalJs("document.querySelector('.advice-title')?.textContent || ''");
  await evalJs("document.querySelector('#adv-next').click(); true");
  await sleep(200);
  const adv2 = await evalJs("document.querySelector('.advice-title')?.textContent || ''");
  ok("「换一批」能换一条", adv1 && adv2 && adv1 !== adv2, JSON.stringify([adv1.slice(0, 14), adv2.slice(0, 14)]));

  /* 3. 检索质量 */
  const qs = ["被裁了，先做什么？", "替朋友担保签不签？", "血压高要不要吃药", "出国旅行怎么防被抢", "结婚划不划算", "孩子刚出生要办什么", "今天中午吃什么好",
    "我妈突然晕倒了怎么办", "想自杀怎么办", "被诈骗了钱能追回来吗", "工伤怎么赔", "租房被中介坑了押金不退", "刚查出糖尿病怎么活"];
  for (const q of qs) {
    const top = await evalJs(`JSON.stringify({top: +(__lg.scoreEntries(${JSON.stringify(q)})[0]?.s || 0).toFixed(2), hits: __lg.searchEntries(${JSON.stringify(q)}, 4).map(e => [e.id, e.title.slice(0, 22)])})`);
    console.log("查【" + q + "】→", top);
  }
  ok("闲聊「今天中午吃什么」不硬凑", JSON.parse(await evalJs(`JSON.stringify(__lg.searchEntries('今天中午吃什么好').length)`)) === 0);

  /* 4. 假模型跑通「算账」 */
  await evalJs(`__lg.setCfg({provider:'custom', model:'mock', base:'http://127.0.0.1:${MOCK_PORT}/chat', proxy:false});
                __lg.setKey('sk-test'); true`);
  await evalJs(`(() => { const t=document.querySelector('#situation'); t.value='我35岁，刚被裁，房贷每月8000，先做什么？'; t.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('#go').click(); return true; })()`);
  await sleep(420);
  console.log("思考中：", await evalJs(`document.querySelector('.ptitle')?.textContent + ' / ' + document.querySelector('#pct')?.textContent + ' / 已完成 ' + document.querySelectorAll('#psteps li.done').length + ' 步'`));
  await shot("progress.png");
  await sleep(2200);

  const view = JSON.parse(await evalJs(`JSON.stringify({
    verdict: document.querySelector('.verdict')?.innerText || '',
    tiers: document.querySelectorAll('.tier').length,
    points: document.querySelectorAll('.points li').length,
    advice: document.querySelectorAll('.advice-list li').length,
    refs: document.querySelectorAll('.ref').length,
    srcs: document.querySelectorAll('.srcs .src').length,
    notFound: !!document.querySelector('.notfound'),
    progDone: document.querySelectorAll('#psteps li.done').length,
    pct: document.querySelector('#pct')?.textContent || '',
    bubble: document.querySelectorAll('.bubble').length
  })`));
  console.log("结果页结构:", JSON.stringify(view));
  ok("有明确结论", view.verdict.includes("先稳住现金"));
  ok("分层 ≥3", view.tiers >= 3, String(view.tiers));
  ok("分点 ≥5", view.points >= 5, String(view.points));
  ok("忠告 ≥3", view.advice >= 3, String(view.advice));
  ok("出处可点 ≥2", view.refs >= 2, String(view.refs));
  ok("本次查到条目 ≥1", view.srcs >= 1, String(view.srcs));
  ok("思考进度走完 5 步", view.progDone === 5, String(view.progDone) + " / " + view.pct);
  ok("结果区没有聊天气泡", view.bubble === 0);

  const seenSys = seen[0] ? (seen[0].messages?.find(m => m.role === "system")?.content || "") : "";
  console.log("假模型收到请求:", seen.length, "条；system 长度:", seenSys.length, "；检索条目数:", (seenSys.match(/^### 第/gm) || []).length);
  ok("system 硬规则在（12356）", seenSys.includes("12356"));
  ok("system 要求只输出 JSON", seenSys.includes("只输出一个 JSON"));
  ok("system 含书内条目", seenSys.includes("【书内条目】"));

  await shot("result.png");

  /* 5. 点出处 → 跳到条目并展开 */
  const srcId = await evalJs(`document.querySelector('.srcs .src')?.dataset.id || ''`);
  await evalJs(`document.querySelector('.srcs .src')?.click(); true`);
  await sleep(700);
  const opened = await evalJs(`document.querySelector('.entry.open')?.dataset.id || ''`);
  ok("点出处跳转并展开", srcId && srcId === opened, srcId + " → " + opened);

  /* 6. 回主页，结论还在 */
  await evalJs(`document.querySelector('[data-view="home"]').click(); true`);
  await sleep(400);
  ok("回主页结论保留", await evalJs("!!document.querySelector('.verdict')"));
  ok("回主页输入内容保留", (await evalJs("document.querySelector('#situation').value")).includes("被裁"));

  /* 7. 条目浏览 */
  await evalJs(`document.querySelector('[data-view="browse"]').click(); true`);
  await sleep(600);
  await evalJs(`(() => { const t=document.querySelector('#bq'); t.value='担保'; t.dispatchEvent(new Event('input',{bubbles:true})); return true; })()`);
  await sleep(500);
  const n = await evalJs(`document.querySelectorAll('.entry').length`);
  const first = await evalJs(`document.querySelector('.entry')?.innerText.slice(0,60)`);
  console.log("浏览搜「担保」:", n, "条，第一条：", JSON.stringify(first));
  ok("浏览搜索有结果", n > 0, String(n));
  await evalJs(`document.querySelector('.entry')?.click(); true`);
  await sleep(300);
  await shot("browse.png");

  /* 8. 设置页 —— 真实 UI 保存 + 测试连接 */
  await evalJs(`document.querySelector('[data-view="settings"]').click(); true`);
  await sleep(400);
  await evalJs(`(() => {
    const prov=document.querySelector('#prov'); prov.value='custom'; prov.dispatchEvent(new Event('change',{bubbles:true}));
    document.querySelector('#model').value='mock-ui';
    document.querySelector('#base').value='http://127.0.0.1:${MOCK_PORT}/chat';
    document.querySelector('#key').value='sk-ui';
    document.querySelector('#save').click();
    return document.querySelector('#tstatus').textContent;
  })()`);
  ok("设置页没有「本机转发」选项", await evalJs("!document.querySelector('#proxy')"));
  await evalJs(`document.querySelector('#test').click(); true`);
  await sleep(1000);
  const tstatus = await evalJs(`document.querySelector('#tstatus').innerText`);
  console.log("测试连接:", JSON.stringify(tstatus));
  ok("测试连接成功", /成功/.test(tstatus));
  await shot("settings.png");

  /* 9. 延寿参考 */
  await evalJs(`document.querySelector('[data-view="longer"]').click(); true`);
  await sleep(500);
  await evalJs(`document.querySelectorAll('details.acc')[0].open = true; true`);
  await sleep(300);
  await shot("longer.png");

  /* 10. 移动端（回到主页看结论） */
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await evalJs(`document.querySelector('[data-view="home"]').click(); true`);
  await sleep(600);
  await shot("mobile.png");

  console.log("页面错误:", logs.length ? logs : "无");
  if (logs.length) process.exitCode = 1;
})().catch(e => {
  console.error("测试失败:", e.message);
  process.exitCode = 1;
}).finally(async () => {
  try { ws && ws.close(); } catch (e) { }
  chrome.kill();
  mock.close();
  await sleep(500);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { }
});
