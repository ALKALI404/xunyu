#!/usr/bin/env node
// scripts/wechat-off.mjs —— 临时关掉微信链路（主人 2026-11-09：微信掉了，明早拿旧手机再拉起）
//
// 关掉的东西：
//   ① 桥进程（8790 / start_bridge.py）
//   ② 会往微信发消息的定时任务：XunyuInsuranceDaily（每日 9:00 日程）
//   ③ 收件箱巡检 XunyuPolicyIntake（没桥就收不到新文件，留着只会空转）
// 不动的东西：
//   内核 8787（它只是等消息，不主动发）、shim 9353、保单库、术语库
// 恢复：node scripts/wechat-on.mjs
import { execFileSync } from 'node:child_process';

const TASKS = ['XunyuInsuranceDaily', 'XunyuPolicyIntake'];

const sh = (cmd, args) => {
  try { return execFileSync(cmd, args, { encoding: 'utf8', timeout: 60000 }); } catch (e) { return String(e.message); }
};

// ① 停桥
try {
  const ps = sh('powershell', ['-NoProfile', '-Command',
    "Get-CimInstance Win32_Process -Filter \"Name='python.exe'\" | Where-Object { $_.CommandLine -match 'start_bridge\\.py' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; $_.ProcessId }"]);
  const pids = String(ps).trim();
  console.log('  桥进程：' + (pids ? '已停 ' + pids : '本来没在跑'));
} catch (e) {
  console.log('  桥进程：停用失败 ' + String(e.message).slice(0, 80));
}

// ② 停定时任务
for (const t of TASKS) {
  const out = sh('schtasks.exe', ['/Change', '/TN', t, '/DISABLE']);
  console.log(`  ${t}：` + (/SUCCESS|成功/.test(out) ? '已禁用' : '禁用失败/不存在'));
}

console.log('\n  微信链路已关。恢复：node scripts\\wechat-on.mjs');
