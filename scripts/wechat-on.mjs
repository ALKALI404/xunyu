#!/usr/bin/env node
// scripts/wechat-on.mjs —— 恢复微信链路（旧手机登录后跑这条）
//
// 做三件事：① 起桥 ② 起 shim（若没在跑）③ 重新启用定时任务
// 起来后自检：桥 /health、shim /health、账号是否在线
import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';

const PY = 'E:\\DeepFish\\WhaleGirl\\runtime\\python\\python.exe';
const WG = 'E:\\DeepFish\\WhaleGirl';
const SHIM_DIR = 'E:\\DSH-WeChat\\PengYan_Assistant\\脚本';
const NODE = 'C:\\Program Files\\nodejs\\node.exe';
const TASKS = ['XunyuInsuranceDaily', 'XunyuPolicyIntake'];

const sh = (cmd, args) => {
  try { return execFileSync(cmd, args, { encoding: 'utf8', timeout: 60000 }); } catch (e) { return String(e.message); }
};

const run = (file, args, cwd) => {
  const c = spawn(file, args, { cwd, detached: true, stdio: 'ignore', windowsHide: true });
  c.unref();
};

// ① 桥
const bridgeAlive = (() => {
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-Command',
      "Get-NetTCPConnection -LocalPort 8790 -State Listen -ErrorAction SilentlyContinue | Measure-Object | Select-Object -ExpandProperty Count"],
      { encoding: 'utf8', timeout: 30000 });
    return Number(String(out).trim()) > 0;
  } catch { return false; }
})();
if (bridgeAlive) console.log('  桥：已在跑（8790 有人听）');
else { run(PY, ['start_bridge.py'], WG); console.log('  桥：已启动，等它加载（约 30 秒）'); }

// ② shim
const shimAlive = (() => {
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-Command',
      "Get-NetTCPConnection -LocalPort 9353 -State Listen -ErrorAction SilentlyContinue | Measure-Object | Select-Object -ExpandProperty Count"],
      { encoding: 'utf8', timeout: 30000 });
    return Number(String(out).trim()) > 0;
  } catch { return false; }
})();
if (shimAlive) console.log('  桥接 shim：已在跑（9353 有人听）');
else { run(NODE, ['wg-shim.mjs'], SHIM_DIR); console.log('  桥接 shim：已启动'); }

// ③ 定时任务
for (const t of TASKS) {
  const out = sh('schtasks.exe', ['/Change', '/TN', t, '/ENABLE']);
  console.log(`  ${t}：` + (/SUCCESS|成功/.test(out) ? '已启用' : '启用失败/不存在'));
}

console.log('\n  等 30 秒后自检：node scripts\\wechat-status.mjs');
