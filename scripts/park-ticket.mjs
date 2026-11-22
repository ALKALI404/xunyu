#!/usr/bin/env node
// scripts/park-ticket.mjs —— 把票停到「人工槽位」（不通过 / 暂时不用 / 卡住等人）
//
// 用法：
//   node scripts/park-ticket.mjs add IN-021 --kind blocked --why "target 写成会话标题，派不出去" --next "人确认改派 01 或 04"
//   node scripts/park-ticket.mjs list
//   node scripts/park-ticket.mjs rm IN-021
//
// 槽位：state\人工槽位\<票号>.md（卡片）+ index.json（索引）
// 纪律：只停靠 + 记录，不改 worklist 状态
import fs from 'node:fs';
import path from 'node:path';

const DIR = 'E:\\DSH_workspace\\state\\人工槽位';
const IDX = path.join(DIR, 'index.json');
const KINDS = ['rejected', 'deferred', 'blocked'];

fs.mkdirSync(DIR, { recursive: true });

const args = process.argv.slice(2);
const cmd = args[0] || 'list';
const ticket = args[1];
const opt = (name, dflt = '') => {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};

const readIdx = () => {
  try { return JSON.parse(fs.readFileSync(IDX, 'utf8')); } catch { return { items: [] }; }
};
const writeIdx = (j) => fs.writeFileSync(IDX, JSON.stringify(j, null, 2), 'utf8');

if (cmd === 'add') {
  if (!ticket) { console.error('用法: park-ticket.mjs add <票号> --kind rejected|deferred|blocked --why ... --next ...'); process.exit(2); }
  const kind = KINDS.includes(opt('kind')) ? opt('kind') : 'blocked';
  const why = opt('why', '（没写原因）');
  const next = opt('next', '（没写下一步）');
  const since = new Date().toISOString().slice(0, 10);
  const card = `# ${ticket} · ${kind}

- **票号**：${ticket}
- **类型**：${kind}（rejected=验收不过 / deferred=暂时不用 / blocked=卡住等人）
- **停靠日**：${since}
- **为什么**：${why}
- **下一步**：${next}

> 这张票在人工槽位里，不进自动化流程；处置完把卡片删掉（park-ticket.mjs rm ${ticket}），
> 状态改动回 worklist：node scripts\\worklist.mjs state <id> <state>。
`;
  fs.writeFileSync(path.join(DIR, `${ticket}.md`), card, 'utf8');
  const idx = readIdx();
  idx.items = (idx.items || []).filter((x) => x.ticket !== ticket);
  idx.items.push({ ticket, kind, since, why, next });
  idx.updatedAt = new Date().toISOString();
  writeIdx(idx);
  console.log(`  ✅ 已停靠 ${ticket}（${kind}）`);
} else if (cmd === 'rm') {
  if (!ticket) { console.error('用法: park-ticket.mjs rm <票号>'); process.exit(2); }
  const f = path.join(DIR, `${ticket}.md`);
  if (fs.existsSync(f)) fs.unlinkSync(f);
  const idx = readIdx();
  idx.items = (idx.items || []).filter((x) => x.ticket !== ticket);
  idx.updatedAt = new Date().toISOString();
  writeIdx(idx);
  console.log(`  ✅ 已移出 ${ticket}`);
} else {
  const idx = readIdx();
  const items = idx.items || [];
  if (!items.length) { console.log('  人工槽位是空的'); process.exit(0); }
  console.log(`  人工槽位 ${items.length} 张：`);
  for (const x of items) console.log(`   · [${x.kind}] ${x.ticket}（${x.since}）${x.why.slice(0, 60)}`);
}
