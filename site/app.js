/* 人生指南 · 离线查账版
   主页 = 输入 + 思考进度 + 分层结论 + 忠告，不是聊天窗口。
   知识库在 window.KB（kb.js，构建时生成）；Key 只存在这台电脑的浏览器里 */
(function () {
"use strict";

const KB = window.KB;
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const app = $("#app");
const fileProtocol = location.protocol === "file:";
const HOSTED = /\.github\.io$/i.test(location.hostname);   // 公网静态托管：没有本机 /api/proxy
const PROXY = (fileProtocol || HOSTED) ? "" : location.origin;
const TODAY = new Date().toISOString().slice(0, 10);

/* ================= 工具 ================= */
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clip = (s, n) => { s = String(s || ""); return s.length > n ? s.slice(0, n) + "…" : s; };
const plain = s => String(s || "").replace(/\*\*/g, "").replace(/\\([*_])/g, "$1").replace(/<([^>]+)>/g, "$1");
const sleep = ms => new Promise(r => setTimeout(r, ms));

function mdInline(s) {
  let t = esc(s);
  t = t.replace(/`([^`]+)`/g, "<code>$1</code>");
  t = t.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
  t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  t = t.replace(/&lt;(https?:\/\/[^&\s]+)&gt;/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  return t;
}
function mdBlock(src) {
  const lines = String(src || "").split(/\r?\n/);
  let html = "", list = null, para = [];
  const flushP = () => { if (para.length) { html += "<p>" + mdInline(para.join(" ")) + "</p>"; para = []; } };
  const flushL = () => { if (list) { html += `<${list.tag}>` + list.items.map(i => "<li>" + mdInline(i) + "</li>").join("") + `</${list.tag}>`; list = null; } };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { flushP(); flushL(); continue; }
    let m;
    if ((m = /^(#{1,4})\s+(.*)$/.exec(line))) { flushP(); flushL(); const lv = Math.min(6, m[1].length + 1); html += `<h${lv}>${mdInline(m[2])}</h${lv}>`; continue; }
    if ((m = /^[-*+]\s+(.*)$/.exec(line))) { flushP(); if (!list || list.tag !== "ul") { flushL(); list = { tag: "ul", items: [] }; } list.items.push(m[1]); continue; }
    if ((m = /^\d+[.、]\s+(.*)$/.exec(line))) { flushP(); if (!list || list.tag !== "ol") { flushL(); list = { tag: "ol", items: [] }; } list.items.push(m[1]); continue; }
    if (/^>\s?/.test(line)) { flushP(); flushL(); html += "<blockquote>" + mdInline(line.replace(/^>\s?/, "")) + "</blockquote>"; continue; }
    if (/^(-{3,}|\*{3,})$/.test(line)) { flushP(); flushL(); html += "<hr>"; continue; }
    if (list) flushL();
    para.push(line);
  }
  flushP(); flushL();
  return html;
}

/* ================= 配置 ================= */
const LS_CFG = "lifeguide.cfg.v1";
const LS_KEY = "lifeguide.key.v1";
let memoryKey = "";

function loadCfg() {
  const dflt = { provider: "silicon", model: "", base: "", remember: false, proxy: !fileProtocol && !!PROXY };
  let v = dflt;
  try { v = Object.assign(dflt, JSON.parse(localStorage.getItem(LS_CFG) || "{}")); } catch (e) { }
  /* 转发不暴露成设置项：用本机服务（http）打开时自动转发，双击文件时直连 */
  v.proxy = !fileProtocol && !!PROXY;
  return v;
}
let CFG = loadCfg();
try { if (CFG.remember) memoryKey = localStorage.getItem(LS_KEY) || ""; } catch (e) { }

function saveCfg() { try { localStorage.setItem(LS_CFG, JSON.stringify(CFG)); } catch (e) { } }

/* ================= 服务商 ================= */
const PROVIDERS = [
  { id: "silicon", name: "硅基流动", free: true, base: "https://api.siliconflow.cn/v1/chat/completions", model: "Qwen/Qwen2.5-7B-Instruct", models: ["Qwen/Qwen2.5-7B-Instruct", "Qwen/Qwen2.5-14B-Instruct", "deepseek-ai/DeepSeek-V3"], note: "有免费模型；允许网页直接调用，双击文件就能用", keyUrl: "https://cloud.siliconflow.cn/account/ak" },
  { id: "ark", name: "豆包（火山方舟）", free: true, base: "https://ark.cn-beijing.volces.com/api/v3/chat/completions", model: "", models: [], note: "模型名要填控制台的「推理接入点 ID」（ep- 开头）；允许网页直接调用", keyUrl: "https://console.volcengine.com/ark" },
  { id: "deepseek", name: "DeepSeek", free: false, base: "https://api.deepseek.com/v1/chat/completions", model: "deepseek-chat", models: ["deepseek-chat", "deepseek-reasoner"], note: "没有免费额度，但便宜、中文稳；允许网页直接调用", keyUrl: "https://platform.deepseek.com/api_keys" },
  { id: "zhipu", name: "智谱 GLM-4-Flash", free: true, base: "https://open.bigmodel.cn/api/paas/v4/chat/completions", model: "glm-4-flash", models: ["glm-4-flash", "glm-4-air", "glm-4-plus"], note: "flash 长期免费；但会拦网页直连，双击打开时请改用硅基流动", keyUrl: "https://open.bigmodel.cn/usercenter/apikeys" },
  { id: "hunyuan", name: "腾讯混元 Lite", free: true, base: "https://api.hunyuan.cloud.tencent.com/v1/chat/completions", model: "hunyuan-lite", models: ["hunyuan-lite", "hunyuan-turbos-latest"], note: "lite 模型有免费额度；网页直连可能被跨域拦", keyUrl: "https://console.cloud.tencent.com/hunyuan/start" },
  { id: "ollama", name: "本机 Ollama（完全离线）", free: true, base: "http://localhost:11434/v1/chat/completions", model: "qwen2.5vl:7b", models: ["qwen2.5vl:7b", "deepseek-r1:7b"], note: "本机装了 Ollama 就能用，不需要 Key，内容不出本机", keyUrl: "" },
  { id: "custom", name: "自定义 OpenAI 兼容", free: false, base: "", model: "", models: [], note: "任何兼容 /chat/completions 的地址", keyUrl: "" },
];
const P = id => PROVIDERS.find(p => p.id === id) || PROVIDERS[0];
const GUIDE = {
  zhipu: ["打开 open.bigmodel.cn，手机号注册并完成个人实名（几分钟）", "右上角头像 →「API Keys」→「创建 API Key」", "复制 sk- 开头的一整串（只显示一次），粘到上面的输入框"],
  hunyuan: ["用微信或 QQ 登录腾讯云，完成个人实名认证", "进入「腾讯混元大模型」控制台，点「开通」（lite 免费）", "在「API Key 管理」页创建 Key，复制"],
  silicon: ["打开 cloud.siliconflow.cn 注册", "「账户设置」→「API 密钥」→ 新建", "复制密钥；模型先用 Qwen/Qwen2.5-7B-Instruct"],
  ark: ["登录火山引擎控制台，开通「火山方舟」", "创建推理接入点，模型选豆包 lite 或 pro", "把「接入点 ID」（ep- 开头）填到模型名；API Key 在「API Key 管理」"],
  deepseek: ["打开 platform.deepseek.com 注册并充值（没有免费额度，但便宜）", "「API Keys」→「创建 API Key」", "复制 sk- 开头的 Key；模型填 deepseek-chat"],
  ollama: ["本机装好 Ollama 并拉过模型（ollama list 能看到）", "保持 Ollama 在运行（ollama serve / 桌面版）", "不需要 Key；浏览器直连本机可能被跨域拦，技术用户可自行放行 OLLAMA_ORIGINS"],
  custom: ["填一个兼容 OpenAI /chat/completions 的完整地址", "模型名按服务商文档填", "这类接口需要允许网页跨域，否则在浏览器里调不通"],
};

function hasKey() { return !!(memoryKey || "").trim(); }
function keyOptional() { return CFG.provider === "ollama"; }
function canModel() { return hasKey() || keyOptional() || (CFG.proxy && !!PROXY); }
function endpoint() {
  const p = P(CFG.provider);
  return { url: (CFG.base || p.base || "").trim(), model: (CFG.model || p.model || "").trim(), p };
}

/* ================= 检索 ================= */
const STOP = new Set("的了是在有和就不都而与及或把被让从到为可会能要一个上下来去说还得地着过吗呢吧啊呀哦嗯这那你我他她它们很没也又再才只更最太多少些".split(""));
const BIG_STOP = new Set(("什么 做什 怎么 为什 是否 不要 可以 需要 一个 没有 不是 就是 这个 那个 如何 多少 这样 那样 时候 现在 已经 还是 但是 如果 因为 所以 或者 以后 之前 之后 的话 我们 你们 他们 自己 东西 事情 问题 办法 感觉 觉得 哪些 哪个 怎样 为啥 要不 能不 不能 会不 是不 有没 先做 该怎 么办 才好 值不 值不值 划不 划算 合不 合适").split(/\s+/));
function terms(text) {
  const s = String(text || "").toLowerCase();
  const out = new Set();
  const re = /[a-z0-9][a-z0-9.+%_-]*|[一-龥]+/g;
  let m;
  while ((m = re.exec(s))) {
    const t = m[0];
    if (/^[a-z0-9]/.test(t)) { if (t.length >= 2) out.add(t); continue; }
    for (let i = 0; i < t.length - 1; i++) {
      const g = t.slice(i, i + 2);
      if (!STOP.has(g[0]) && !STOP.has(g[1]) && !BIG_STOP.has(g)) out.add(g);
    }
    if (t.length === 1 && !STOP.has(t)) out.add(t);
  }
  return out;
}
const norm = s => String(s || "").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");

const FIELDS = [["title", 6], ["human", 3], ["gain", 2], ["note", 1.4], ["cost", 1.2], ["src", 0.7], ["chapter", 2.6]];
const IDX = new Map();
for (const e of KB.entries) {
  const tk = new Map();
  for (const [f, w] of FIELDS) {
    for (const t of terms(e[f])) if ((tk.get(t) || 0) < w) tk.set(t, w);
  }
  IDX.set(e.id, tk);
}
const E_BY_ID = new Map(KB.entries.map(e => [e.id, e]));
const TITLE_TK = new Map(KB.entries.map(e => [e.id, terms(e.title)]));

/* 用户口语和书里用词对不上的地方，补一层同义扩展（只扩查询，不改索引） */
const SYN = [
  [/被裁|裁员|裁掉|下岗|被辞退|被开除|失业/, "裁员 失业 辞退 解雇 开除 离职 N+1 赔偿 失业金 失业保险"],
  [/生孩子|生娃|宝宝|新生儿|怀孕/, "孩子 出生 婴儿 新生儿 产假 疫苗 怀孕 产检"],
  [/老人|父母|爸妈|长辈|老头|老太太/, "老人 60岁 老年 父母 照护"],
  [/结婚|婚礼|领证|离婚/, "结婚 婚姻 登记 彩礼 离婚 财产"],
  [/出国|出境|海外|旅游|旅行/, "出国 出境 境外 护照 签证 领事 旅行"],
  [/看病|医院|挂号|体检/, "看病 医院 挂号 门诊 医保 体检 筛查"],
  [/房子|买房|租房|房东|中介/, "买房 租房 房产 房东 中介 备案"],
  [/诈骗|被骗|骗钱|追回|止付|刷单|杀猪盘/, "被骗 诈骗 报警 110 96110 止付 追回 起诉 平台投诉"],
];
function expandQuery(q) {
  let add = "";
  for (const [re, to] of SYN) { re.lastIndex = 0; if (re.test(q)) add += " " + to; }
  return q + add;
}
function scoreEntries(q) {
  const qt = terms(expandQuery(q));
  if (!qt.size) return [];
  const nq = norm(q);
  const rows = [];
  for (const e of KB.entries) {
    const tk = IDX.get(e.id), ttk = TITLE_TK.get(e.id);
    let s = 0, hit = 0, titleHit = false;
    for (const t of qt) {
      const w = tk.get(t);
      if (w) { s += w; hit++; if (ttk.has(t)) titleHit = true; }
    }
    if (!hit) continue;
    if (nq.length >= 2 && e.hay.replace(/\s+/g, "").includes(nq)) s += 6;
    s *= 0.55 + 0.45 * hit / qt.size;
    rows.push({ e, s, titleHit });
  }
  rows.sort((a, b) => b.s - a.s);
  return rows;
}
function searchEntries(q, limit = 8) {
  const rows = scoreEntries(q);
  if (!rows.length) return [];
  const top = rows[0].s;
  const anyTitle = rows.some(r => r.titleHit);
  if (!anyTitle && top < 8) return [];        // 标题一个词都没对上，多半是闲聊
  const pool = anyTitle
    ? rows.filter(r => r.titleHit || r.s >= Math.max(4, top * 0.4))
    : rows.filter(r => r.s >= Math.max(6, top * 0.3));
  if (!pool.length) return [];
  return pool.slice(0, limit).map(r => r.e);
}

const HTLL_IDX = KB.htll.map(s => ({ s, tk: terms(s.title + "\n" + s.text) }));
function searchHtll(q, limit = 2) {
  const qt = terms(q);
  if (!qt.size) return [];
  const rows = [];
  for (const x of HTLL_IDX) {
    let hit = 0;
    for (const t of qt) if (x.tk.has(t)) hit++;
    if (hit) rows.push({ s: x.s, score: hit / qt.size + hit * 0.1 });
  }
  rows.sort((a, b) => b.score - a.score);
  return rows.slice(0, limit).filter(r => r.score > 0.3).map(r => r.s);
}

/* ================= 提示词 ================= */
const SYS_RULES = `你是《高性价比人生指南》的查账助手。用户写下一件正在困扰他的事，你要先查下面的书内条目，再按书里算账的方式，**分层给结论**。

硬规则：
0. 先安全，后算账。出现急症、中毒、外伤、火灾、有人想自杀：第一层必须是该打的电话和当场要做的事（急救 120、火警 119、报警 110、心理援助 12356）。
1. 只依据【书内条目】和【章节导读】作答。书里没有的，写进 notFound；可以给常识性提醒，但要标明「这是常识，不是书里的条目」。绝不编造数字、研究名、DOI、法条条款号。
2. 每条结论后面用（第X节第Y条）标出处，用书里给的条目编号。多个条目都用上了就分别标。
3. 四样成本——寿命、时间精力、金钱、人身自由——互不折算。转述收益时保留原口径（死亡率、ACM、精力、时间、钱、自由），不要把「理论上限」说成承诺。
4. 证据等级：A 多为随机分组试验或官方统计，B 多为观察性研究，C 是法条、常识或推断。关键结论要带上证据强弱，别把 C 说成定论。
5. 法律、赔偿、保险、办事类问题：只说「法律支持你」不算完，必须同时给出「要花多少时间」和「要花多少钱」，以及办不成时的后果。
6. 涉及具体金额、剂量、用药、政策门槛：提醒以医生、律师、当地经办机构的最新口径为准。今天是 ${TODAY}。
7. 《程序员延寿指南》只作参考，多为二手转述；与《高性价比人生指南》冲突时，以《高性价比人生指南》为准。
8. 简体中文，短句，不写空话套话，不虚构用户没说过的细节。

输出格式（必须严格遵守）：
只输出一个 JSON 对象，不要 markdown 代码块，不要任何解释文字。结构：
{
  "verdict": "一句话结论，40 字以内，先给判断：值/不值/先做哪件事",
  "tiers": [
    { "title": "第一层标题，4-10 个字，如「先保命」「先保现金」", "points": ["一句话结论，可带（第X节第Y条）", "最多再加一句"] }
  ],
  "advice": ["具体可执行的一条忠告，可带（第X节第Y条）"],
  "notFound": "书里没有直接条目时写一句说明；否则填空字符串"
}
内容要求：
- tiers 2-4 层，按「先急后缓、先重后轻」排；每层 1-3 条，每条一句话、60 字以内，不要一大段。
- advice 3-5 条，必须具体：做到什么程度、什么时候做、找谁办。
- verdict 不能是「要看情况」这类废话，要给明确判断或明确的下一步。
- 所有数字、金额、法条、研究结论只能来自检索到的条目；引用处标（第X节第Y条）。`;

function entryBlock(e, budget) {
  const parts = [
    `### 第${e.sec}节第${e.n}条　${e.title}`,
    `- 条目编号：${e.id}`,
    `- 章节：${e.chapter}`,
    e.cost ? `- 成本：${clip(plain(e.cost), Math.round(budget * 0.2))}` : "",
    e.human ? `- 说人话：${clip(plain(e.human), Math.round(budget * 0.32))}` : "",
    e.gain ? `- 收益：${clip(plain(e.gain), Math.round(budget * 0.45))}` : "",
    e.grade ? `- 证据等级：${e.grade}` : "",
    e.src ? `- 来源：${clip(plain(e.src), Math.round(budget * 0.5))}` : "",
    e.note ? `- 备注：${clip(plain(e.note), Math.round(budget * 0.35))}` : "",
    e.lens ? `- 收益口径：${e.lens}` : "",
  ];
  return parts.filter(Boolean).join("\n");
}
function buildSources(q) {
  const hits = searchEntries(q);
  const hs = searchHtll(q);
  const chapters = [...new Set(hits.map(e => e.sec))].slice(0, 2);
  let block = "";
  const per = hits.length ? Math.max(1100, Math.min(2200, Math.floor(15000 / hits.length))) : 0;
  if (hits.length) {
    block += `【书内条目】本次检索到 ${hits.length} 条，按相关度排序：\n\n`;
    for (const e of hits) block += entryBlock(e, per) + "\n\n";
  } else {
    block += "【书内条目】本次没有检索到直接相关的条目。请在 notFound 里如实说明「书里没有直接条目」，不要编造。\n\n";
  }
  if (chapters.length) {
    block += chapters.map(n => {
      const c = KB.chapters.find(x => x.n === String(n));
      return `【章节导读 · 第${c.n}节 ${c.title}】\n${clip(plain(c.intro.join(" ")), 700)}`;
    }).join("\n\n") + "\n\n";
  }
  if (hs.length) {
    block += "【参考 · 《程序员延寿指南》（二手转述多，冲突以本库为准）】\n\n";
    for (const s of hs) block += `## ${s.title}\n${clip(plain(s.text), 900)}\n\n`;
  }
  return { hits, htll: hs, block };
}

/* ================= 调模型 ================= */
const dec = new TextDecoder("utf-8");

async function callLLM({ messages, onDelta, signal, max_tokens = 2600, temperature = 0.35, stream = true }) {
  const { url, model } = endpoint();
  const key = memoryKey.trim();
  if (!url) throw new Error("接口地址为空：去「设置」里选服务商，或填自定义地址");
  if (!model) throw new Error("模型名为空：豆包要填 ep- 开头的接入点 ID");
  const useProxy = CFG.proxy && !!PROXY;
  if (!key && !useProxy && !keyOptional()) throw new Error("还没有填 API Key：先去「设置」贴一个");
  const body = { model, messages, temperature, max_tokens, stream };
  const headers = { "Content-Type": "application/json" };
  if (key) headers.Authorization = "Bearer " + key;
  let resp;
  try {
    if (useProxy) {
      resp = await fetch(PROXY + "/api/proxy", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, key, body }), signal,
      });
    } else {
      resp = await fetch(url, { method: "POST", signal, headers, body: JSON.stringify(body) });
    }
  } catch (e) {
    if (e.name === "AbortError") throw e;
    throw new Error("请求没发出去：可能是没联网，或这家接口不允许网页直接访问（跨域）。\n换一家服务商试试：硅基流动、豆包、DeepSeek 允许网页直接调用。\n原始信息：" + e.message);
  }
  if (!resp.ok) {
    let msg = "HTTP " + resp.status;
    try { const j = await resp.json(); msg = (j.error && (j.error.message || j.error)) || j.message || msg; } catch (e) { }
    if (resp.status === 401) msg = "Key 无效或已过期（401）。检查是否复制完整。";
    else if (resp.status === 402) msg = "账户余额不足（402）。换一家或用免费模型。";
    else if (resp.status === 429) msg = "请求太频繁或额度用完（429），等一会儿再试。";
    throw new Error(msg);
  }
  const ct = resp.headers.get("content-type") || "";
  if (!stream || !ct.includes("event-stream")) {
    const j = await resp.json();
    const t = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || "";
    if (onDelta && t) onDelta(t);
    return t;
  }
  let text = "";
  const handle = d => {
    if (!d || d === "[DONE]") return;
    try {
      const j = JSON.parse(d);
      const t = (j.choices && j.choices[0] && (j.choices[0].delta || {}).content) || "";
      if (t) { text += t; onDelta && onDelta(text); }
    } catch (e) { }
  };
  if (!resp.body || typeof resp.body.getReader !== "function") {
    const all = await resp.text();
    for (const line of all.split("\n")) {
      const l = line.trim();
      if (l.startsWith("data:")) handle(l.slice(5).trim());
    }
    return text;
  }
  const reader = resp.body.getReader();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line.startsWith("data:")) handle(line.slice(5).trim());
    }
  }
  if (buf.trim().startsWith("data:")) handle(buf.trim().slice(5).trim());
  return text;
}

/* 解析 JSON：允许模型包了代码块、前后多说两句、末尾被截断 */
function parseJSON(text) {
  let s = String(text || "").trim();
  s = s.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a > 0 || b < s.length - 1) s = s.slice(a >= 0 ? a : 0, b >= 0 ? b + 1 : s.length);
  try { return JSON.parse(s); } catch (e) { }
  for (let cut = s.length; cut > 20; cut -= 1) {
    const t = s.slice(0, cut).replace(/,\s*$/, "");
    for (const tail of ["}", "]}", "\"}", "\"]}", "}}", "]}", "\"]}"]) {
      try { return JSON.parse(t + tail); } catch (e) { }
    }
  }
  throw new Error("模型返回的不是完整 JSON，可以再试一次");
}
function sanitize(d) {
  const toText = x => typeof x === "string" ? x : String((x && (x.text || x.content || x.point)) || "");
  const tierSrc = Array.isArray(d.tiers) ? d.tiers : (Array.isArray(d.layers) ? d.layers : []);
  const advSrc = Array.isArray(d.advice) ? d.advice : (d.advice ? [d.advice] : []);
  const out = {
    verdict: String(d.verdict || d.conclusion || "").trim(),
    notFound: String(d.notFound || "").trim(),
    tiers: tierSrc.map(t => {
      const pts = t && t.points != null ? t.points : (t && t.items);
      const arr = Array.isArray(pts) ? pts : (pts ? [pts] : []);
      return {
        title: String((t && (t.title || t.name)) || "").trim(),
        points: arr.map(x => toText(x).trim()).filter(Boolean),
      };
    }).filter(t => t.title || t.points.length).slice(0, 4),
    advice: advSrc.map(x => toText(x).trim()).filter(Boolean).slice(0, 6),
  };
  if (!out.verdict && !out.tiers.length) throw new Error("模型没有返回可用的结论结构");
  if (!out.verdict) out.verdict = out.tiers[0].points[0] || "先按下面几层做。";
  return out;
}

/* ================= 状态 ================= */
const state = {
  view: "home",
  running: false,
  abort: null,
  q: "",
  result: null,
  meta: null,
  hits: [],
  advice: { slot: null, idx: null },
  browse: { q: "", sec: "", open: "" },
  longer: { open: "" },
};

/* ================= 今日忠告（15 分钟一轮） ================= */
const ADV_POOL = (() => {
  const pool = KB.entries.filter(e => e.level === "大" && (e.ratio === "极高" || e.ratio === "高"));
  return pool.length ? pool : KB.entries;
})();
const SLOT_MS = 15 * 60 * 1000;
function adviceSlot() { return Math.floor(Date.now() / SLOT_MS); }
function currentAdvice() {
  const slot = adviceSlot();
  if (state.advice.slot !== slot) { state.advice.slot = slot; state.advice.idx = null; }
  const base = (slot * 97) % ADV_POOL.length;
  const i = state.advice.idx == null ? base : (base + state.advice.idx) % ADV_POOL.length;
  return ADV_POOL[i];
}
function adviceHTML() {
  const e = currentAdvice();
  return `<div class="advice-in">
    <div class="advice-label">今日忠告<small>每 15 分钟自动换一条</small></div>
    <div class="advice-body">
      <button class="advice-title" data-id="${esc(e.id)}">${esc(e.title)}</button>
      <p class="advice-say">${mdInline(clip(e.human, 150))}</p>
      <div class="advice-tags">
        <span class="pill">第${e.sec}节 · ${esc(e.chapter)}</span>
        <span class="pill ok">收益 ${e.level} · 性价比 ${e.ratio}</span>
        <span class="pill">证据 ${e.grade || "—"}</span>
      </div>
    </div>
    <button class="advice-next" id="adv-next">换一批</button>
  </div>`;
}
function renderAdvice() {
  const el = $("#advice");
  if (!el) return;
  el.innerHTML = adviceHTML();
}

/* ================= 思考进度 ================= */
const STAGES = ["拆开问题", "查书内条目", "核对证据与口径", "分层写结论", "整理忠告"];
let progTimer = null, progStartAt = 0, progStage = 0;

function progHTML() {
  return `<div class="prog" id="prog">
    <div class="prog-head">
      <span class="pdot"></span>
      <span class="ptitle">正在查书算账</span>
      <span class="ptime" id="ptime">0.0s</span>
      <span class="pchars" id="pchars">检索书中…</span>
      <span class="pct" id="pct">0%</span>
      <button class="pstop" id="stop">停止</button>
    </div>
    <div class="bar"><i id="barin"></i></div>
    <ul class="steps" id="psteps">${STAGES.map(s => `<li>${s}</li>`).join("")}</ul>
    <div class="think-hits" id="think-hits"></div>
    <details class="rawbox" id="rawbox"><summary>看模型正在写什么（思考原文）</summary><pre id="raw">等待第一个字…</pre></details>
  </div>`;
}
function progStart() {
  progStartAt = Date.now();
  progStage = 1;
  progSetSteps();
  clearInterval(progTimer);
  progTimer = setInterval(() => {
    const t = $("#ptime"); if (t) t.textContent = ((Date.now() - progStartAt) / 1000).toFixed(1) + "s";
    const bar = $("#barin");
    if (bar) {
      const cur = parseFloat(bar.style.width) || 0;
      const cap = progStage >= 4 ? 96 : Math.min(90, 14 + progStage * 18);
      if (cur < cap) setBar(Math.min(cap, cur + 0.5));
    }
  }, 180);
}
function progStop() { clearInterval(progTimer); progTimer = null; }
function setBar(pct) {
  const bar = $("#barin"), pc = $("#pct");
  if (bar) bar.style.width = pct + "%";
  if (pc) pc.textContent = Math.round(pct) + "%";
}
function progSetSteps() {
  $$("#psteps li").forEach((li, i) => { li.className = i + 1 < progStage ? "done" : i + 1 === progStage ? "on" : ""; });
}
function progHits(hits) {
  const el = $("#think-hits");
  if (!el) return;
  el.innerHTML = hits.length
    ? `<span class="th-lbl">查到 ${hits.length} 条</span>` + hits.map(e => `<button class="th-item" data-id="${e.id}">第${e.sec}节·${esc(clip(e.title, 18))}</button>`).join("")
    : `<span class="th-lbl">书里没有直接条目，会如实告诉你</span>`;
  el.querySelectorAll(".th-item").forEach(b => b.addEventListener("click", () => {
    state.browse = { q: "", sec: "", open: b.dataset.id };
    go("browse");
  }));
}
function progTick(text) {
  const raw = $("#raw");
  if (raw) { raw.textContent = text.slice(-6000); raw.scrollTop = raw.scrollHeight; }
  let stage = 2;
  if (text.includes('"tiers"')) stage = 3;
  if (text.includes('"advice"')) stage = 4;
  if (text.includes('"verdict"')) stage = Math.max(stage, 2);
  if (stage > progStage) { progStage = stage; progSetSteps(); }
  const pc = $("#pchars");
  if (pc) pc.textContent = `已生成 ${text.length} 字`;
  const bar = $("#barin");
  if (bar) {
    const base = 14 + (progStage - 2) * 18;
    const target = Math.min(96, base + (Date.now() - progStartAt) / 900);
    const cur = parseFloat(bar.style.width) || 0;
    if (cur < target) setBar(Math.min(96, cur + 3));
  }
}
function progDone() {
  progStop();
  progStage = STAGES.length + 1;   // 让五步全部落成「已完成」
  progSetSteps();
  setBar(100);
  const p = $("#prog");
  if (p) {
    p.classList.add("done");
    const t = p.querySelector(".ptitle");
    if (t) t.textContent = "已经算完，结论在下面";
    const pc = $("#pchars");
    if (pc) pc.textContent = "思考过程已保留，可展开看原文";
  }
}

/* ================= 主页 ================= */
const EXAMPLES = [
  "我 35 岁，刚被裁，房贷每月 8000，先做什么？",
  "替朋友担保 30 万，该不该签？",
  "我妈 72 岁，一个人在老家，重点防什么？",
  "每天通勤两小时，值不值？",
  "刚查出糖尿病，生活要怎么改？",
  "想做个小网站收钱，要办哪些证？",
];
function modelLabel() {
  if (!canModel()) return "还没配置模型 —— 去「设置」贴入 API Key";
  const p = P(CFG.provider);
  return "模型：" + p.name + (CFG.model ? " · " + CFG.model : "");
}
function renderHome() {
  const has = !!state.result;
  app.innerHTML = `
  <section class="hero">
    <h1>先查书，<em>再给你结论</em>。</h1>
    <p>把两本循证生活指南装进这一页。写下你正在纠结的事，它先查 671 条书内条目，再按「寿命、时间精力、金钱、人身自由」分开算，分层给结论、给忠告。</p>
    <div class="stats">
      <div><b>${KB.stats.entries}</b>条条目</div>
      <div><b>${KB.stats.chapters}</b>节</div>
      <div><b>${KB.stats.grade.A}</b>条 A 级证据</div>
      <div><b>${KB.stats.dispute}</b>条标注争议</div>
    </div>
  </section>

  <div class="advice" id="advice">${adviceHTML()}</div>

  <section class="diag">
    <div class="ask">
      <label class="say" for="situation">说说你现在的事</label>
      <textarea id="situation" placeholder="越具体越好：年龄、城市、手上有多少钱、家里几口人、现在卡在哪。&#10;例如：我 35 岁，在广州，刚被裁，房贷每月 8000，存款只够半年，配偶收入一般。现在纠结是先找工作还是先做点小生意。">${esc(state.q)}</textarea>
      <p class="privacy">输入的内容会发给「设置」里选的那家模型服务商；涉及姓名、公司、账户，请先打码。</p>
      <div class="row">
        <button class="btn primary" id="go">开始算账</button>
        <button class="btn ghost" id="clear">清空</button>
        <span class="hint" id="hint">${esc(modelLabel())}</span>
      </div>
      <div class="chips" id="chips">${EXAMPLES.map(q => `<button class="chip">${esc(q)}</button>`).join("")}</div>
    </div>
    <aside class="aside">
      <h4>它会怎么算</h4>
      <ol>
        <li><b>先查书</b>：从 ${KB.stats.entries} 条里找出真正对得上的，查不到就说查不到</li>
        <li><b>核对证据</b>：A/B/C 分级，不把推断说成定论</li>
        <li><b>分开算账</b>：寿命、时间精力、金钱、人身自由互不折算</li>
        <li><b>分层给结论</b>：先急后缓、先重后轻，一条一句</li>
        <li><b>给忠告</b>：具体到下一步做什么、找谁办</li>
      </ol>
      <p class="aside-note">急症先打 120 / 119；有自杀念头先打 12356。</p>
    </aside>
  </section>

  <section class="result" id="result">${has ? resultHTML() : `<div class="dempty">还没有算过。写下一件正在困扰你的事，越具体越好。</div>`}</section>`;

  bindHome();
  if (has) afterResultMount();
}
function bindHome() {
  const ta = $("#situation");
  ta.addEventListener("input", () => { state.q = ta.value; });
  $("#go").addEventListener("click", runDiagnose);
  $("#clear").addEventListener("click", () => {
    state.q = ""; ta.value = ""; ta.focus();
    $("#hint").textContent = modelLabel();
  });
  $$("#chips .chip").forEach(c => c.addEventListener("click", () => {
    ta.value = c.textContent; state.q = ta.value; ta.focus();
  }));
  ta.addEventListener("keydown", ev => { if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); runDiagnose(); } });
  renderAdvice();
}

/* ================= 分层结论 ================= */
function refify(escaped) {
  return escaped.replace(/[（(]?\s*第\s*(\d+)\s*节\s*第\s*(\d+)\s*条\s*[）)]?/g, (m, s, n) => {
    const id = `${s}-${n}`;
    return E_BY_ID.has(id) ? `<button class="ref" data-id="${id}" title="第${s}节第${n}条">第${s}节第${n}条</button>` : m;
  });
}
function resultHTML() {
  const d = state.result;
  if (!d) return "";
  const tiers = d.tiers.map((t, i) => `
    <div class="tier" style="--i:${i}">
      <div class="tier-head"><span class="tier-no">${String(i + 1).padStart(2, "0")}</span><h3>${mdInline(t.title)}</h3></div>
      <ul class="points">${t.points.map(p => `<li>${refify(esc(p))}</li>`).join("")}</ul>
    </div>`).join("");
  const advice = d.advice.length ? `
    <div class="advice-block" style="--i:${d.tiers.length}">
      <h3><span>忠告与建议</span><small>照这个顺序做</small></h3>
      <ol class="advice-list">${d.advice.map(a => `<li>${refify(esc(a))}</li>`).join("")}</ol>
    </div>` : "";
  const hits = state.hits;
  const srcs = hits.length ? `<div class="srcs"><span class="srcs-lbl">本次查到</span>${hits.map(e => `<button class="src" data-id="${e.id}">第${e.sec}节·${esc(clip(e.title, 18))}</button>`).join("")}</div>` : "";
  const m = state.meta || {};
  return `<div class="res-head">
      <span class="kicker">结论</span>
      <h2 class="verdict">${refify(esc(d.verdict))}</h2>
      ${d.notFound ? `<p class="notfound">${mdInline(d.notFound)}</p>` : ""}
    </div>
    <div class="tiers">${tiers}</div>
    ${advice}
    ${srcs}
    <div class="res-foot">
      <span class="meta">${esc(m.model || "")}${m.sec ? " · " + m.sec + "s" : ""}${m.chars ? " · " + m.chars + " 字" : ""}</span>
      <button class="btn ghost" id="copy">复制结论</button>
      <button class="btn" id="again">再问一个</button>
    </div>`;
}
function afterResultMount() {
  $$("#result .ref, #result .src").forEach(b => b.addEventListener("click", () => {
    state.browse = { q: "", sec: "", open: b.dataset.id };
    go("browse");
  }));
  const again = $("#again");
  if (again) again.addEventListener("click", () => {
    state.result = null; state.meta = null; state.hits = [];
    renderHome();
    window.scrollTo({ top: 0, behavior: "smooth" });
    setTimeout(() => { const t = $("#situation"); if (t) t.focus(); }, 300);
  });
  const copy = $("#copy");
  if (copy) copy.addEventListener("click", async () => {
    const d = state.result;
    const txt = [d.verdict, "", ...d.tiers.map((t, i) => `${i + 1}. ${t.title}\n` + t.points.map(p => "   - " + p).join("\n")), "", "忠告与建议", ...d.advice.map((a, i) => `${i + 1}. ${a}`), d.notFound ? "\n说明：" + d.notFound : ""].join("\n");
    try { await navigator.clipboard.writeText(txt); copy.textContent = "已复制"; setTimeout(() => copy.textContent = "复制结论", 1500); }
    catch (e) { copy.textContent = "复制失败"; }
  });
}

/* ================= 诊断流程 ================= */
async function runDiagnose() {
  if (state.running) return;
  const ta = $("#situation");
  const q = (ta.value || "").trim();
  if (q.length < 6) { toast("再多写两句：年龄、城市、钱、卡在哪。"); ta.focus(); return; }
  state.q = q;
  if (!canModel()) {
    state.view = "settings"; render();
    return;
  }

  state.running = true;
  state.result = null; state.meta = null; state.hits = [];
  const goBtn = $("#go"); goBtn.disabled = true; goBtn.innerHTML = `<span class="spin"></span>算账中`;
  $("#hint").textContent = "正在查书…";
  $("#result").innerHTML = progHTML();
  progStart();
  state.abort = new AbortController();
  $("#stop").addEventListener("click", () => state.abort && state.abort.abort());
  window.scrollTo({ top: Math.max(0, $("#result").offsetTop - 90), behavior: "smooth" });

  const { hits, htll, block } = buildSources(q);
  state.hits = hits;
  progHits(hits);
  progStage = 2; progSetSteps();
  setBar(14);
  $("#pchars").textContent = hits.length ? `命中 ${hits.length} 条，交给模型分层次` : "没有直接条目，交给模型如实说明";

  const messages = [
    { role: "system", content: SYS_RULES + "\n\n" + block },
    { role: "user", content: q },
  ];
  const t0 = Date.now();
  try {
    const raw = await callLLM({
      messages, signal: state.abort.signal, temperature: 0.3,
      onDelta: progTick,
    });
    const d = sanitize(parseJSON(raw));
    progDone();
    state.result = d;
    state.meta = {
      model: (P(CFG.provider).name + " · " + (CFG.model || P(CFG.provider).model || "")).trim(),
      sec: ((Date.now() - t0) / 1000).toFixed(1),
      chars: raw.length,
    };
    /* 思考进度面板保留在结论上方，作为「怎么算出来的」记录 */
    const box = document.createElement("div");
    box.className = "res-body";
    box.innerHTML = resultHTML();
    $("#result").appendChild(box);
    afterResultMount();
    box.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (e) {
    progStop();
    if (e.name === "AbortError") {
      $("#result").innerHTML = `<div class="notice">已停止。可以改一下问题再算。</div>`;
    } else {
      $("#result").innerHTML = `<div class="notice bad"><b>这次没算出来。</b><br>${mdInline(e.message)}</div>`;
    }
  } finally {
    state.running = false; state.abort = null;
    goBtn.disabled = false; goBtn.textContent = "开始算账";
    $("#hint").textContent = modelLabel();
    renderNav();
  }
}
function toast(msg) {
  const hint = $("#hint");
  if (!hint) return;
  hint.textContent = msg;
  hint.classList.remove("shake");
  void hint.offsetWidth;
  hint.classList.add("shake");
}

/* ================= 渲染：条目浏览 ================= */
function renderBrowse() {
  const st = state.browse;
  const q = st.q.trim();
  const inSec = st.sec ? KB.entries.filter(e => e.sec === st.sec) : null;
  let list;
  if (q) list = searchEntries(q, 60);
  else if (inSec) list = inSec;
  else list = KB.entries.slice(0, 60);
  if (st.open && !list.some(e => e.id === st.open) && E_BY_ID.has(st.open)) list = [E_BY_ID.get(st.open), ...list];
  const chapter = st.sec ? KB.chapters.find(c => c.n === st.sec) : null;
  const count = q ? `${list.length} 条匹配` : st.sec ? `${list.length} 条` : `共 ${KB.entries.length} 条，先显示前 60 条（按节浏览或搜索更准）`;

  app.innerHTML = `
  <div class="browse">
    <aside class="side">
      <h4>34 节</h4>
      <button data-sec="" class="${st.sec ? "" : "on"}">全部条目 <i>${KB.entries.length}</i></button>
      ${KB.chapters.map(c => `<button data-sec="${c.n}" class="${st.sec === c.n ? "on" : ""}">${esc(c.title)} <i>${c.entries.length}</i></button>`).join("")}
    </aside>
    <div>
      <div class="toolbar">
        <input class="inp" id="bq" type="search" placeholder="搜条目：结婚 / 裁员 / 血压 / 担保 / 留学……" value="${esc(st.q)}">
        <span class="count">${esc(count)}</span>
      </div>
      ${chapter ? `<div class="chapter-intro">${chapter.intro.map(p => `<p>${mdInline(p)}</p>`).join("")}</div>` : ""}
      <div id="list">${list.length ? list.map(entryCard).join("") : `<div class="empty">没有匹配的条目。换个更短的关键词，或者回「诊断」里问。</div>`}</div>
    </div>
  </div>`;

  const bq = $("#bq");
  bq.addEventListener("input", () => {
    st.q = bq.value; st.sec = ""; st.open = "";
    const pos = bq.selectionStart;
    renderBrowse(); $("#bq").focus(); $("#bq").setSelectionRange(pos, pos);
  });
  $$(".side [data-sec]").forEach(b => b.addEventListener("click", () => {
    st.sec = b.dataset.sec; st.q = ""; st.open = ""; renderBrowse();
  }));
  $$(".entry").forEach(el => {
    if (st.open && el.dataset.id === st.open) el.classList.add("open");
    el.addEventListener("click", ev => {
      if (ev.target.closest("a,button")) return;
      const was = el.classList.contains("open");
      $$(".entry.open").forEach(x => x.classList.remove("open"));
      if (!was) el.classList.add("open");
      st.open = was ? "" : el.dataset.id;
    });
  });
  if (st.open) {
    const el = document.querySelector(`.entry[data-id="${CSS.escape(st.open)}"]`);
    if (el) { el.classList.add("open"); el.scrollIntoView({ block: "center", behavior: "smooth" }); }
  }
  if (!q && !st.sec && !st.open) window.scrollTo({ top: 0 });
}
function entryCard(e) {
  const ratioCls = e.ratio === "极高" ? "ok" : e.ratio === "高" ? "brand" : "";
  return `<article class="entry" data-id="${esc(e.id)}">
    <div class="h">
      <span class="no">${e.sec}-${e.n}</span>
      <span class="t">${esc(e.title)}</span>
    </div>
    <div class="say">${mdInline(e.human)}</div>
    <div class="tags">
      <span class="pill">第${e.sec}节 · ${esc(e.chapter)}</span>
      <span class="pill ${ratioCls}">性价比 ${e.ratio}</span>
      <span class="pill">收益 ${e.level || "—"}${e.lens ? " · " + esc(e.lens) : ""}</span>
      <span class="pill">证据 ${e.grade || "—"}</span>
      ${e.dispute ? '<span class="pill warn">有争议</span>' : ""}
      ${e.todo ? '<span class="pill warn">待核实</span>' : ""}
    </div>
    <div class="detail"><dl>
      ${e.cost ? `<dt>成本</dt><dd>${mdInline(e.cost)}</dd>` : ""}
      ${e.gain ? `<dt>收益</dt><dd>${mdInline(e.gain)}</dd>` : ""}
      ${e.src ? `<dt>来源</dt><dd class="small">${mdInline(e.src)}</dd>` : ""}
      ${e.note ? `<dt>备注</dt><dd class="note">${mdInline(e.note)}</dd>` : ""}
      <dt>原文</dt><dd class="small muted">第 ${e.sec} 节第 ${e.n} 条 · ${esc(e.chapter)}</dd>
    </dl></div>
  </article>`;
}

/* ================= 渲染：延寿参考 ================= */
function renderLonger() {
  app.innerHTML = `<div class="doc">
    <h2>《程序员延寿指南》</h2>
    <p class="muted small">geekan/HowToLiveLonger，单一口径：全因死亡率（ACM）。这里的条目多为知乎、搜狐、网易等二手转述，证据强度参差。</p>
    <div class="warn-box"><b>使用口径：</b>它只作参考。与《高性价比人生指南》冲突时，以《高性价比人生指南》为准。头部「降低 66.67% 全因死亡率 / 多活约 20 年」是作者自己承认无法简单叠加的理论值，不能当承诺引用。</div>
    ${KB.htll.map((s, i) => `<details class="acc" ${state.longer.open === String(i) ? "open" : ""} data-i="${i}">
      <summary>${esc(s.title)}</summary>
      <div class="content">${mdBlock(s.text)}</div>
    </details>`).join("")}
    <p class="small muted" style="margin-top:18px">来源：<a href="https://github.com/geekan/HowToLiveLonger" target="_blank" rel="noopener">github.com/geekan/HowToLiveLonger</a></p>
  </div>`;
  $$("details.acc").forEach(d => d.addEventListener("toggle", () => { if (d.open) state.longer.open = d.dataset.i; }));
}

/* ================= 渲染：设置 ================= */
function renderSettings() {
  const p = P(CFG.provider);
  app.innerHTML = `<div class="settings">
    <h2>设置</h2>
    <p class="muted small">知识库已在你打开的这个文件里，完全离线。只有算账这一步要用模型。</p>

    <section class="card">
      <h3>1. 选服务商</h3>
      <div class="field">
        <label class="lbl">服务商</label>
        <select class="inp" id="prov">
          ${PROVIDERS.map(x => `<option value="${x.id}" ${x.id === CFG.provider ? "selected" : ""}>${esc(x.name)}${x.free ? "（有免费额度）" : ""}</option>`).join("")}
        </select>
        <div class="hint">${esc(p.note || "")}${p.keyUrl ? ` · <a href="${p.keyUrl}" target="_blank" rel="noopener">去申请 Key ↗</a>` : ""}</div>
      </div>
      <div class="two">
        <div class="field">
          <label class="lbl">模型名（留空用默认）</label>
          <input class="inp" id="model" list="mlist" placeholder="${esc(p.model || "如 ep-xxxx")}" value="${esc(CFG.model)}">
          <datalist id="mlist">${(p.models || []).map(m => `<option value="${esc(m)}">`).join("")}</datalist>
        </div>
        <div class="field">
          <label class="lbl">接口地址（一般不用改）</label>
          <input class="inp" id="base" placeholder="${esc(p.base || "https://…/v1/chat/completions")}" value="${esc(CFG.base)}">
        </div>
      </div>
    </section>

    <section class="card">
      <h3>2. 贴入 API Key</h3>
      <div class="field">
        <input class="inp" id="key" type="password" autocomplete="off" spellcheck="false" placeholder="${keyOptional() ? "本机 Ollama 不需要 Key，留空即可" : hasKey() ? "已保存一个 Key（留空则不改）" : "sk-…"}">
        <div class="hint">
          ${keyOptional() ? "选的是本机模型：不填 Key，内容也不会发到任何服务器。" : "Key 只发给上面这个服务商，不经过本页面作者或任何第三方。"}
          ${CFG.remember ? "当前勾选了「记住」，Key 以明文存在本机浏览器的 localStorage 里——公用电脑别勾。" : "默认只放在内存里，关掉页面就没。"}
        </div>
      </div>
      <label class="check"><input type="checkbox" id="remember" ${CFG.remember ? "checked" : ""}> <span>在这台电脑上记住 Key（明文存本地，方便下次打开）</span></label>
      <div class="row" style="margin-top:10px">
        <button class="btn" id="test">测试连接</button>
        <button class="btn primary" id="save">保存</button>
        <button class="btn ghost" id="clear">清除本机数据</button>
      </div>
      <div class="status" id="tstatus"></div>
    </section>

    <section class="card">
      <h3>3. 怎么申请一个 Key</h3>
      <ol class="small guide-steps">
        ${(GUIDE[CFG.provider] || []).map(s => `<li>${mdInline(s)}</li>`).join("")}
      </ol>
      <div class="hint">不想花钱：硅基流动有免费模型，且允许网页直接调用，最适合双击打开用；腾讯混元 lite、智谱 flash 也有免费额度，但可能拦网页直连。豆包需要先建「推理接入点」。</div>
    </section>

    <section class="card">
      <h3>关于这个页面</h3>
      <div class="kv">
        <span>正文一</span><span><b>HowToLiveBetter</b>《高性价比人生指南》· ${KB.stats.chapters} 节 · ${KB.stats.entries} 条 · CC BY 4.0</span>
        <span>证据分布</span><span>A ${KB.stats.grade.A} · B ${KB.stats.grade.B} · C ${KB.stats.grade.C}</span>
        <span>标记</span><span>争议 ${KB.stats.dispute} 条 · 待核实 ${KB.stats.todo} 条</span>
        <span>正文二</span><span><b>HowToLiveLonger</b>《程序员延寿指南》· ${KB.stats.htllSections} 节 · 仅作参考</span>
        <span>数据构建</span><span>${esc(KB.generated.slice(0, 10))} · 打开即离线可用</span>
      </div>
      <div class="notice" style="margin-top:14px">
        本页只做检索与转述，不构成医疗、法律或投资建议。急症先打 120/119，有自杀念头先打 12356。
        条目里的金额、法条、剂量都可能过期，重要决定请核对原文来源和当地官方口径。
      </div>
      <div class="hint">分发给别人：把 <b>人生指南.html</b> 一个文件发过去即可，不用装任何东西；对方自己贴 Key。</div>
    </section>
  </div>`;

  const prov = $("#prov");
  const syncProv = () => {
    const np = P(prov.value);
    const m = $("#model"), b = $("#base");
    m.placeholder = np.model || "如 ep-xxxx";
    m.value = "";
    b.placeholder = np.base || "https://…/v1/chat/completions";
    b.value = "";
    CFG.provider = prov.value; CFG.model = ""; CFG.base = "";
    $("#mlist").innerHTML = (np.models || []).map(x => `<option value="${esc(x)}">`).join("");
    $("#key").placeholder = np.id === "ollama" ? "本机 Ollama 不需要 Key，留空即可" : (hasKey() ? "已保存一个 Key（留空则不改）" : "sk-…");
    $("#tstatus").textContent = "";
  };
  prov.addEventListener("change", syncProv);
  $("#save").addEventListener("click", () => {
    CFG.provider = prov.value;
    CFG.model = $("#model").value.trim();
    CFG.base = $("#base").value.trim();
    CFG.remember = $("#remember").checked;
    const kv = $("#key").value.trim();
    if (kv) memoryKey = kv;
    try {
      if (CFG.remember && memoryKey) localStorage.setItem(LS_KEY, memoryKey);
      else localStorage.removeItem(LS_KEY);
    } catch (e) { }
    saveCfg(); renderNav();
    $("#tstatus").textContent = "已保存。";
    $("#key").value = "";
  });
  $("#clear").addEventListener("click", () => {
    if (!confirm("清除本机保存的配置、API Key 和结果？")) return;
    try { localStorage.removeItem(LS_CFG); localStorage.removeItem(LS_KEY); } catch (e) { }
    memoryKey = ""; CFG = loadCfg(); state.result = null; renderNav(); renderSettings();
  });
  $("#test").addEventListener("click", async () => {
    const st = $("#tstatus");
    const kv = $("#key").value.trim() || memoryKey;
    if (!kv && P(prov.value).id !== "ollama" && !(CFG.proxy && PROXY)) { st.innerHTML = '<span class="bad-text">先贴一个 Key，或保存后再测试。</span>'; return; }
    const keepKey = memoryKey, keepCfg = { ...CFG };
    memoryKey = kv; CFG.provider = prov.value; CFG.model = $("#model").value.trim(); CFG.base = $("#base").value.trim();
    st.innerHTML = '<span class="muted">连接中…</span>';
    try {
      const { url, model } = endpoint();
      if (!url || !model) throw new Error("接口地址或模型名为空");
      const t = await callLLM({ messages: [{ role: "user", content: "只回复两个字：可用" }], max_tokens: 8, temperature: 0, stream: false });
      st.innerHTML = `<span class="ok-text">连接成功：${esc(model)} 回复「${esc(clip(t.trim(), 30))}」</span>`;
    } catch (e) {
      st.innerHTML = `<span class="bad-text">${mdInline(e.message)}</span>`;
    }
    memoryKey = keepKey; CFG = keepCfg;
  });
}

/* ================= 路由 ================= */
function renderNav() {
  $$("#nav [data-view]").forEach(b => b.classList.toggle("on", b.dataset.view === state.view));
  const g = $("#gbtn");
  if (!g) return;
  if (!canModel()) { g.textContent = "模型 · 未配置"; g.className = "gbtn bad"; }
  else { g.textContent = "模型 · " + P(CFG.provider).name.replace(/\s.*/, ""); g.className = "gbtn live"; }
}
function render() {
  renderNav();
  if (state.view === "home") renderHome();
  else if (state.view === "browse") renderBrowse();
  else if (state.view === "longer") renderLonger();
  else renderSettings();
}
function go(v) {
  if (state.running) return;
  state.view = v;
  render();
  if (v !== "home") window.scrollTo({ top: 0 });
}
document.addEventListener("click", ev => {
  const nextAdv = ev.target.closest("#adv-next");
  if (nextAdv) {
    state.advice.idx = (state.advice.idx == null ? 1 : state.advice.idx + 1) % ADV_POOL.length;
    renderAdvice();
    return;
  }
  const advTitle = ev.target.closest(".advice-title");
  if (advTitle) {
    state.browse = { q: "", sec: "", open: advTitle.dataset.id };
    go("browse");
    return;
  }
  const b = ev.target.closest("[data-view]");
  if (b) { ev.preventDefault(); go(b.dataset.view); }
});
$("#gbtn").addEventListener("click", () => go("settings"));

/* 每 30 秒看一次时段：跨过 15 分钟就自动换一条忠告 */
setInterval(() => {
  if (state.view !== "home" || state.running) return;
  if (!state.advice.slot || adviceSlot() !== state.advice.slot) renderAdvice();
}, 30000);

/* 调试钩子：不影响正常使用，方便本机验证检索和算账链路 */
window.__lg = {
  KB, state, searchEntries, searchHtll, scoreEntries, buildSources, parseJSON, sanitize,
  setKey: k => { memoryKey = k; },
  cfg: () => CFG,
  setCfg: c => { Object.assign(CFG, c); saveCfg(); },
};

render();
})();
