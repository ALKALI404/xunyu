#!/usr/bin/env node
// scripts/notify-launch.mjs —— 功能上线通知：发微信给彭艳
// 用法：node scripts/notify-launch.mjs "保险术语库" [--dry]
import { sendToPengYan } from './wechat-send.mjs';

const name = String(process.argv[2] || '').trim();
const dry = process.argv.includes('--dry');
if (!name) { console.error('用法: node notify-launch.mjs "功能名" [--dry]'); process.exit(2); }

const text = `保单助理：${name} 已上线，可以开始用了`;
console.log('  待发：' + text);
if (dry) process.exit(0);

try {
  await sendToPengYan(text);
  console.log('  ✅ 已发给彭艳');
} catch (e) {
  console.error('  ❌ 发送失败：' + String(e.message).slice(0, 200));
  process.exit(1);
}
