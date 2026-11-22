#!/usr/bin/env node
// scripts/wechat-send.mjs —— 发微信文字（默认发彭艳；测试一律发文件传输助手）
//
// 通道：bridge/bg_sender.py 的 WM_CHAR（PostMessage，不抢前台、不走剪贴板）
//
// 用法：
//   import { sendToPengYan, sendTest } from './wechat-send.mjs';
//   await sendToPengYan('正式内容');     // → 彭艳
//   await sendTest('测试内容');          // → 文件传输助手（**测试只能走这个**）
//   node scripts/wechat-send.mjs "文字"           → 彭艳
//   node scripts/wechat-send.mjs "文字" --test     → 文件传输助手
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PY = 'E:\\DeepFish\\WhaleGirl\\runtime\\python\\python.exe';
const ROOT = 'E:\\DeepFish\\WhaleGirl';
const TMP_PY = 'E:\\DSH_workspace\\tmp\\_bg_send.py';
const TMP_TXT = 'E:\\DSH_workspace\\tmp\\_bg_send.txt';
const TMP_CHAT = 'E:\\DSH_workspace\\tmp\\_bg_chat.json';

// 主人 2026-11-08：**测试信息一律发文件传输助手**，不许发到彭艳那里。
const PENGYAN = ['彭艳(大滟）', '彭艳(大滟)', '彭艳'];
const FILEHELPER = ['文件传输助手', 'File Transfer'];

const isGhost = (s) => /^[\^%+~!@#$*_]{0,3}[a-zA-Z0-9]$/.test(String(s || '').trim());

const PY_CODE = `
import json, os, sys
ROOT = r"${ROOT}"
for p in (ROOT, os.path.join(ROOT, "bridge"), os.path.join(ROOT, "examples")):
    if p not in sys.path: sys.path.insert(0, p)
os.chdir(ROOT)

import bg_sender

text = open(r"${TMP_TXT}", encoding="utf-8").read()
aliases = json.load(open(r"${TMP_CHAT}", encoding="utf-8"))
cfg = json.load(open(os.path.join(ROOT, "config.json"), encoding="utf-8-sig"))
bg = ((cfg.get("wechat") or {}).get("bgSend") or {})
bg_sender.configure(bg)

ok, reason = bg_sender.send(
    text,
    chat=aliases,
    char_gap=float(bg.get("charGapMs") or 40) / 1000.0,
    verify=bool(bg.get("verify", True)),
    unhide=False,
    char_mode=str(bg.get("charMode") or "utf16"),
)
print("RESULT " + json.dumps({"ok": ok, "reason": reason}, ensure_ascii=False))
sys.exit(0 if ok else 4)
`;

async function sendTo(aliases, text) {
  const v = String(text || '');
  if (!v.trim()) throw new Error('拒绝发送：内容为空');
  if (isGhost(v)) throw new Error('拒绝发送：按键残渣（' + JSON.stringify(v.slice(0, 12)) + '）');

  fs.mkdirSync(path.dirname(TMP_PY), { recursive: true });
  fs.writeFileSync(TMP_PY, PY_CODE, 'utf8');
  fs.writeFileSync(TMP_TXT, v, 'utf8');
  fs.writeFileSync(TMP_CHAT, JSON.stringify(aliases), 'utf8');

  return await new Promise((resolve, reject) => {
    let out = '';
    const p = spawn(PY, [TMP_PY], { env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.stderr.on('data', (d) => { out += d.toString(); });
    p.on('exit', () => {
      const m = /RESULT (\{.*\})/.exec(out);
      if (m) {
        const r = JSON.parse(m[1]);
        if (r.ok) return resolve(r);
        return reject(new Error('桥通道发送失败：' + r.reason));
      }
      reject(new Error('桥通道异常：' + out.slice(-300)));
    });
  });
}

/** 正式消息 → 彭艳 */
export const sendToPengYan = (text) => sendTo(PENGYAN, text);

/** 测试消息 → 文件传输助手（不许发到客户） */
export const sendTest = (text) => sendTo(FILEHELPER, `【测试】${String(text || '')}`);

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const test = process.argv.includes('--test');
  const text = String(args[0] || '').trim();
  if (!text) { console.error('用法: node wechat-send.mjs "文字" [--test]'); process.exit(2); }
  try {
    const r = test ? await sendTest(text) : await sendToPengYan(text);
    console.log(`  ✅ ${test ? '已发文件传输助手' : '已发给彭艳'}（${r.reason || 'sent'}）`);
  } catch (e) {
    console.error('  ❌ ' + String(e.message).slice(0, 200));
    process.exit(1);
  }
}
