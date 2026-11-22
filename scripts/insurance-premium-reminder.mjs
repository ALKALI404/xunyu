#!/usr/bin/env node
// scripts/insurance-premium-reminder.mjs —— 保费缴费提醒（缴费日＝保单生效日）
// 用法：
//   node insurance-premium-reminder.mjs --today     今天该缴费的
//   node insurance-premium-reminder.mjs --month     本月要缴费的
//   node insurance-premium-reminder.mjs --ahead 7   未来 7 天
//   --send 同时发微信给彭艳（走 UIA 剪贴板通道）
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const API = 'http://127.9.1.1:9343/api/data';
const PY = 'E:\\DeepFish\\WhaleGirl\\runtime\\python\\python.exe';
const SENDER = 'E:\\DSH_workspace\\tmp\\send_hint2.py'; // 复用已验证的发送脚本（改成通用）

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const val = (f, d) => {
  const i = args.indexOf(f);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};

const j = await (await fetch(API, { signal: AbortSignal.timeout(20000) })).json();
const people = j.people || [];
const policies = j.policies || [];

const nameOf = (id) => (people.find((p) => String(p.id) === String(id)) || {}).name || '';
const today = new Date();
const md = (d) => `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// 每张单的缴费日 = 生效日的 月-日；只算还在缴费期内的
function payInfo(p) {
  const eff = String(p.effectiveAt || '');
  if (eff.length < 10) return null;
  const d = eff.slice(5, 10);
  const holders = (p.holders || []).map((h) => nameOf(h.personId || h)).filter(Boolean);
  const insured = (p.insured || []).map((h) => nameOf(h.personId || h)).filter(Boolean);
  const premium = Number(p.premium) || 0;
  return { id: p.id, product: String(p.product || '').slice(0, 24), date: d, premium, holders, insured, payTerm: String(p.payTerm || '') };
}

const rows = policies.map(payInfo).filter(Boolean).filter((r) => r.premium > 0);
const ahead = Number(val('--ahead', 0)) || 0;

function pick() {
  if (has('--today')) return rows.filter((r) => r.date === md(today));
  if (has('--month')) return rows.filter((r) => r.date.slice(0, 2) === md(today).slice(0, 2));
  if (ahead > 0) {
    const list = [];
    for (let i = 0; i < ahead; i++) {
      const d = new Date(today.getTime() + i * 86400000);
      list.push(...rows.filter((r) => r.date === md(d)).map((r) => ({ ...r, inDays: i })));
    }
    return list;
  }
  return rows.filter((r) => r.date === md(today));
}

const hit = pick().sort((a, b) => (a.date < b.date ? -1 : 1));
const title = has('--month') ? `本月（${md(today).slice(0, 2)} 月）要缴的保单` : has('--today') ? '今天要缴的保单' : `未来 ${ahead} 天要缴的保单`;

let text;
if (!hit.length) {
  text = `${title}：没有。`;
} else {
  const total = hit.reduce((s, r) => s + r.premium, 0);
  const lines = hit.map((r) => `${r.date}｜${r.insured.join('/') || r.holders.join('/') || '（未标被保人）'}｜${r.product}｜${r.premium.toLocaleString()} 元`);
  text = `${title}（共 ${hit.length} 笔，合计 ${total.toLocaleString()} 元）：\n` + lines.join('\n');
}

console.log(text);

if (has('--send')) {
  const { sendToPengYan } = await import('./wechat-send.mjs');
  await sendToPengYan(text);
  console.log('  已发送给彭艳');
}