#!/usr/bin/env node
// scripts/insurance-daily-brief.mjs —— 保单助理每日 9:00 日程汇报（发彭艳微信）
//
// 内容（每次按今天算）：
//   ① 今天过生日的客户
//   ② 明天过生日的客户（提前一天提醒）
//   ③ 本月过生日的客户（只在每月 1 号统一列全月）
//   ④ 今天要缴的保单
//   ⑤ 未来 7 天要缴的保单
//   ⑥ 本月要缴的保单（只在每月 1 号列全月）
//
// 口径：缴费日 = 保单生效日的「月-日」；生日取 people.birthDate 的「月-日」。
// 用法：node scripts/insurance-daily-brief.mjs [--dry]
import fs from 'node:fs';

const API = 'http://127.9.1.1:9343/api/data';
const dry = process.argv.includes('--dry');

const j = await (await fetch(API, { signal: AbortSignal.timeout(20000) })).json();
const people = (j.people || []).filter((p) => p && p.name);
const policies = j.policies || [];

const pad = (n) => String(n).padStart(2, '0');
const md = (d) => `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const asArg = (process.argv.find((a) => a.startsWith('--as=')) || '').slice(5);
const today = asArg ? new Date(asArg + 'T09:00:00') : new Date();
const isFirstOfMonth = today.getDate() === 1;

const tomorrow = new Date(today.getTime() + 86400000);
const thisMonth = pad(today.getMonth() + 1);
const monthName = `${Number(thisMonth)} 月`;

// ── 生日 ───────────────────────────────────────────────
const mdOf = (s) => {
  const t = String(s || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t) || /(\d{2})-(\d{2})$/.exec(t);
  if (!m) return null;
  return m.length === 4 ? `${m[2]}-${m[3]}` : `${m[1]}-${m[2]}`;
};

const birthdays = people
  .map((p) => ({ name: p.name, md: mdOf(p.birthDate), year: String(p.birthDate || '').slice(0, 4) }))
  .filter((x) => x.md);

const bToday = birthdays.filter((x) => x.md === md(today));
const bTomorrow = birthdays.filter((x) => x.md === md(tomorrow));
const bMonth = birthdays.filter((x) => x.md.slice(0, 2) === thisMonth);

// ── 缴费 ───────────────────────────────────────────────
const nameOf = (id) => (people.find((p) => String(p.id) === String(id)) || {}).name || '';
const payRows = policies
  .map((p) => {
    const eff = String(p.effectiveAt || '');
    if (eff.length < 10) return null;
    const premium = Number(p.premium) || 0;
    if (!premium) return null;
    const holders = (p.holders || []).map((h) => nameOf(h.personId || h)).filter(Boolean);
    const insured = (p.insured || []).map((h) => nameOf(h.personId || h)).filter(Boolean);
    return { id: p.id, product: String(p.product || '').slice(0, 18), md: eff.slice(5, 10), premium, who: insured[0] || holders[0] || '' };
  })
  .filter(Boolean);

const pToday = payRows.filter((r) => r.md === md(today));
const pMonth = payRows.filter((r) => r.md.slice(0, 2) === thisMonth);

const in7 = [];
for (let i = 1; i <= 7; i++) {
  const d = new Date(today.getTime() + i * 86400000);
  for (const r of payRows) if (r.md === md(d)) in7.push({ ...r, inDays: i });
}

// ── 组装（短句，一行一件事）─────────────────────────────
// 2026-11-08 主人定：今天没有生日、没有缴费，就不发（只记一条日志）。
const hasContent = Boolean(
  bToday.length || bTomorrow.length || pToday.length || in7.length ||
  (isFirstOfMonth && (bMonth.length || pMonth.length))
);

const lines = [];
lines.push(`保单助理 · ${today.getMonth() + 1}月${today.getDate()}日 日程`);

if (bToday.length) lines.push(`今天生日：${bToday.map((x) => x.name).join('、')}`);
if (bTomorrow.length) lines.push(`明天生日（今天该约）：${bTomorrow.map((x) => x.name).join('、')}`);
// 不再写"今明两天没有客户生日"（没内容就整条不发）

if (isFirstOfMonth && bMonth.length) {
  lines.push(`本月生日共 ${bMonth.length} 位：${bMonth.map((x) => `${x.md.slice(3)}日 ${x.name}`).join('、')}`);
}

if (pToday.length) {
  lines.push(`今天要缴费 ${pToday.length} 笔：${pToday.map((r) => `${r.who} ${r.product} ${r.premium.toLocaleString()}`).join('；')}`);
}

if (in7.length) {
  lines.push(`未来 7 天：${in7.map((r) => `${r.md} ${r.who} ${r.premium.toLocaleString()}`).join('；')}`);
}

if (isFirstOfMonth && pMonth.length) {
  const total = pMonth.reduce((s, r) => s + r.premium, 0);
  lines.push(`本月要缴 ${pMonth.length} 笔，合计 ${total.toLocaleString()} 元：${pMonth.map((r) => `${r.md} ${r.who} ${r.premium.toLocaleString()}`).join('；')}`);
}

if (!hasContent) {
  console.log('今日无生日 / 无缴费，跳过不发送');
  try {
    fs.mkdirSync('E:/DSH_workspace/logs', { recursive: true });
    fs.appendFileSync('E:/DSH_workspace/logs/insurance-daily-brief.log',
      `[${new Date().toISOString()}] SKIP 无内容\n`, 'utf8');
  } catch { /* ignore */ }
  process.exit(0);
}

const text = lines.join('\n');
console.log(text.replace(/\n/g, ' / '));

if (dry) process.exit(0);

const { sendToPengYan } = await import('./wechat-send.mjs');
await sendToPengYan(text);
console.log('  已发送给彭艳');

try {
  fs.mkdirSync('E:/DSH_workspace/logs', { recursive: true });
  fs.appendFileSync('E:/DSH_workspace/logs/insurance-daily-brief.log',
    `[${new Date().toISOString()}] ${text.replace(/\n/g, ' | ')}\n`, 'utf8');
} catch { /* 日志写不进不影响发送 */ }
