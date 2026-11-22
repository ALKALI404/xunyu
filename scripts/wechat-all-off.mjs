#!/usr/bin/env node
// scripts/wechat-all-off.mjs —— 把整条微信链路的模块和接口一次性关掉（主人 2026-11-09）
//
// 关谁：
//   ① 桥（8790，start_bridge.py）
//   ② 桥接 shim（9353，wg-shim.mjs）—— 它的 /v1、/api/chat 就是"接口"
//   ③ 鲸鲸内核（8787，server.js）—— 等待消息的那一层
//   ④ watchdog 定时任务 XunyuWgWatchdog —— 否则一分钟内又把内核和桥拉起来
//   ⑤ 会发微信的定时任务：XunyuInsuranceDaily / XunyuPolicyIntake
// 不动：微信客户端（登录窗要留给你扫码）、保单库、术语库、学习区
//
// 开回来：node scripts\wechat-all-on.mjs
import { execFileSync } from 'node:child_process';

const TASKS = ['XunyuWgWatchdog', 'XunyuInsuranceDaily', 'XunyuPolicyIntake'];

const sh = (cmd, args) => {
  try { return execFileSync(cmd, args, { encoding: 'utf8', timeout: 60000 }); } catch (e) { return String(e.message); }
};
const ps = (cmd) => sh('powershell', ['-NoProfile', '-Command', cmd]).trim();

// ① 按命令行杀进程（别按名字乱杀 node/python）
const killed = ps(`
$killed = @()
Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object { $_.CommandLine -match 'start_bridge\\.py' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $killed += "bridge:$($_.ProcessId)" }
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'wg-shim\\.mjs' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $killed += "shim:$($_.ProcessId)" }
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'server\\.js' -and $_.CommandLine -notmatch 'workdesk|grader|study-web' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $killed += "kernel:$($_.ProcessId)" }
$killed -join ','
`);
console.log('  进程：' + (killed ? '已停 ' + killed : '本来没在跑'));

// ② 定时任务
for (const t of TASKS) {
  const out = sh('schtasks.exe', ['/Change', '/TN', t, '/DISABLE']);
  console.log(`  ${t}：` + (/SUCCESS|成功/.test(out) ? '已禁用' : '禁用失败/不存在'));
}

// ③ 端口确认
for (const [name, port] of [['桥', 8790], ['shim', 9353], ['内核', 8787]]) {
  const n = ps(`(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Measure-Object).Count`);
  console.log(`  端口 ${port}（${name}）：` + (Number(n) > 0 ? '⚠ 还有人听' : '已空'));
}

console.log('\n  整条链路已关。微信客户端留着（扫码用）。');
console.log('  开回来：node scripts\\wechat-all-on.mjs');
