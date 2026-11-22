// scripts/tool-inventory.mjs —— 工作台「插件与技能」数据源
//
// 做什么：把「会话用了什么」和「系统加载了什么」摆到一起
//   ① 会话侧：近 N 天每个会话调了哪些 MCP 工具 / skill，各几次（来自 DSH 会话日志）
//   ② 系统侧：profile 配置里定义了哪些 MCP server、skills 目录里有哪几套
//   ③ 结论：定义了但近 N 天 0 调用的 → 建议关掉（省每轮输入 token）
//
// 用法：node scripts/tool-inventory.mjs [--days 7] [--json]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PY = 'E:\\DeepFish\\WhaleGirl\\runtime\\python\\python.exe';
const SKILLS_DIR = path.join(process.env.USERPROFILE || '', '.dsh', 'skills');
const PATCH = path.join(process.env.USERPROFILE || '', '.dsh', 'profiles', 'desktop', 'cordis.patch.yml');
const CACHE = 'E:\\DSH_workspace\\state\\tool-inventory-cache.json';
const CACHE_MS = 5 * 60 * 1000;

const argv = process.argv.slice(2);
const daysIdx = argv.indexOf('--days');
const DAYS = daysIdx >= 0 ? Number(argv[daysIdx + 1]) || 7 : 7;
const asJson = argv.includes('--json');

function usage(days) {
  try {
    const st = fs.statSync(CACHE);
    if (Date.now() - st.mtimeMs < CACHE_MS) {
      const c = JSON.parse(fs.readFileSync(CACHE, 'utf8'));
      if (c.days === days) return c;
    }
  } catch { /* 没缓存 */ }
  const out = execFileSync(PY, ['E:\\DSH_workspace\\scripts\\session_tool_usage.py', String(days)], { encoding: 'utf8', timeout: 180000, maxBuffer: 64 * 1024 * 1024 });
  const j = JSON.parse(out.replace(/^\uFEFF/, '').trim());
  fs.mkdirSync(path.dirname(CACHE), { recursive: true });
  fs.writeFileSync(CACHE, JSON.stringify(j), 'utf8');
  return j;
}

function definedServers() {
  try {
    const yml = fs.readFileSync(PATCH, 'utf8');
    return [...new Set([...yml.matchAll(/serverName:\s*([A-Za-z0-9_-]+)/g)].map((m) => m[1]))];
  } catch { return []; }
}

function installedSkills() {
  try {
    return fs.readdirSync(SKILLS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const p = path.join(SKILLS_DIR, d.name, 'SKILL.md');
        let title = '';
        try { title = (fs.readFileSync(p, 'utf8').match(/^name:\s*(.+)$/m) || [])[1] || ''; } catch { /* 无 SKILL.md */ }
        return { id: d.name, title: String(title).trim() };
      });
  } catch { return []; }
}

const u = usage(DAYS);
const servers = definedServers();
const skills = installedSkills();

// 按 server 汇总
const byServer = {};
for (const [name, n] of Object.entries(u.tools || {})) {
  let server = '(内置工具)';
  if (name.startsWith('mcp__')) server = name.split('__')[1] || '?';
  byServer[server] = (byServer[server] || 0) + n;
}

const serverRows = servers.map((s) => ({
  kind: 'mcp', id: s,
  calls: byServer[s] || 0,
  suggestDisable: (byServer[s] || 0) === 0,
}));
const skillRows = skills.map((s) => ({
  kind: 'skill', id: s.id, title: s.title,
  calls: (u.skills || {})[s.id] || 0,
  suggestDisable: ((u.skills || {})[s.id] || 0) === 0,
}));

const result = {
  ok: true,
  days: DAYS,
  scannedSessions: u.sessionsScanned || 0,
  builtinCalls: byServer['(内置工具)'] || 0,
  servers: serverRows.sort((a, b) => b.calls - a.calls),
  skills: skillRows.sort((a, b) => b.calls - a.calls),
  sessions: (u.sessions || []).slice(0, 40),
  idleServers: serverRows.filter((r) => r.suggestDisable).map((r) => r.id),
  idleSkills: skillRows.filter((r) => r.suggestDisable).map((r) => r.id),
};

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`  近 ${DAYS} 天：扫描 ${result.scannedSessions} 个会话｜内置工具调用 ${result.builtinCalls} 次`);
  console.log('  MCP server（调用次数 / 近 7 天）:');
  for (const r of result.servers) console.log(`   ${r.suggestDisable ? '⛔' : '  '} ${String(r.calls).padStart(6)}  ${r.id}`);
  console.log(`  skills：装了 ${result.skills.length} 套，近 ${DAYS} 天用过 ${result.skills.filter((s) => s.calls > 0).length} 套`);
  for (const r of result.skills.filter((s) => s.calls > 0)) console.log(`     ${String(r.calls).padStart(4)}  ${r.id}`);
  console.log(`  建议关掉：server ${result.idleServers.length} 个${result.idleServers.length ? '（' + result.idleServers.join(', ') + '）' : ''}，skill ${result.idleSkills.length} 套`);
}
