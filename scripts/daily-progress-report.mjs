#!/usr/bin/env node
// scripts/daily-progress-report.mjs —— 每天 22:00 给主人一条进度汇报（走 QQ 桥私聊）
//
// 内容（一屏内）：
//   ① 今天做完了什么（worklist accepted + 交付回执）
//   ② 正在做什么（doing，谁在做）
//   ③ 卡住了什么（人工槽位 + 待验收超 45 分钟）
//   ④ 今天花的钱（token 账本当天）
//   ⑤ 明天第一件
//
// 用法：node scripts\daily-progress-report.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';

const W = 'E:\\DSH_workspace';
const BRIDGE = 'E:\\DeepFish\\qq-bridge-0.2.1-r1\\qq-bridge-0.2.1-r1';
const dry = process.argv.includes('--dry');
const REPORT_DIR = path.join(W, 'state', '进度日报');
const OUTBOX = path.join(W, 'state', '进度日报', 'outbox.jsonl');   // 没发出去的排队，等主人在 QQ 说话时给他

const read = (p, d = null) => { try { return fs.readFileSync(p, 'utf8'); } catch { return d; } };
const tokens = (s) => String(s || '').toUpperCase();

// ── 台账 ─────────────────────────────────────────────
const rows = String(read(path.join(W, 'state', 'worklist.jsonl'), ''))
  .split(/\r?\n/).filter(Boolean)
  .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

const cur = new Map();
const today = new Date().toISOString().slice(0, 10);
const doneToday = new Set();
for (const r of rows) {
  if (!r.id) continue;
  const c = cur.get(r.id) || {};
  Object.assign(c, r);
  cur.set(r.id, c);
  if (tokens(r.state) === 'DONE' && new Date(r.t || 0).toISOString().slice(0, 10) === today) doneToday.add(r.ticket || r.id);
}
const all = [...cur.values()];
const doing = all.filter((v) => tokens(v.state) === 'DOING');
const submitted = all.filter((v) => tokens(v.state) === 'SUBMITTED');
const queued = all.filter((v) => tokens(v.state) === 'QUEUED');

// ── 人工槽位 ─────────────────────────────────────────
let parked = [];
try {
  const idx = JSON.parse(read(path.join(W, 'state', '人工槽位', 'index.json'), '{}'));
  parked = idx.items || [];
} catch { /* 空 */ }

// ── 今日 token ───────────────────────────────────────
let costLine = '（账本读不到）';
try {
  const out = (await import('node:child_process')).execFileSync(process.execPath, [path.join(W, 'scripts', 'token-report.mjs'), '--days', '1'], { encoding: 'utf8', timeout: 60000 });
  const m = out.match(/¥([\d,\.]+)\s*$/m) || out.match(/¥([\d,\.]+)/);
  const shifts = out.match(/(\d+)\s*轮\s*\/\s*([\d,]+)\s*步/);
  costLine = m ? `¥${m[1]}${shifts ? `（${shifts[1]} 轮 / ${shifts[2]} 步）` : ''}` : '（解析失败）';
} catch { /* 保持默认 */ }

// ── 组装 ─────────────────────────────────────────────
const L = [];
L.push(`【${today} 进度】`);
L.push(`做完 ${doneToday.size} 张${doneToday.size ? '：' + [...doneToday].slice(0, 6).join('、') : ''}`);
if (doing.length) L.push(`在做 ${doing.length}：` + doing.slice(0, 6).map((v) => `${v.ticket}→${v.target || '?'}`).join('、'));
if (submitted.length) L.push(`待验收 ${submitted.length}：` + submitted.slice(0, 6).map((v) => v.ticket).join('、'));
if (queued.length) L.push(`排队 ${queued.length}`);
if (parked.length) L.push(`人工槽位 ${parked.length}：` + parked.slice(0, 4).map((x) => `${x.ticket}(${x.kind})`).join('、'));
L.push(`花费 ${costLine}`);
L.push(`明天先做：${queued[0]?.ticket || doing[0]?.ticket || '（队列空）'}`);

const text = L.join('\n');
console.log(text.replace(/\n/g, ' / '));

// 留档：每天一份 markdown，永远可查
try {
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  fs.writeFileSync(path.join(REPORT_DIR, `${today}.md`), text + '\n', 'utf8');
} catch { /* 落盘失败不影响发送 */ }

if (dry) process.exit(0);

// ── 发 QQ（主人私聊）─────────────────────────────────
try {
  const cfg = JSON.parse(fs.readFileSync(path.join(BRIDGE, 'config.json'), 'utf8'));
  const owner = Number(cfg.ownerQQ || cfg.owner?.qq || 0);
  const token = String(cfg.consoleToken || read(path.join(BRIDGE, 'state', 'console-token'), '') || '').trim();
  if (!owner || !token) throw new Error('拿不到主人 QQ 号或 console-token');
  const r = await fetch('http://127.0.0.1:3100/api/send/private', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token, 'x-console-token': token },
    body: JSON.stringify({ userId: owner, message: text, agent: false }),
    signal: AbortSignal.timeout(20000),
  });
  console.log('  QQ 发送 → ' + r.status + ' ' + (await r.text()).slice(0, 80));
} catch (e) {
  console.log('  ❌ QQ 发送失败：' + String(e.message).slice(0, 120));
  fs.mkdirSync(path.join(W, 'logs'), { recursive: true });
  fs.appendFileSync(path.join(W, 'logs', 'daily-progress.log'), `[${new Date().toISOString()}] SEND-FAIL ${String(e.message).slice(0, 100)}\n`, 'utf8');
  try {
    fs.mkdirSync(REPORT_DIR, { recursive: true });
    fs.appendFileSync(OUTBOX, JSON.stringify({ at: new Date().toISOString(), day: today, text, why: String(e.message).slice(0, 120) }) + '\n', 'utf8');
    console.log('  已排进 outbox（主人在 QQ 说话时我补给他）');
  } catch { /* ignore */ }
  process.exitCode = 1;
}
