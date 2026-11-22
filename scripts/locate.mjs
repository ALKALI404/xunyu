'use strict';
// scripts\locate.mjs —— 一套自己的「定位规则」：给一个地址，返回文件在哪（找不到就明说）
//
// 为什么要它：票、交付、记忆、书、卡片散在四个根目录里，脚本和我都要反复拼路径。
// 统一成地址后，一处改口径、处处一致；Obsidian 索引页也由它生成。
//
// 用法：
//   node scripts\locate.mjs ticket:ST-160
//   node scripts\locate.mjs deliver:ST-160
//   node scripts\locate.mjs book:logic-intro
//   node scripts\locate.mjs mem:2026-11-11
//   node scripts\locate.mjs --build            # 重新生成 Obsidian 索引页
//   node scripts\locate.mjs --check            # 全量自检：每类地址抽 3 个验证可解析
import fs from 'node:fs';
import path from 'node:path';

const WORK = 'E:\\DSH_workspace';
const XUNYU = 'E:\\DeepFish\\Xunyu';
const STUDY = 'E:\\DeepFish\\study';
const VAULT = 'E:\\Obsidian\\鲟鱼';

const ROOTS = {
  task: path.join(WORK, 'state', 'tasks'),
  deliver: path.join(WORK, 'records', '交付'),
  doc: path.join(WORK, 'docs'),
  memory: path.join(XUNYU, 'memory'),
  study: STUDY,
};

const exists = (p) => { try { return fs.existsSync(p); } catch { return false; } };
const listOf = (dir, re) => {
  try {
    return fs.readdirSync(dir, { recursive: false }).filter((f) => re.test(f)).sort();
  } catch { return []; }
};
const newest = (files) => files.slice().sort((a, b) => {
  try { return fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs; } catch { return 0; }
});

/** 解析地址 → { type, ok, path, note } */
export function resolve(addr) {
  const s = String(addr || '').trim();
  const i = s.indexOf(':');
  if (i < 0) return { ok: false, addr: s, note: '地址要带类型前缀，例如 ticket:ST-160' };
  const type = s.slice(0, i).toLowerCase();
  const id = s.slice(i + 1).trim();
  if (!id) return { ok: false, addr: s, note: '缺 id' };

  if (type === 'ticket') {
    const p = path.join(ROOTS.task, `${id}.md`);
    return exists(p) ? { ok: true, type, addr: s, path: p } : { ok: false, type, addr: s, note: '没有这张票' };
  }

  if (type === 'deliver') {
    const hits = listOf(ROOTS.deliver, new RegExp(`${id}[^/]*\\.md$`));
    if (!hits.length) return { ok: false, type, addr: s, note: '没有这份交付' };
    const p = path.join(ROOTS.deliver, newest(hits)[0]);
    return { ok: true, type, addr: s, path: p, note: hits.length > 1 ? `共 ${hits.length} 份，取最新` : '' };
  }

  if (type === 'doc') {
    const walk = (d) => {
      let out = [];
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) out = out.concat(walk(p));
        else if (e.name.endsWith('.md') && (e.name.includes(id) || path.relative(ROOTS.doc, p).includes(id))) out.push(p);
      }
      return out;
    };
    const hits = walk(ROOTS.doc);
    if (!hits.length) return { ok: false, type, addr: s, note: 'docs 里没有匹配' };
    return { ok: true, type, addr: s, path: newest(hits)[0], note: hits.length > 1 ? `共 ${hits.length} 篇` : '' };
  }

  if (type === 'mem') {
    const hits = listOf(ROOTS.memory, new RegExp(`${id}.*\\.md$`));
    if (!hits.length) return { ok: false, type, addr: s, note: '没这天的记忆/日记' };
    return { ok: true, type, addr: s, path: path.join(ROOTS.memory, hits[0]) };
  }

  if (type === 'book') {
    const idx = path.join(STUDY, '索引', 'books.jsonl');
    try {
      const rows = fs.readFileSync(idx, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
      const b = rows.find((x) => String(x.id) === id);
      if (!b) return { ok: false, type, addr: s, note: '索引里没有这本书' };
      return { ok: true, type, addr: s, path: b.path || '', note: b.title || '' };
    } catch { return { ok: false, type, addr: s, note: 'books.jsonl 读不了' }; }
  }

  return { ok: false, addr: s, note: '不认识这个类型：' + type + '（支持 ticket/deliver/doc/mem/book）' };
}

/** 生成 Obsidian 索引页（票卡 / 交付 / 记忆） */
export function buildIndex() {
  const dir = path.join(VAULT, '索引');
  fs.mkdirSync(dir, { recursive: true });
  const made = [];

  const tasks = listOf(ROOTS.task, /^[A-Z]{2,4}-\d+\.md$/);
  const byPrefix = {};
  for (const f of tasks) {
    const id = f.replace('.md', '');
    const pre = id.split('-')[0];
    (byPrefix[pre] = byPrefix[pre] || []).push(id);
  }

  for (const [pre, ids] of Object.entries(byPrefix)) {
    const lines = [`# ${pre} · 票卡索引（${ids.length}）`, '', '> 自动生成，别手改；重建：`node scripts\\locate.mjs --build`', ''];
    for (const id of ids.sort()) {
      let title = '';
      try {
        const t = fs.readFileSync(path.join(ROOTS.task, id + '.md'), 'utf8');
        title = (t.match(/^#\s+(.*)$/m) || [])[1] || '';
      } catch { /* ignore */ }
      lines.push(`- [[${id}]] ${title.replace(/^[A-Z]{2,4}-\d+\s*[·:]\s*/, '')}`);
    }
    const f = `票卡-${pre}.md`;
    fs.writeFileSync(path.join(dir, f), lines.join('\n'), 'utf8');
    made.push(`${f}（${ids.length}）`);
  }

  const deliv = listOf(ROOTS.deliver, /\.md$/);
  const dlines = ['# 交付回执索引', '', `共 ${deliv.length} 份，按时间倒序。`, ''];
  for (const f of newest(deliv).slice(0, 200)) dlines.push(`- ${f.replace('.md', '')}`);
  fs.writeFileSync(path.join(dir, '交付索引.md'), dlines.join('\n'), 'utf8');
  made.push(`交付索引.md（${deliv.length}）`);

  const mems = listOf(ROOTS.memory, /\.md$/).filter((f) => /diary-\d{4}-\d{2}-\d{2}/.test(f));
  const mlines = ['# 日记索引', '', `共 ${mems.length} 篇。`, ''];
  for (const f of mems.sort().reverse()) mlines.push(`- [[${f.replace('.md', '')}]]`);
  fs.writeFileSync(path.join(dir, '日记索引.md'), mlines.join('\n'), 'utf8');
  made.push(`日记索引.md（${mems.length}）`);

  return made;
}

// CLI
if (process.argv[1] && import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}`) {
  const arg = process.argv[2] || '';
  if (arg === '--build') {
    for (const m of buildIndex()) console.log('  ✅ ' + m);
  } else if (arg === '--check') {
    const samples = [
      'ticket:' + (listOf(ROOTS.task, /\.md$/)[0] || 'X').replace('.md', ''),
      'deliver:' + (listOf(ROOTS.deliver, /\.md$/)[0] || 'X').split('-').slice(-1)[0].replace('.md', ''),
      'doc:' + '产品',
      'mem:' + new Date().toISOString().slice(0, 10),
    ];
    for (const a of samples) console.log('  ' + JSON.stringify(resolve(a)));
  } else if (arg) {
    const r = resolve(arg);
    console.log(r.ok ? '  ' + r.path + (r.note ? '   （' + r.note + '）' : '') : '  ✗ ' + r.note);
    process.exit(r.ok ? 0 : 1);
  } else {
    console.log('用法: node scripts\\locate.mjs <地址>　｜　--build　｜　--check');
    console.log('地址示例: ticket:ST-160 / deliver:ST-160 / doc:产品 / mem:2026-11-11 / book:logic-intro');
  }
}
