#!/usr/bin/env node
// scripts/wechat-all-on.mjs —— 把整条微信链路一次开起来（主人 2026-11-09）
//
// 顺序（依赖在前）：
//   ① 鲸鲸内核（8787，node server.js）
//   ② 桥接 shim（9353，wg-shim.mjs）
//   ③ 桥（8790，start_bridge.py）
//   ④ watchdog + 会发微信的定时任务 重新启用
//   ⑤ 30 秒后自检三件事（桥 / shim / 内核）
//
// 前提：微信客户端已登录（旧手机扫码）。
import { execFileSync, spawn } from 'node:child_process';

const NODE = 'C:\\Program Files\\nodejs\\node.exe';
const PY = 'E:\\DeepFish\\WhaleGirl\\runtime\\python\\python.exe';
const WG = 'E:\\DeepFish\\WhaleGirl';
const SHIM_DIR = 'E:\\DSH-WeChat\\PengYan_Assistant\\脚本';
const TASKS = ['XunyuWgWatchdog', 'XunyuInsuranceDaily', 'XunyuPolicyIntake'];

const sh = (cmd, args) => {
  try { return execFileSync(cmd, args, { encoding: 'utf8', timeout: 60000 }); } catch (e) { return String(e.message); }
};
const ps = (cmd) => sh('powershell', ['-NoProfile', '-Command', cmd]).trim();
const listening = (port) => Number(ps(`(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Measure-Object).Count`)) > 0;
const run = (file, args, cwd) => {
  const c = spawn(file, args, { cwd, detached: true, stdio: 'ignore', windowsHide: true });
  c.unref();
};

// ① 内核
if (listening(8787)) console.log('  内核 8787：已在跑');
else { run(NODE, ['server.js'], WG); console.log('  内核 8787：已启动'); }

// ② shim
if (listening(9353)) console.log('  shim 9353：已在跑');
else { run(NODE, ['wg-shim.mjs'], SHIM_DIR); console.log('  shim 9353：已启动'); }

// ③ 桥
if (listening(8790)) console.log('  桥 8790：已在跑');
else { run(PY, ['start_bridge.py'], WG); console.log('  桥 8790：已启动（加载约 30 秒）'); }

// ④ 定时任务
for (const t of TASKS) {
  const out = sh('schtasks.exe', ['/Change', '/TN', t, '/ENABLE']);
  console.log(`  ${t}：` + (/SUCCESS|成功/.test(out) ? '已启用' : '启用失败/不存在'));
}

console.log('\n  等 30 秒后自检：node scripts\\wechat-status.mjs');
