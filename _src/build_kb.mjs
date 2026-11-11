/* 把两本书解析成离线知识库 site/kb.js
 *
 *   数据源（只读，不改原书）：
 *     <项目上一级>/guides/HowToLiveBetter/book/*.md   （671 条，34 节）
 *     <项目上一级>/guides/HowToLiveLonger/README.md   （参考）
 *
 *   目录可用环境变量覆盖：BOOK_DIR / HTLL_FILE
 *   node _src/build_kb.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
const GUIDE_ROOT = path.dirname(ROOT);
const BOOK = process.env.BOOK_DIR || path.join(GUIDE_ROOT, "guides", "HowToLiveBetter", "book");
const HTLL_FILE = process.env.HTLL_FILE || path.join(GUIDE_ROOT, "guides", "HowToLiveLonger", "README.md");
const OUT = path.join(ROOT, "site", "kb.js");

for (const [label, p] of [["HowToLiveBetter/book", BOOK], ["HowToLiveLonger/README.md", HTLL_FILE]]) {
  if (!fs.existsSync(p)) {
    console.error(`找不到 ${label}：${p}`);
    console.error("把 guides/ 放在 life-guide 的上一级，或用 BOOK_DIR / HTLL_FILE 指定路径。");
    process.exit(1);
  }
}

const COST_W = { money: { "0": 0, "少": 1, "多": 2 }, time: { "少": 0, "中": 1, "多": 2 }, will: { "否": 0, "些": 1, "是": 2 } };

function parseChapter(md, file) {
  const lines = md.split(/\r?\n/);
  let sec = null, entry = null, chapter = null;
  const flush = () => { if (entry && sec) sec.entries.push(entry); entry = null; };
  for (const raw of lines) {
    const line = raw.trimEnd();
    let m;
    if ((m = /^#{1,2} (\d+)\. (.+)$/.exec(line))) {
      flush();
      // 一章只认第一个编号标题；后面的「## 许可」之类是本章内容，不是新章
      if (!chapter) { chapter = { n: m[1], title: m[2].trim(), intro: [], entries: [], file }; sec = chapter; }
      continue;
    }
    if (/^#{1,2} /.test(line)) { flush(); sec = null; continue; }
    if (!sec) continue;
    if ((m = /^### (\d+)\. (.+)$/.exec(line))) {
      flush();
      entry = { sec: sec.n, n: m[1], title: m[2].trim(), cost: "", human: "", gain: "", grade: "", src: "", note: "", money: "", time: "", will: "", level: "", lens: "" };
      continue;
    }
    if ((m = /^\x3c!--\s*成本标签:\s*(.*?)\s*-->/.exec(line)) && entry) {
      for (const kv of m[1].split(/\s+/)) {
        const [k, v] = kv.split("=");
        if (k === "钱") entry.money = v;
        if (k === "时间") entry.time = v;
        if (k === "毅力") entry.will = v;
        if (k === "收益") entry.level = v;
        if (k === "口径") entry.lens = v;
      }
      continue;
    }
    if (entry) {
      if ((m = /^- 成本：(.*)$/.exec(line))) entry.cost = m[1];
      else if ((m = /^- 说人话：(.*)$/.exec(line))) entry.human = m[1];
      else if ((m = /^- 收益：(.*)$/.exec(line))) entry.gain = m[1];
      else if ((m = /^- 证据等级：\s*([ABC])/.exec(line))) entry.grade = m[1];
      else if ((m = /^- 来源：(.*)$/.exec(line))) entry.src = m[1];
      else if ((m = /^- 备注：(.*)$/.exec(line))) entry.note = m[1];
      continue;
    }
    if (line.trim()) sec.intro.push(line.trim());
  }
  flush();
  return chapter;
}

/* ---------- HowToLiveBetter ---------- */
const files = fs.readdirSync(BOOK).filter(f => /^\d+-.+\.md$/.test(f)).sort();
const chapters = [];
for (const f of files) {
  const md = fs.readFileSync(path.join(BOOK, f), "utf8");
  const sec = parseChapter(md, f);
  if (!sec) { console.warn("跳过（没解析出章节头）", f); continue; }
  chapters.push(sec);
}
chapters.sort((a, b) => Number(a.n) - Number(b.n));

const entries = [];
for (const s of chapters) {
  for (const e of s.entries) {
    e.id = `${s.n}-${e.n}`;
    e.chapter = s.title;
    e.dispute = /^争议/.test(e.note);
    e.todo = /待核实|TODO/.test(e.src + e.gain + e.note + e.cost);
    e.cs = (COST_W.money[e.money] ?? 0) + (COST_W.time[e.time] ?? 0) + (COST_W.will[e.will] ?? 0);
    e.ratio = e.level === "大" ? (e.cs === 0 ? "极高" : (e.cs <= 2 ? "高" : "一般"))
      : e.level === "中" ? (e.cs === 0 ? "高" : "一般") : "一般";
    e.hay = [e.title, e.human, e.cost, e.gain, e.note, e.src, e.chapter]
      .join("\n").replace(/\*\*/g, "").replace(/\\([*_])/g, "$1").toLowerCase();
    entries.push(e);
  }
}

/* ---------- HowToLiveLonger（参考，二手转述多） ---------- */
const htllRaw = fs.readFileSync(HTLL_FILE, "utf8");
const htll = [];
{
  const lines = htllRaw.split(/\r?\n/);
  let cur = null;
  const push = () => { if (cur && cur.text.join("\n").trim()) htll.push({ title: cur.title, text: cur.text.join("\n").trim() }); cur = null; };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const m = /^###+ (.+)$/.exec(line);
    if (m) { push(); cur = { title: m[1].replace(/^[\d.]+\s*/, "").trim(), text: [] }; continue; }
    if (cur) cur.text.push(line);
  }
  push();
}

/* ---------- 统计 ---------- */
const grade = { A: 0, B: 0, C: 0, "": 0 };
for (const e of entries) grade[e.grade || ""]++;
const stats = {
  chapters: chapters.length,
  entries: entries.length,
  grade,
  dispute: entries.filter(e => e.dispute).length,
  todo: entries.filter(e => e.todo).length,
  htllSections: htll.length,
};

const kb = {
  generated: new Date().toISOString(),
  source: {
    better: "eternity4719/HowToLiveBetter（CC BY 4.0）",
    longer: "geekan/HowToLiveLonger",
  },
  stats,
  chapters: chapters.map(s => ({ n: s.n, title: s.title, file: s.file, intro: s.intro, entries: s.entries.map(e => e.id) })),
  entries,
  htll,
};

fs.writeFileSync(OUT, "window.KB = " + JSON.stringify(kb) + ";\n", "utf8");
const size = Buffer.byteLength(fs.readFileSync(OUT, "utf8")) / 1048576;
console.log(`写出 ${path.basename(OUT)}  ${size.toFixed(2)}MB`);
console.log(`章节 ${stats.chapters} · 条目 ${stats.entries} · 证据 A${stats.grade.A}/B${stats.grade.B}/C${stats.grade.C} · 争议 ${stats.dispute} · 待核实 ${stats.todo} · 延寿节 ${stats.htllSections}`);
if (stats.entries !== 671) console.warn(`⚠ 条目数 ${stats.entries}，与 README 标注的 671 不一致`);
